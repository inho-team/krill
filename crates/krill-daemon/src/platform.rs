//! OS integration for local daemon connections and holder launch.

use std::io;
use std::path::Path;

use crate::memory::{MemError, MemSample};
use crate::service::{self, Action};

pub(crate) mod awake;
#[cfg(target_os = "linux")]
mod linux;
#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "linux")]
use linux as memory_platform;
#[cfg(target_os = "macos")]
use macos as memory_platform;

#[cfg(target_os = "macos")]
pub(crate) use macos::computer::Computer;

pub(crate) fn fill_child_base_env(env: &mut Vec<(String, String)>) {
    for name in ["HOME", "USER", "LOGNAME", "SHELL", "PATH", "TMPDIR"] {
        let supplied = env
            .iter()
            .any(|(key, _)| key == name || (cfg!(windows) && key.eq_ignore_ascii_case(name)));
        if !supplied && let Ok(value) = std::env::var(name) {
            env.push((name.into(), value));
        }
    }
}

pub(crate) fn service(action: Action, exe: &Path, home: &Path, dry_run: bool) -> io::Result<()> {
    match std::env::consts::OS {
        "macos" => service::launchd::run(action, exe, home, dry_run),
        "linux" => service::systemd::run(action, exe, home, dry_run),
        _ => Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "user service management is unsupported on this platform",
        )),
    }
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn sample(pid: u32) -> Result<MemSample, MemError> {
    if pid == 0 {
        return Err(io::Error::new(io::ErrorKind::InvalidInput, "expected a process PID").into());
    }
    memory_platform::sample(pid)
}

#[cfg(not(any(target_os = "linux", target_os = "macos")))]
pub(crate) fn sample(_pid: u32) -> Result<MemSample, MemError> {
    Err(MemError::Unsupported)
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub(crate) fn group_members(pgid: u32) -> io::Result<Vec<u32>> {
    memory_platform::group_members(pgid)
}

#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
pub(crate) fn group_members(pgid: u32) -> io::Result<Vec<u32>> {
    Ok(vec![pgid])
}

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub(crate) use unix::{
    Listener, Stream, TERMINATE_SIGNAL, Wake, WakeReader, endpoint_identity, install_shutdown,
    listener_unusable, private_dir, private_dir_new, private_file, wait_readable,
};

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::{
    Listener, Stream, TERMINATE_SIGNAL, Wake, WakeReader, endpoint_identity, install_shutdown,
    listener_unusable, private_dir, private_dir_new, private_file, wait_readable,
};
