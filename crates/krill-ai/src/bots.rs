//! Bot registry: named agent identities with a home folder and a Home Chat terminal.
//!
//! Operations take a [`Transaction`](krill_core::store::Transaction); use
//! [`Store::write`](krill_core::store::Store::write) for mutations. Timestamps are Unix
//! milliseconds supplied by the caller.

use std::fmt;
use std::str::FromStr;

use krill_core::store::StoreError;

pub mod agenda;
pub mod config;
pub mod hop;
pub mod inbox;
pub mod jobs;
pub mod memory;
pub mod registry;
pub mod schedule;
pub mod tickets;

/// The reserved party name that stands for the human user.
const ME: &str = "me";

/// A participant in tickets and messages: the user or a named bot.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub enum Party {
    /// The human user.
    Me,
    /// A bot, by its registry name.
    Bot(String),
}

impl fmt::Display for Party {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Me => formatter.write_str(ME),
            Self::Bot(name) => formatter.write_str(name),
        }
    }
}

impl FromStr for Party {
    type Err = StoreError;

    /// Parses `"me"` as [`Party::Me`] and any valid bot name as [`Party::Bot`].
    ///
    /// # Errors
    ///
    /// Returns `bot_name_invalid` when the text is neither `me` nor a valid bot name.
    fn from_str(value: &str) -> Result<Self, Self::Err> {
        if value == ME {
            return Ok(Self::Me);
        }
        registry::validate_name(value)?;
        Ok(Self::Bot(value.to_owned()))
    }
}

impl serde::Serialize for Party {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.collect_str(self)
    }
}
