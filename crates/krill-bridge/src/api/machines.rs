//! Registration and local persistence of paired machines.
//!
//! The registry lives in `krill_client::machines`; this module exposes it to Flutter.

#[cfg(target_os = "ios")]
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::Result;
#[cfg(target_os = "ios")]
use anyhow::{Context as _, ensure};
use krill_client::Client;
use krill_client::machines::{self as store, PairingError as StoreError};

use super::session::RPC_TIMEOUT;

pub(super) const LOCAL_ID: &str = store::LOCAL_ID;

/// How the application reaches the machine.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MachineKind {
    /// The daemon listens on the local Unix socket.
    Local,
    /// The daemon accepts encrypted remote connections.
    Remote,
}

/// Display information and endpoints for a registered machine.
#[derive(Clone, Debug)]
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

impl From<store::MachineInfo> for MachineInfo {
    fn from(info: store::MachineInfo) -> Self {
        Self {
            id: info.id,
            name: info.name,
            kind: match info.kind {
                store::MachineKind::Local => MachineKind::Local,
                store::MachineKind::Remote => MachineKind::Remote,
            },
            addresses: info.addresses,
        }
    }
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

impl From<StoreError> for PairingError {
    fn from(error: StoreError) -> Self {
        let code = match error {
            StoreError::InvalidUri => PairingErrorCode::InvalidUri,
            StoreError::UnknownOffer => PairingErrorCode::UnknownOffer,
            StoreError::InvalidDeviceName => PairingErrorCode::InvalidDeviceName,
            StoreError::Used => PairingErrorCode::Used,
            StoreError::Expired => PairingErrorCode::Expired,
            StoreError::RateLimited => PairingErrorCode::RateLimited,
            StoreError::Unreachable => PairingErrorCode::Unreachable,
            StoreError::RegisteredLocalStoreFailed => PairingErrorCode::RegisteredLocalStoreFailed,
        };
        Self { code }
    }
}

/// Returns the local machine followed by all paired machines.
///
/// # Errors
/// Returns an error if the registry cannot be read or decoded.
pub fn machines(app_dir: String) -> Result<Vec<MachineInfo>> {
    let app_dir = PathBuf::from(app_dir);
    #[cfg(target_os = "ios")]
    protect_key_directory(&app_dir)?;
    Ok(store::list(&app_dir)?
        .into_iter()
        .map(MachineInfo::from)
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
    let app_dir = PathBuf::from(app_dir);
    #[cfg(target_os = "ios")]
    protect_key_directory(&app_dir).map_err(|_| PairingError {
        code: PairingErrorCode::RegisteredLocalStoreFailed,
    })?;
    let info = store::add(&app_dir, &pair_uri, name, &device_name, RPC_TIMEOUT)?;
    drop(pair_uri);
    drop(device_name);
    Ok(info.into())
}

/// Forgets a paired machine and removes its saved private key.
///
/// # Errors
/// Returns an error for an invalid machine identifier or failed filesystem operation.
pub fn remove_machine(app_dir: String, id: String) -> Result<()> {
    let app_dir = PathBuf::from(app_dir);
    let removed = store::remove(&app_dir, &id);
    drop(id);
    Ok(removed?)
}

pub(super) fn machine_for_daemon(
    app_dir: &Path,
    matches: impl Fn(&[u8; 32]) -> bool,
) -> Result<Option<String>> {
    Ok(store::machine_for_daemon(app_dir, matches)?)
}

pub(super) fn connect_remote(app_dir: &Path, id: &str, kind: Option<&str>) -> Result<Client> {
    Ok(store::connect_remote(app_dir, id, kind, RPC_TIMEOUT)?)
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
