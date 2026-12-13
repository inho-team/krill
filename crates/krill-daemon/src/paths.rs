// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/paths.rs, Apache-2.0.
//! Creation of private session directories.

use std::io;
#[cfg(unix)]
use std::path::PathBuf;

pub use krill_protocol::paths::{PathsError, SessionPaths};

/// Creates the session and holder directories with mode `0700`.
///
/// Newly created parent directories are private as well.
///
/// # Errors
///
/// Returns an error if a directory cannot be created or made private.
pub fn ensure(paths: &SessionPaths) -> io::Result<()> {
    crate::platform::private_dir(&paths.root)?;
    crate::platform::private_dir(&paths.holders_dir)
}

/// Returns `KRILL_HOSTS_DIR`, or the `krill/hosts` folder under the user's home.
///
/// # Errors
///
/// Returns an error when the override and the user's home are both unavailable.
#[cfg(unix)]
pub(crate) fn hosts_root() -> io::Result<PathBuf> {
    if let Some(dir) = std::env::var_os("KRILL_HOSTS_DIR").filter(|dir| !dir.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    let home = std::env::home_dir().ok_or_else(|| io::Error::other("home directory is unknown"))?;
    Ok(home.join("krill/hosts"))
}
