//! Shared change-ledger types consumed by batch validation and apply.

use std::fmt;
use std::str::FromStr;

use serde::{Deserialize, Serialize};

/// Kind of edit a change makes to a page.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChangeOp {
    /// The page does not exist yet.
    Create,
    /// The page is replaced.
    Update,
    /// The page is removed.
    Delete,
}

impl ChangeOp {
    /// Returns the lowercase wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Create => "create",
            Self::Update => "update",
            Self::Delete => "delete",
        }
    }
}

impl fmt::Display for ChangeOp {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

impl FromStr for ChangeOp {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        match text {
            "create" => Ok(Self::Create),
            "update" => Ok(Self::Update),
            "delete" => Ok(Self::Delete),
            other => Err(format!("unknown change op: {other}")),
        }
    }
}

/// Outcome of applying one change.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Decision {
    /// The change was written to disk.
    Applied,
    /// The user excluded the change.
    Excluded,
    /// The page changed since the proposal, so nothing was written.
    Conflict,
    /// Approved and waiting for the page owner to apply it.
    Forwarded,
}

impl Decision {
    /// Returns the lowercase wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Applied => "applied",
            Self::Excluded => "excluded",
            Self::Conflict => "conflict",
            Self::Forwarded => "forwarded",
        }
    }
}

impl fmt::Display for Decision {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(self.as_str())
    }
}

impl FromStr for Decision {
    type Err = String;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        match text {
            "applied" => Ok(Self::Applied),
            "excluded" => Ok(Self::Excluded),
            "conflict" => Ok(Self::Conflict),
            "forwarded" => Ok(Self::Forwarded),
            other => Err(format!("unknown decision: {other}")),
        }
    }
}

/// One proposed page change.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    /// Ledger row id.
    pub id: i64,
    /// Page path relative to the wiki root.
    pub path: String,
    /// Owner ID for host-scoped changes.
    pub host: Option<String>,
    /// What the change does.
    pub op: ChangeOp,
    /// SHA-256 hex of the page the proposal was based on.
    pub base_hash: Option<String>,
    /// New page text for `create` and `update`.
    pub content: Option<String>,
    /// Why the change was proposed.
    pub reason: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strings_round_trip() {
        for op in [ChangeOp::Create, ChangeOp::Update, ChangeOp::Delete] {
            assert_eq!(op.as_str().parse::<ChangeOp>(), Ok(op));
        }
        for decision in [Decision::Applied, Decision::Excluded, Decision::Conflict] {
            assert_eq!(decision.as_str().parse::<Decision>(), Ok(decision));
        }
        assert!("nope".parse::<ChangeOp>().is_err());
        assert!("nope".parse::<Decision>().is_err());
    }
}
