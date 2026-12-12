//! Process isolation and path decoding for the system Git command.

use std::io;
use std::path::PathBuf;
use std::process::{Child, Command};

/// Puts a Git child in its own process group so it can be stopped with its descendants.
#[cfg(unix)]
pub fn isolate(command: &mut Command) {
    use std::os::unix::process::CommandExt;

    let _command = command.process_group(0);
}

/// Puts a Git child in its own process group so it can be stopped with its descendants.
#[cfg(not(unix))]
pub fn isolate(_command: &mut Command) {}

/// Kills a Git child and its process group, then reaps it.
pub fn terminate(child: &mut Child) {
    #[cfg(unix)]
    {
        use nix::sys::signal::{Signal, killpg};
        use nix::unistd::Pid;

        if let Ok(pid) = i32::try_from(child.id()) {
            let _signal = killpg(Pid::from_raw(pid), Signal::SIGKILL);
        }
    }
    drop(child.kill());
    drop(child.wait());
}

/// Decodes a path printed by Git.
///
/// # Errors
///
/// Returns an error if the bytes are not a valid path on this platform.
#[cfg(unix)]
pub fn path(bytes: Vec<u8>) -> io::Result<PathBuf> {
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;

    Ok(PathBuf::from(OsString::from_vec(bytes)))
}

/// Decodes a path printed by Git.
///
/// # Errors
///
/// Returns an error if the bytes are not a valid path on this platform.
#[cfg(not(unix))]
pub fn path(bytes: Vec<u8>) -> io::Result<PathBuf> {
    String::from_utf8(bytes)
        .map(PathBuf::from)
        .map_err(io::Error::other)
}
