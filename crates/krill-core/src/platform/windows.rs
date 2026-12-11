use std::io::{self, Read, Write};
use std::path::Path;
use std::process;
use std::time::Duration;

use super::{ExitInfo, PlatformError, SpawnSpec};

/// Signal number used to force-stop a child process.
pub const KILL: i32 = 9;

/// An unavailable local socket listener on Windows.
pub struct Listener {
    _unsupported: (),
}

impl Listener {
    /// Binds a local socket.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn bind(_path: &Path) -> Result<Self, PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Waits for a local socket connection.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn accept(&self) -> Result<Stream, PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Does nothing: Windows has no local socket listener to wake.
    pub fn wake(&self) {}
}

/// Always `false`: Windows has no local socket listener.
pub fn accept_retryable(_error: &PlatformError) -> bool {
    false
}

/// An unavailable local byte stream on Windows.
pub struct Stream {
    _unsupported: (),
}

impl Stream {
    /// Connects to a local socket.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn connect(_path: &Path) -> Result<Self, PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Duplicates the socket descriptor.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn try_clone(&self) -> Result<Self, PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Closes both directions of the connection.
    pub fn shutdown(&self) {}

    /// Not available on Windows.
    ///
    /// # Errors
    ///
    /// Always returns `Unsupported`.
    pub fn set_read_timeout(&self, _timeout: Duration) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Read for Stream {
    fn read(&mut self, _buf: &mut [u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Write for Stream {
    fn write(&mut self, _bytes: &[u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }

    fn flush(&mut self) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

/// Not available on Windows.
///
/// # Errors
///
/// Always returns [`PlatformError::Unsupported`].
pub fn start_detached(_exe: &Path) -> Result<process::Child, PlatformError> {
    Err(PlatformError::Unsupported)
}

/// Starts a command in a detached session.
///
/// # Errors
///
/// Always returns [`PlatformError::Unsupported`] on Windows.
pub fn spawn_detached(_cmd: process::Command) -> Result<process::Child, PlatformError> {
    Err(PlatformError::Unsupported)
}

/// An unavailable pseudo-terminal on Windows.
pub struct Pty {
    _unsupported: (),
}

/// An unavailable pseudo-terminal reader on Windows.
pub struct PtyReader {
    _unsupported: (),
}

impl PtyReader {
    /// Not available on Windows.
    ///
    /// # Errors
    ///
    /// Always returns `Unsupported`.
    pub fn wait_readable(&self, _timeout: Duration) -> io::Result<bool> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Read for PtyReader {
    fn read(&mut self, _buf: &mut [u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Pty {
    /// Not available on Windows.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`].
    pub fn enable_nonblocking(&self) -> Result<(), PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Not available on Windows.
    ///
    /// # Errors
    ///
    /// Always returns `Unsupported`.
    pub fn write_available(&self, _bytes: &[u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }

    /// Starts a terminal process.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn spawn(_req: &SpawnSpec) -> Result<(Self, Child), PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Opens a blocking reader for terminal output.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn reader(&self) -> Result<PtyReader, PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Writes bytes to the terminal input.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn write_all(&self, _bytes: &[u8]) -> Result<(), PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Sets the terminal dimensions in columns and rows.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn resize(&self, _cols: u16, _rows: u16) -> Result<(), PlatformError> {
        Err(PlatformError::Unsupported)
    }
}

/// An unavailable terminal child process on Windows.
#[non_exhaustive]
pub struct Child {
    /// Process ID assigned at spawn.
    pub pid: u32,
}

impl Child {
    /// Signals the child's process group.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn signal_group(&self, _signal: i32) -> Result<(), PlatformError> {
        Err(PlatformError::Unsupported)
    }

    /// Checks whether the child has exited.
    ///
    /// # Errors
    ///
    /// Always returns [`PlatformError::Unsupported`] on Windows.
    pub fn try_wait(&self) -> Result<Option<ExitInfo>, PlatformError> {
        Err(PlatformError::Unsupported)
    }
}

/// Attempts to acquire an exclusive flock on an open file.
///
/// # Errors
///
/// Always returns [`PlatformError::Unsupported`] on Windows.
pub fn try_flock(_file: &std::fs::File) -> Result<bool, PlatformError> {
    Err(PlatformError::Unsupported)
}
