//! OS integration for local daemon connections and holder launch.

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub(crate) use unix::{Stream, endpoint_is_socket, holder_command, private_dir, private_file};

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::{Stream, endpoint_is_socket, holder_command, private_dir, private_file};
