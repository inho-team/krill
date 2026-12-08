// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/client.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/server.rs, Apache-2.0.
//! Exclusive ownership of a session's core.

use std::fmt;
use std::fs::{File, OpenOptions};
use std::io;
use std::path::Path;
use std::thread;
use std::time::{Duration, Instant};

use krill_core::platform::{PlatformError, try_flock};

/// An exclusive lock released when this handle is dropped.
pub struct CoreLock {
    _file: File,
}

impl CoreLock {
    /// Acquires the file lock, waiting for a previous owner for at most `wait`.
    ///
    /// No timeout waits indefinitely. A zero duration performs one attempt. The lock file is kept on disk so
    /// competing processes always open the same inode.
    ///
    /// # Errors
    ///
    /// Returns an error on timeout or when the lock cannot be opened or acquired.
    pub fn acquire(path: &Path, wait: Option<Duration>) -> Result<Self, LockError> {
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(path)?;
        let start = Instant::now();
        loop {
            if try_flock(&file)? {
                return Ok(Self { _file: file });
            }
            let remaining = wait.map_or(Duration::MAX, |wait| wait.saturating_sub(start.elapsed()));
            if remaining.is_zero() {
                return Err(LockError::Busy);
            }
            thread::sleep(remaining.min(Duration::from_millis(10)));
        }
    }
}

/// The session lock could not be acquired.
#[derive(Debug)]
pub enum LockError {
    /// Another core still holds the lock.
    Busy,
    /// The lock file could not be opened.
    Open(io::Error),
    /// The operating system could not acquire the lock.
    Platform(PlatformError),
}

impl fmt::Display for LockError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Busy => formatter.write_str("the session core lock is busy"),
            Self::Open(error) => write!(formatter, "cannot open the session core lock: {error}"),
            Self::Platform(error) => {
                write!(formatter, "cannot acquire the session core lock: {error}")
            }
        }
    }
}

impl std::error::Error for LockError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Busy => None,
            Self::Open(error) => Some(error),
            Self::Platform(error) => Some(error),
        }
    }
}

impl From<io::Error> for LockError {
    fn from(error: io::Error) -> Self {
        Self::Open(error)
    }
}

impl From<PlatformError> for LockError {
    fn from(error: PlatformError) -> Self {
        Self::Platform(error)
    }
}
