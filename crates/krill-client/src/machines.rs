//! Registry of paired machines kept in an application directory, shared by every frontend.
//!
//! The registry is `machines.json` with one private key file per machine under `keys/`.
//! Writes take `.machines.lock` and replace files atomically, so two apps using the same
//! directory never see a torn list.

use std::fmt;
use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Write};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use krill_protocol::remote::{KeyPair, PairOffer};
use serde::{Deserialize, Serialize};

use crate::{Client, ClientError, RemoteTarget};

/// Identifier of the machine the app runs on.
pub const LOCAL_ID: &str = "local";
/// Display name the local machine is listed under; frontends translate it.
pub const LOCAL_NAME: &str = "this_computer";
const REGISTRY: &str = "machines.json";
static NEXT_FILE: AtomicU64 = AtomicU64::new(0);

/// How the application reaches the machine.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum MachineKind {
    /// The daemon listens on the local socket.
    Local,
    /// The daemon accepts encrypted remote connections.
    Remote,
}

/// Display information and endpoints for a registered machine.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct MachineInfo {
    /// Unique identifier in the registry.
    pub id: String,
    /// Display name, or [`LOCAL_NAME`] for the local machine.
    pub name: String,
    /// Which transport this machine uses.
    pub kind: MachineKind,
    /// Candidate remote addresses in connection order.
    pub addresses: Vec<String>,
}

impl MachineInfo {
    /// Returns the entry for the machine the app runs on.
    #[must_use]
    pub fn local() -> Self {
        Self {
            id: LOCAL_ID.to_owned(),
            name: LOCAL_NAME.to_owned(),
            kind: MachineKind::Local,
            addresses: Vec::new(),
        }
    }
}

/// Why a registry operation failed.
#[derive(Debug)]
pub enum MachineError {
    /// A file could not be read or written.
    Io(io::Error),
    /// `machines.json` is not valid.
    Corrupt(serde_json::Error),
    /// The identifier is not a remote machine identifier.
    InvalidId,
    /// No machine with the identifier is registered.
    NotRegistered,
    /// The saved device key is damaged.
    InvalidKey,
    /// Connecting to the machine failed.
    Connect(ClientError),
}

impl fmt::Display for MachineError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(f, "machine registry I/O failed: {error}"),
            Self::Corrupt(error) => write!(f, "machine registry is invalid: {error}"),
            Self::InvalidId => f.write_str("invalid remote machine identifier"),
            Self::NotRegistered => f.write_str("machine is not registered"),
            Self::InvalidKey => f.write_str("invalid device key length"),
            Self::Connect(error) => write!(f, "{error}"),
        }
    }
}

impl std::error::Error for MachineError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::Corrupt(error) => Some(error),
            Self::Connect(error) => Some(error),
            Self::InvalidId | Self::NotRegistered | Self::InvalidKey => None,
        }
    }
}

impl From<io::Error> for MachineError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for MachineError {
    fn from(error: serde_json::Error) -> Self {
        Self::Corrupt(error)
    }
}

/// Why pairing did not complete, in terms a frontend can translate.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PairingError {
    /// The pairing URI could not be parsed.
    InvalidUri,
    /// The daemon did not recognize the offer.
    UnknownOffer,
    /// The daemon rejected the device name.
    InvalidDeviceName,
    /// The daemon has already redeemed the offer.
    Used,
    /// The offer has expired.
    Expired,
    /// The daemon is limiting attempts from this device's address.
    RateLimited,
    /// The app could not complete authentication with the daemon.
    Unreachable,
    /// The daemon registered the device but the app could not save it locally.
    RegisteredLocalStoreFailed,
}

impl fmt::Display for PairingError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidUri => "invalid pairing URI",
            Self::UnknownOffer => "unknown pairing offer",
            Self::InvalidDeviceName => "invalid device name",
            Self::Used => "pairing offer already used",
            Self::Expired => "pairing offer expired",
            Self::RateLimited => "too many pairing attempts",
            Self::Unreachable => "daemon unreachable",
            Self::RegisteredLocalStoreFailed => "paired but could not save the machine",
        })
    }
}

impl std::error::Error for PairingError {}

/// Maps a daemon's pairing rejection to a [`PairingError`].
#[must_use]
pub fn pairing_error(error: &ClientError) -> PairingError {
    match error {
        ClientError::Rejected(reason) => match reason.as_str() {
            "unknown_offer" => PairingError::UnknownOffer,
            "invalid_device_name" => PairingError::InvalidDeviceName,
            "used" => PairingError::Used,
            "expired" => PairingError::Expired,
            "rate_limited" => PairingError::RateLimited,
            _ => PairingError::Unreachable,
        },
        _ => PairingError::Unreachable,
    }
}

