//! Session-local `SQLite` storage for repositories and orchestration.

use std::path::Path;
use std::time::Duration;
use std::{fmt, io};

use rusqlite::{Connection, TransactionBehavior};

/// Transaction passed to storage operations.
pub use rusqlite::Transaction;

mod backup;
pub mod kv;
mod layout;
mod migrations;
mod projects;

pub use layout::TerminalWrite;

/// The `SQLite` connection for an open session database.
pub struct Store {
    connection: Connection,
}

impl Store {
    pub(crate) fn connection(&self) -> &Connection {
        &self.connection
    }

    /// Opens a session database and applies pending migrations.
    ///
    /// # Errors
    ///
    /// Returns an error when the database cannot be configured or migrated.
    pub fn open(path: &Path) -> Result<Self, StoreError> {
        let mut connection = Connection::open(path)?;
        connection.busy_timeout(Duration::from_secs(5))?;
        let mode: String =
            connection.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get(0))?;
        if mode != "wal" {
            return Err(StoreError::JournalMode(mode));
        }
        connection.pragma_update(None, "cache_size", -2048)?;
        connection.pragma_update(None, "foreign_keys", true)?;
        migrations::apply(&mut connection)?;
        Ok(Self { connection })
    }

    /// Runs a callback in a transaction and commits its successful result.
    ///
    /// `SQLite` rolls back the transaction if the callback returns an error.
    ///
    /// # Errors
    ///
    /// Returns the callback error or a database error when starting or committing the transaction.
    pub fn tx<T>(
        &mut self,
        f: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        self.transaction(TransactionBehavior::Deferred, f)
    }

    /// Acquires the write lock before running a callback that reads and changes state.
    ///
    /// # Errors
    ///
    /// Returns the callback error or an error acquiring the write lock or committing the transaction.
    pub fn write<T>(
        &mut self,
        f: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        self.transaction(TransactionBehavior::Immediate, f)
    }

    fn transaction<T>(
        &self,
        behavior: TransactionBehavior,
        f: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
    ) -> Result<T, StoreError> {
        let transaction = Transaction::new_unchecked(&self.connection, behavior)?;
        let value = f(&transaction)?;
        transaction.commit()?;
        Ok(value)
    }
}

/// A database operation failed.
#[derive(Debug)]
pub enum StoreError {
    /// `SQLite` rejected a database operation.
    Sqlite(rusqlite::Error),
    /// The profile snapshot could not be read, written, or restored.
    Backup(io::Error),
    /// The profile or its snapshots failed verification.
    CorruptProfile(&'static str),
    /// The idle timer could not start.
    IdleTimer(io::Error),
    /// The database could not switch to write-ahead logging.
    JournalMode(String),
    /// The on-disk schema version cannot be opened by this build.
    UnsupportedVersion(i64),
    /// An operation attempted to complete a receipt without a pending reservation.
    ReceiptNotPending,
    /// A persisted result could not be decoded.
    Json(serde_json::Error),
    /// An orchestration operation rejected the requested state change or lookup.
    Orchestration {
        /// A stable protocol error code.
        code: &'static str,
        /// The reason the operation was rejected.
        message: String,
    },
}

impl fmt::Display for StoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Orchestration { message, .. } => formatter.write_str(message),
            Self::ReceiptNotPending => formatter.write_str("receipt has no pending reservation"),
            Self::Json(error) => write!(formatter, "invalid stored result: {error}"),
            Self::Sqlite(error) => write!(formatter, "session database: {error}"),
            Self::Backup(error) => write!(formatter, "profile backup: {error}"),
            Self::CorruptProfile(reason) => write!(formatter, "corrupt profile database: {reason}"),
            Self::IdleTimer(error) => write!(formatter, "session database idle timer: {error}"),
            Self::JournalMode(mode) => {
                write!(formatter, "session database requires WAL, got {mode}")
            }
            Self::UnsupportedVersion(version) => {
                write!(
                    formatter,
                    "unsupported session database schema version {version}"
                )
            }
        }
    }
}

impl std::error::Error for StoreError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Sqlite(error) => Some(error),
            Self::IdleTimer(error) | Self::Backup(error) => Some(error),
            Self::Json(error) => Some(error),
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}

impl From<serde_json::Error> for StoreError {
    fn from(error: serde_json::Error) -> Self {
        Self::Json(error)
    }
}

impl From<io::Error> for StoreError {
    fn from(error: io::Error) -> Self {
        Self::Backup(error)
    }
}
