//! OS integration for local daemon connections and holder launch.

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub(crate) use unix::{Stream, endpoint_identity, private_dir, private_file};

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::{Stream, endpoint_identity, private_dir, private_file};
