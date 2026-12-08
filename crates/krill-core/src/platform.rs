// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/mod.rs, Apache-2.0.
//! Pseudo-terminal and child process operations.

use std::fmt;
use std::io;
use std::path::PathBuf;

pub(crate) mod git;

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub use unix::{Child, Listener, Pty, PtyReader, Stream, spawn_detached, try_flock};
#[cfg(unix)]
pub(crate) use unix::{KILL, accept_retryable, start_detached};

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub use windows::{Child, Listener, Pty, PtyReader, Stream, spawn_detached, try_flock};
#[cfg(windows)]
pub(crate) use windows::{KILL, accept_retryable, start_detached};

#[cfg(unix)]
const MASTER_HANGUP_IS_EIO: bool = cfg!(target_os = "linux");

/// Parameters for a program running on a new pseudo-terminal.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SpawnSpec {
    /// Executable followed by its arguments.
    pub argv: Vec<String>,
    /// Initial working directory.
    pub cwd: PathBuf,
    /// Complete child environment, with a UTF-8 `LANG` fallback.
    pub env: Vec<(String, String)>,
    /// Initial terminal width in columns.
    pub cols: u16,
    /// Initial terminal height in rows.
    pub rows: u16,
}

/// How a child process exited.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ExitInfo {
    /// Exit code when the process exited normally.
    pub code: Option<i32>,
    /// Signal number when a signal terminated the process.
    pub signal: Option<i32>,
}

/// A pseudo-terminal, child process, or local socket operation failed.
#[derive(Debug)]
pub enum PlatformError {
    /// The operation is unavailable on this platform.
    Unsupported,
    /// An operating system I/O error.
    Io(io::Error),
    /// Invalid parameters or unavailable process state.
    Sys(String),
}

impl fmt::Display for PlatformError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Unsupported => f.write_str("operation is unsupported on this platform"),
            Self::Io(error) => error.fmt(f),
            Self::Sys(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for PlatformError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::Unsupported | Self::Sys(_) => None,
        }
    }
}

impl From<io::Error> for PlatformError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}
