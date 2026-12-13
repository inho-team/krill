//! Registration and local persistence of paired machines.

use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
#[cfg(unix)]
use std::os::unix::fs::OpenOptionsExt as _;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use anyhow::{Context as _, Result, ensure};
use krill_client::{Client, ClientError, RemoteTarget};
use krill_protocol::remote::{KeyPair, PairOffer};
use serde::{Deserialize, Serialize};

use super::session::RPC_TIMEOUT;

pub(super) const LOCAL_ID: &str = "local";
const REGISTRY: &str = "machines.json";
static NEXT_FILE: AtomicU64 = AtomicU64::new(0);

/// How the application reaches the machine.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum MachineKind {
    /// The daemon listens on the local Unix socket.
    Local,
    /// The daemon accepts encrypted remote connections.
    Remote,
}

/// Display information and endpoints for a registered machine.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct MachineInfo {
    /// Unique identifier in this application's machine registry.
    pub id: String,
    /// Display name, or `this_computer` for the local machine.
    pub name: String,
    /// Which transport this machine uses.
    pub kind: MachineKind,
    /// Candidate remote addresses in connection order.
    pub addresses: Vec<String>,
}

/// A pairing failure that the application can translate for the user.
#[derive(Debug)]
pub struct PairingError {
    /// The reason pairing did not complete.
    pub code: PairingErrorCode,
}

/// Stable pairing errors exposed by the bridge.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PairingErrorCode {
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

impl From<PairingErrorCode> for PairingError {
    fn from(code: PairingErrorCode) -> Self {
        Self { code }
    }
}

fn pairing_error(error: ClientError) -> PairingError {
    use PairingErrorCode as Code;

    let code = match error {
        ClientError::Rejected(reason) => match reason.as_str() {
            "unknown_offer" => Code::UnknownOffer,
            "invalid_device_name" => Code::InvalidDeviceName,
            "used" => Code::Used,
            "expired" => Code::Expired,
            "rate_limited" => Code::RateLimited,
            _ => Code::Unreachable,
        },
        _ => Code::Unreachable,
    };
    code.into()
}

#[cfg(test)]
mod tests {
    use super::{ClientError, PairingErrorCode as Code, pairing_error};

