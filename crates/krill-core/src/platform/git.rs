//! Process isolation and path decoding for the system Git command.

use std::io;
use std::path::PathBuf;
use std::process::{Child, Command};

#[cfg(unix)]
pub(crate) fn isolate(command: &mut Command) {
    use std::os::unix::process::CommandExt;

    let _command = command.process_group(0);
}

#[cfg(not(unix))]
pub(crate) fn isolate(_command: &mut Command) {}

pub(crate) fn terminate(child: &mut Child) {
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

#[cfg(unix)]
#[expect(
    clippy::unnecessary_wraps,
    reason = "matches the Windows UTF-8 decoder"
)]
pub(crate) fn path(bytes: Vec<u8>) -> io::Result<PathBuf> {
    use std::ffi::OsString;
    use std::os::unix::ffi::OsStringExt;

    Ok(PathBuf::from(OsString::from_vec(bytes)))
}

#[cfg(not(unix))]
pub(crate) fn path(bytes: Vec<u8>) -> io::Result<PathBuf> {
    String::from_utf8(bytes)
        .map(PathBuf::from)
        .map_err(io::Error::other)
}
