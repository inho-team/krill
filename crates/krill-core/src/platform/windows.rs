use std::io::{self, Read};

use super::{ExitInfo, PlatformError, SpawnSpec};

/// An unavailable pseudo-terminal on Windows.
pub struct Pty {
    _unsupported: (),
}

/// An unavailable pseudo-terminal reader on Windows.
pub struct PtyReader {
    _unsupported: (),
}

impl Read for PtyReader {
    fn read(&mut self, _buf: &mut [u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Pty {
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
