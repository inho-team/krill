//! Global wiki: page format, index generation, change ledger and shared error type.

pub mod apply;
pub mod batch_file;
pub mod index;
pub mod ledger;
pub mod model;
pub mod page;
pub mod search;
pub mod share;

use std::fmt;
use std::io;

use krill_core::store::StoreError;

/// Failure of a wiki operation.
#[derive(Debug)]
pub enum WikiError {
    /// A filesystem operation failed.
    Io(io::Error),
    /// A page path is not a valid wiki page path.
    PathInvalid(String),
    /// The page changed since the caller last read it.
    Conflict(String),
    /// The content exceeds the size limit.
    TooLarge,
    /// The session store rejected an operation.
    Store(StoreError),
    /// The search index database failed.
    Index(rusqlite::Error),
}

impl WikiError {
    /// Returns the stable protocol error code for this error.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Io(_) => "wiki_io",
            Self::PathInvalid(_) => "wiki_path_invalid",
            Self::Conflict(_) => "wiki_conflict",
            Self::TooLarge => "wiki_too_large",
            Self::Store(_) => "wiki_store",
            Self::Index(_) => "wiki_index",
        }
    }
}

impl fmt::Display for WikiError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(formatter, "wiki io: {error}"),
            Self::PathInvalid(path) => write!(formatter, "invalid wiki path: {path}"),
            Self::Conflict(path) => write!(formatter, "wiki page changed concurrently: {path}"),
            Self::TooLarge => formatter.write_str("wiki content is too large"),
            Self::Store(error) => write!(formatter, "wiki store: {error}"),
            Self::Index(error) => write!(formatter, "wiki index: {error}"),
        }
    }
}

impl std::error::Error for WikiError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::Store(error) => Some(error),
            Self::Index(error) => Some(error),
            _ => None,
        }
    }
}

impl From<io::Error> for WikiError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<StoreError> for WikiError {
    fn from(error: StoreError) -> Self {
        Self::Store(error)
    }
}

impl From<rusqlite::Error> for WikiError {
    fn from(error: rusqlite::Error) -> Self {
        Self::Index(error)
    }
}
