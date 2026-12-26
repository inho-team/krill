//! Error shared across the engine. Uses no other crate.

use std::fmt;

/// An error that any layer of the engine can raise.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TradeError {
    /// The received value cannot be read in the engine's format. Holds what was being read and what was
    /// received.
    Invalid { what: &'static str, got: String },
    /// A command or request was used incorrectly.
    Usage(String),
}

impl TradeError {
    pub fn invalid(what: &'static str, got: impl Into<String>) -> Self {
        Self::Invalid {
            what,
            got: got.into(),
        }
    }
}

impl fmt::Display for TradeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Invalid { what, got } => write!(f, "cannot read {what}: {got:?}"),
            Self::Usage(message) => f.write_str(message),
        }
    }
}

impl std::error::Error for TradeError {}

pub type Result<T> = std::result::Result<T, TradeError>;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_holds_the_value_it_could_not_read() {
        let e = TradeError::invalid("interval", "7m");
        assert_eq!(e.to_string(), "cannot read interval: \"7m\"");
    }
}
