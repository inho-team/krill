//! Session-local `SQLite` storage for repositories and orchestration.

use std::fmt;
use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, Transaction};

mod migrations;

/// The `SQLite` connection for an open session database.
pub struct Store {
    connection: Connection,
}

impl Store {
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
        let transaction = self.connection.transaction()?;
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
    /// The database could not switch to write-ahead logging.
    JournalMode(String),
    /// The on-disk schema version cannot be opened by this build.
    UnsupportedVersion(i64),
}

impl fmt::Display for StoreError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Sqlite(error) => write!(formatter, "session database: {error}"),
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
            _ => None,
        }
    }
}

impl From<rusqlite::Error> for StoreError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Sqlite(error)
    }
}