    #[test]
    fn daemon_pair_reasons_map_to_typed_codes() {
        for (reason, code) in [
            ("rate_limited", Code::RateLimited),
            ("unknown_offer", Code::UnknownOffer),
            ("invalid_device_name", Code::InvalidDeviceName),
            ("used", Code::Used),
            ("expired", Code::Expired),
            ("future_reason", Code::Unreachable),
        ] {
            assert_eq!(
                pairing_error(ClientError::Rejected(reason.into())).code,
                code
            );
        }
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

/// Returns the local machine followed by all paired machines.
///
/// # Errors
/// Returns an error if the registry cannot be read or decoded.
pub fn machines(app_dir: String) -> Result<Vec<MachineInfo>> {
    let app_dir = PathBuf::from(app_dir);
    #[cfg(target_os = "ios")]
    protect_key_directory(&app_dir)?;
    let stored = read_registry(&app_dir)?;
    let local = MachineInfo {
        id: LOCAL_ID.into(),
        name: "this_computer".into(),
        kind: MachineKind::Local,
        addresses: Vec::new(),
    };
    Ok(std::iter::once(local)
        .chain(stored.into_iter().map(|machine| machine.info))
        .collect())
}

/// Redeems a pairing URI and saves the credentials in the application directory.
///
/// # Errors
/// Returns an error if the URI or device registration is rejected, keys cannot
/// be generated, or the credentials cannot be stored.
pub fn add_machine(
    app_dir: String,
    pair_uri: String,
    name: String,
    device_name: String,
) -> Result<MachineInfo, PairingError> {
    use PairingErrorCode as Code;

    let path = PathBuf::from(app_dir);
    let app_dir = path.as_path();
    let offer = PairOffer::parse(pair_uri.trim()).map_err(|_| Code::InvalidUri)?;
    drop(pair_uri);
    let device = KeyPair::generate().map_err(|_| Code::Unreachable)?;
    let paired = Client::pair(&offer, &device_name, device, RPC_TIMEOUT).map_err(pairing_error)?;
    let target = paired.target;
    drop(device_name);

    let _lock = lock_registry(app_dir).map_err(|_| Code::RegisteredLocalStoreFailed)?;
    let mut registry = read_registry(app_dir).map_err(|_| Code::RegisteredLocalStoreFailed)?;
    let info = MachineInfo {
        id: machine_id(&target.device.public),
        name,
        kind: MachineKind::Remote,
        addresses: target.addresses,
    };
    let key = key_path(app_dir, &info.id).map_err(|_| Code::RegisteredLocalStoreFailed)?;
    let previous_keys = registry
        .extract_if(.., |machine| machine.daemon_key == target.daemon_key)
        .filter(|machine| machine.info.id != info.id)
        .map(|machine| key_path(app_dir, &machine.info.id))
        .collect::<Result<Vec<_>>>()
        .map_err(|_| Code::RegisteredLocalStoreFailed)?;
    #[cfg(target_os = "ios")]
    protect_key_directory(app_dir).map_err(|_| Code::RegisteredLocalStoreFailed)?;
    atomic_write(&key, &target.device.private).map_err(|_| Code::RegisteredLocalStoreFailed)?;
    registry.push(StoredMachine {
        info: info.clone(),
        daemon_key: target.daemon_key,
        device_key: target.device.public,
        last_address: Some(paired.address),
    });
    if write_registry(app_dir, &registry).is_err() {
        drop(fs::remove_file(key));
        return Err(Code::RegisteredLocalStoreFailed.into());
    }
    for previous_key in previous_keys {
        remove_key(&previous_key).map_err(|_| Code::RegisteredLocalStoreFailed)?;
    }
    Ok(info)
}

/// Forgets a paired machine and removes its saved private key.
///
/// # Errors
/// Returns an error for an invalid machine identifier or failed filesystem operation.
pub fn remove_machine(app_dir: String, id: String) -> Result<()> {
    let path = PathBuf::from(app_dir);
    let app_dir = path.as_path();
    let key = key_path(app_dir, &id)?;
    let _lock = lock_registry(app_dir)?;
    let mut registry = read_registry(app_dir)?;
    let before = registry.len();
    registry.retain(|machine| machine.info.id != id);
    drop(id);
    if registry.len() != before {
        write_registry(app_dir, &registry)?;
    }
    Ok(remove_key(&key)?)
}

fn remove_key(key: &Path) -> std::io::Result<()> {
    match fs::remove_file(key) {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

pub(super) fn machine_for_daemon(
    app_dir: &Path,
    matches: impl Fn(&[u8; 32]) -> bool,
) -> Result<Option<String>> {
    Ok(read_registry(app_dir)?
        .into_iter()
        .find(|machine| matches(&machine.daemon_key))
        .map(|machine| machine.info.id))
}

pub(super) fn connect_remote(app_dir: &Path, id: &str, kind: Option<&str>) -> Result<Client> {
    let (mut target, last_address) = target(app_dir, id)?;
    if let Some(previous) = &last_address
        && let Some(index) = target
            .addresses
            .iter()
            .position(|address| address == previous)
        && let Some(prefix) = target.addresses.get_mut(..=index)
    {
        prefix.rotate_right(1);
    }
    let (client, address) = Client::connect_remote_with_address(&target, kind)?;
    if last_address.as_deref() != Some(address) {
        // The preference is optional; a failed write should not discard the connection.
        drop(remember_address(app_dir, id, address));
    }
    Ok(client)
}

fn target(app_dir: &Path, id: &str) -> Result<(RemoteTarget, Option<String>)> {
    let key_path = key_path(app_dir, id)?;
    let _lock = lock_registry(app_dir)?;
    let stored = read_registry(app_dir)?
        .into_iter()
        .find(|machine| machine.info.id == id)
        .context("machine is not registered")?;
    let private = fs::read(key_path)?
        .try_into()
        .ok()
        .context("invalid device key length")?;
    Ok((
        RemoteTarget {
            addresses: stored.info.addresses,
            daemon_key: stored.daemon_key,
            device: KeyPair {
                public: stored.device_key,
                private,
            },
            connect_timeout: RPC_TIMEOUT,
        },
        stored.last_address,
    ))
}

fn remember_address(app_dir: &Path, id: &str, address: &str) -> Result<()> {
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

fn key_path(app_dir: &Path, id: &str) -> Result<PathBuf> {
    ensure!(
        id.len() == 64 && id.bytes().all(|byte| byte.is_ascii_hexdigit()),
        "invalid remote machine identifier"
    );
    Ok(app_dir.join("keys").join(id))
}

#[cfg(target_os = "ios")]
#[expect(
    unsafe_code,
    reason = "Core Foundation exposes backup exclusion through C FFI"
)]
fn protect_key_directory(app_dir: &Path) -> Result<()> {
    use core_foundation::base::TCFType as _;
    use core_foundation::boolean::CFBoolean;
    use core_foundation::url::{
        CFURL, CFURLSetResourcePropertyForKey, kCFURLIsExcludedFromBackupKey,
    };

    let directory = app_dir.join("keys");
    fs::create_dir_all(&directory)?;
    let url = CFURL::from_path(&directory, true).context("invalid key directory URL")?;
    // SAFETY: The URL and Boolean are live Core Foundation objects. The key
    // is a framework constant and the optional error output can be null.
    let excluded = unsafe {
        CFURLSetResourcePropertyForKey(
            url.as_concrete_TypeRef(),
            kCFURLIsExcludedFromBackupKey,
            CFBoolean::true_value().as_CFTypeRef(),
            std::ptr::null_mut(),
        )
    };
    ensure!(excluded != 0, "could not exclude device keys from backup");
    Ok(())
}

fn read_registry(root: &Path) -> Result<Vec<StoredMachine>> {
    match File::open(root.join(REGISTRY)) {
        Ok(file) => Ok(serde_json::from_reader(file)?),
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(Vec::new()),
        Err(error) => Err(error.into()),
    }
}

fn write_registry(root: &Path, machines: &[StoredMachine]) -> Result<()> {
    atomic_write(&root.join(REGISTRY), &serde_json::to_vec(machines)?)
}

fn lock_registry(root: &Path) -> Result<File> {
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

fn atomic_write(path: &Path, contents: &[u8]) -> Result<()> {
    let parent = path.parent().context("missing machine storage directory")?;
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
            Err(error) => return Err(error.into()),
        }
    };
    let result = file.write_all(contents).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        drop(fs::remove_file(temporary));
    }
    Ok(result?)
}