#[derive(Serialize, Deserialize)]
struct StoredMachine {
    #[serde(flatten)]
    info: MachineInfo,
    daemon_key: [u8; 32],
    device_key: [u8; 32],
    #[serde(default, skip_serializing_if = "Option::is_none")]
    last_address: Option<String>,
}

/// Returns the paired machines, without the local one.
///
/// # Errors
/// Returns an error if the registry cannot be read or decoded.
pub fn paired(app_dir: &Path) -> Result<Vec<MachineInfo>, MachineError> {
    Ok(read_registry(app_dir)?
        .into_iter()
        .map(|machine| machine.info)
        .collect())
}

/// Returns the local machine followed by all paired machines.
///
/// # Errors
/// Returns an error if the registry cannot be read or decoded.
pub fn list(app_dir: &Path) -> Result<Vec<MachineInfo>, MachineError> {
    Ok(std::iter::once(MachineInfo::local())
        .chain(paired(app_dir)?)
        .collect())
}

/// Redeems a pairing URI and saves the credentials in `app_dir`.
///
/// A machine already saved with the same daemon key is replaced.
///
/// # Errors
/// Returns a [`PairingError`] if the URI or registration is rejected, keys cannot be
/// generated, or the credentials cannot be stored.
pub fn add(
    app_dir: &Path,
    pair_uri: &str,
    name: String,
    device_name: &str,
    timeout: Duration,
) -> Result<MachineInfo, PairingError> {
    let offer = PairOffer::parse(pair_uri.trim()).map_err(|_| PairingError::InvalidUri)?;
    let device = KeyPair::generate().map_err(|_| PairingError::Unreachable)?;
    let paired = Client::pair(&offer, device_name, device, timeout)
        .map_err(|error| pairing_error(&error))?;
    save(app_dir, name, paired.target, paired.address)
        .map_err(|_| PairingError::RegisteredLocalStoreFailed)
}

fn save(
    app_dir: &Path,
    name: String,
    target: RemoteTarget,
    address: String,
) -> Result<MachineInfo, MachineError> {
    let _lock = lock_registry(app_dir)?;
    let mut registry = read_registry(app_dir)?;
    let info = MachineInfo {
        id: machine_id(&target.device.public),
        name,
        kind: MachineKind::Remote,
        addresses: target.addresses,
    };
    let key = key_path(app_dir, &info.id)?;
    let previous_keys = registry
        .extract_if(.., |machine| machine.daemon_key == target.daemon_key)
        .filter(|machine| machine.info.id != info.id)
        .map(|machine| key_path(app_dir, &machine.info.id))
        .collect::<Result<Vec<_>, _>>()?;
    atomic_write(&key, &target.device.private)?;
    registry.push(StoredMachine {
        info: info.clone(),
        daemon_key: target.daemon_key,
        device_key: target.device.public,
        last_address: Some(address),
    });
    if let Err(error) = write_registry(app_dir, &registry) {
        drop(fs::remove_file(key));
        return Err(error);
    }
    for previous_key in previous_keys {
        remove_key(&previous_key)?;
    }
    Ok(info)
}

/// Forgets a paired machine and removes its saved private key.
///
/// # Errors
/// Returns an error for an invalid identifier or a failed file operation.
pub fn remove(app_dir: &Path, id: &str) -> Result<(), MachineError> {
    let key = key_path(app_dir, id)?;
    let _lock = lock_registry(app_dir)?;
    let mut registry = read_registry(app_dir)?;
    let before = registry.len();
    registry.retain(|machine| machine.info.id != id);
    if registry.len() != before {
        write_registry(app_dir, &registry)?;
    }
    Ok(remove_key(&key)?)
}

