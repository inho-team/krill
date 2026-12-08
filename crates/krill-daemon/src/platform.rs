//! OS integration for local daemon connections and holder launch.

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub(crate) use unix::{
    Listener, Stream, TERMINATE_SIGNAL, endpoint_identity, install_shutdown, private_dir,
    private_file,
};

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::{
    Listener, Stream, TERMINATE_SIGNAL, endpoint_identity, install_shutdown, private_dir,
    private_file,
};
