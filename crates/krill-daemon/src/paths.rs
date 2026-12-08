// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/paths.rs, Apache-2.0.
//! Creation of private session directories.

use std::io;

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