fn remove_key(key: &Path) -> io::Result<()> {
    match fs::remove_file(key) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

/// Returns the identifier of the saved machine whose daemon key `matches`.
///
/// # Errors
/// Returns an error if the registry cannot be read or decoded.
pub fn machine_for_daemon(
    app_dir: &Path,
    matches: impl Fn(&[u8; 32]) -> bool,
) -> Result<Option<String>, MachineError> {
    Ok(read_registry(app_dir)?
        .into_iter()
        .find(|machine| matches(&machine.daemon_key))
        .map(|machine| machine.info.id))
}

/// Connects to paired machine `id`, trying the address that worked last time first.
///
/// # Errors
/// Returns an error if the machine is unknown, its key is damaged, or no address connects.
pub fn connect_remote(
    app_dir: &Path,
    id: &str,
    kind: Option<&str>,
    timeout: Duration,
) -> Result<Client, MachineError> {
    let (mut target, last_address) = target(app_dir, id, timeout)?;
    if let Some(previous) = &last_address
        && let Some(index) = target
            .addresses
            .iter()
            .position(|address| address == previous)
        && let Some(prefix) = target.addresses.get_mut(..=index)
    {
        prefix.rotate_right(1);
    }
    let (client, address) =
        Client::connect_remote_with_address(&target, kind).map_err(MachineError::Connect)?;
    if last_address.as_deref() != Some(address) {
        // The preference is optional; a failed write should not discard the connection.
        drop(remember_address(app_dir, id, address));
    }
    Ok(client)
}

fn target(
    app_dir: &Path,
    id: &str,
    timeout: Duration,
) -> Result<(RemoteTarget, Option<String>), MachineError> {
    let key_path = key_path(app_dir, id)?;
    let _lock = lock_registry(app_dir)?;
    let stored = read_registry(app_dir)?
        .into_iter()
        .find(|machine| machine.info.id == id)
        .ok_or(MachineError::NotRegistered)?;
    let private = fs::read(key_path)?
        .try_into()
        .map_err(|_| MachineError::InvalidKey)?;
    Ok((
        RemoteTarget {
            addresses: stored.info.addresses,
            daemon_key: stored.daemon_key,
            device: KeyPair {
                public: stored.device_key,
                private,
            },
            connect_timeout: timeout,
        },
        stored.last_address,
    ))
}

fn remember_address(app_dir: &Path, id: &str, address: &str) -> Result<(), MachineError> {
    let _lock = lock_registry(app_dir)?;
    let mut registry = read_registry(app_dir)?;
    if let Some(machine) = registry.iter_mut().find(|machine| {
        machine.info.id == id
            && machine.last_address.as_deref() != Some(address)
            && machine
                .info
                .addresses
                .iter()
                .any(|candidate| candidate == address)
    }) {
        machine.last_address = Some(address.to_owned());
        write_registry(app_dir, &registry)?;
    }
    Ok(())
}

fn machine_id(key: &[u8; 32]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    key.iter()
        .flat_map(|byte| [byte >> 4, byte & 0x0f])
        .filter_map(|n| HEX.get(usize::from(n)).copied().map(char::from))
        .collect()
}

fn key_path(app_dir: &Path, id: &str) -> Result<PathBuf, MachineError> {
    if id.len() == 64 && id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(app_dir.join("keys").join(id))
    } else {
        Err(MachineError::InvalidId)
    }
}

