//! File formats and rules for the shared wiki.

pub mod format;
pub mod names;
pub mod plan;
pub mod rules;

use std::fmt;

use krill_protocol::{errors, hosts::MAX_HOSTS};

/// Failure to read or write a shared wiki document.
#[derive(Debug)]
pub enum ShareError {
    /// A document did not match its TOML schema.
    Parse(toml::de::Error),
    /// A document could not be represented in TOML.
    Render(toml::ser::Error),
    /// The roster exceeded the number of participating hosts allowed.
    HostLimit,
}

impl ShareError {
    /// Returns the protocol error code associated with the failure.
    pub fn code(&self) -> &'static str {
        match self {
            Self::Parse(_) | Self::Render(_) => errors::INVALID_PARAMS,
            Self::HostLimit => errors::HOST_LIMIT,
        }
    }
}

impl fmt::Display for ShareError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Parse(error) => write!(formatter, "invalid shared wiki TOML: {error}"),
            Self::Render(error) => write!(formatter, "could not render shared wiki TOML: {error}"),
            Self::HostLimit => write!(formatter, "shared wiki supports at most {MAX_HOSTS} hosts"),
        }
    }
}

impl std::error::Error for ShareError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Parse(error) => Some(error),
            Self::Render(error) => Some(error),
            Self::HostLimit => None,
        }
    }
}