fn read_registry(root: &Path) -> Result<Vec<StoredMachine>, MachineError> {
    match File::open(root.join(REGISTRY)) {
        Ok(file) => Ok(serde_json::from_reader(file)?),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

fn write_registry(root: &Path, machines: &[StoredMachine]) -> Result<(), MachineError> {
    Ok(atomic_write(
        &root.join(REGISTRY),
        &serde_json::to_vec(machines)?,
    )?)
}

fn lock_registry(root: &Path) -> io::Result<File> {
    fs::create_dir_all(root)?;
    let file = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(root.join(".machines.lock"))?;
    // File::lock is unavailable on Android; flock locks until file is dropped.
    #[cfg(target_os = "android")]
    rustix::fs::flock(&file, rustix::fs::FlockOperation::LockExclusive)?;
    #[cfg(not(target_os = "android"))]
    file.lock()?;
    Ok(file)
}

fn atomic_write(path: &Path, contents: &[u8]) -> io::Result<()> {
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::new(ErrorKind::NotFound, "missing machine storage directory"))?;
    fs::create_dir_all(parent)?;
    let mut options = OpenOptions::new();
    let _options = options.write(true).create_new(true);
    #[cfg(unix)]
    let _mode = options.mode(0o600);
    let (mut file, temporary) = loop {
        let serial = NEXT_FILE.fetch_add(1, Ordering::Relaxed);
        let temporary = parent.join(format!(".krill-{}-{serial}.tmp", std::process::id()));
        match options.open(&temporary) {
            Ok(file) => break (file, temporary),
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    };
    let result = file.write_all(contents).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        drop(fs::remove_file(temporary));
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "krill-machines-{name}-{}-{}",
            std::process::id(),
            NEXT_FILE.fetch_add(1, Ordering::Relaxed)
        ));
        drop(fs::remove_dir_all(&dir));
        dir
    }

    fn target(daemon: u8, device: u8) -> RemoteTarget {
        RemoteTarget {
            addresses: vec!["10.0.0.1:7700".to_owned(), "10.0.0.2:7700".to_owned()],
            daemon_key: [daemon; 32],
            device: KeyPair {
                public: [device; 32],
                private: [device.wrapping_add(1); 32],
            },
            connect_timeout: Duration::from_secs(1),
        }
    }

    #[test]
    fn daemon_pair_reasons_map_to_typed_codes() {
        for (reason, code) in [
            ("rate_limited", PairingError::RateLimited),
            ("unknown_offer", PairingError::UnknownOffer),
            ("invalid_device_name", PairingError::InvalidDeviceName),
            ("used", PairingError::Used),
            ("expired", PairingError::Expired),
            ("future_reason", PairingError::Unreachable),
        ] {
            assert_eq!(pairing_error(&ClientError::Rejected(reason.into())), code);
        }
        assert_eq!(
            pairing_error(&ClientError::Timeout),
            PairingError::Unreachable
        );
    }

    #[test]
    fn saved_machines_list_after_the_local_one_and_can_be_removed() {
        let dir = temp_dir("save");
        assert_eq!(list(&dir).unwrap(), [MachineInfo::local()]);
        let saved = save(
            &dir,
            "mini".to_owned(),
            target(1, 2),
            "10.0.0.2:7700".to_owned(),
        )
        .unwrap();
        assert_eq!(saved.id, "02".repeat(32));
        assert_eq!(saved.kind, MachineKind::Remote);
        assert_eq!(list(&dir).unwrap().len(), 2);
        let (resumed, last) = super::target(&dir, &saved.id, Duration::from_secs(2)).unwrap();
        assert_eq!(resumed.device.private, [3; 32]);
        assert_eq!(last.as_deref(), Some("10.0.0.2:7700"));
        remove(&dir, &saved.id).unwrap();
        assert_eq!(paired(&dir).unwrap(), []);
        assert!(!dir.join("keys").join(&saved.id).exists());
        drop(fs::remove_dir_all(&dir));
    }

    #[test]
    fn pairing_the_same_daemon_again_replaces_the_old_entry() {
        let dir = temp_dir("replace");
        let first = save(&dir, "old".to_owned(), target(1, 2), "a".to_owned()).unwrap();
        let second = save(&dir, "new".to_owned(), target(1, 4), "a".to_owned()).unwrap();
        let names: Vec<String> = paired(&dir).unwrap().into_iter().map(|m| m.name).collect();
        assert_eq!(names, ["new"]);
        assert!(!dir.join("keys").join(&first.id).exists());
        assert!(dir.join("keys").join(&second.id).exists());
        assert_eq!(
            machine_for_daemon(&dir, |key| key == &[1; 32]).unwrap(),
            Some(second.id)
        );
        drop(fs::remove_dir_all(&dir));
    }

    #[test]
    fn only_listed_addresses_are_remembered() {
        let dir = temp_dir("address");
        let saved = save(
            &dir,
            "m".to_owned(),
            target(1, 2),
            "10.0.0.1:7700".to_owned(),
        )
        .unwrap();
        remember_address(&dir, &saved.id, "10.0.0.2:7700").unwrap();
        remember_address(&dir, &saved.id, "evil:1").unwrap();
        let (_, last) = super::target(&dir, &saved.id, Duration::from_secs(1)).unwrap();
        assert_eq!(last.as_deref(), Some("10.0.0.2:7700"));
        drop(fs::remove_dir_all(&dir));
    }

    #[test]
    fn bad_identifiers_and_unknown_machines_are_errors() {
        let dir = temp_dir("bad");
        assert!(matches!(remove(&dir, "../x"), Err(MachineError::InvalidId)));
        assert!(matches!(
            connect_remote(&dir, &"a".repeat(64), None, Duration::from_millis(10)),
            Err(MachineError::NotRegistered)
        ));
        assert!(matches!(
            add(
                &dir,
                "not a uri",
                "m".to_owned(),
                "d",
                Duration::from_millis(10)
            ),
            Err(PairingError::InvalidUri)
        ));
        drop(fs::remove_dir_all(&dir));
    }
}
