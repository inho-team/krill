//! Shared wire types for text positions and changes.

use serde::{Deserialize, Serialize};

/// Zero-based location in a document, ordered by line and then column.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub struct Position {
    /// Document line.
    pub line: u32,
    /// Column measured in UTF-16 code units.
    pub character: u32,
}

/// Half-open range in a document.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Range {
    /// Inclusive start.
    pub start: Position,
    /// Exclusive end.
    pub end: Position,
}

/// Replacement for a range or the whole document.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Change {
    /// Range to replace, or none to replace the entire document.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub range: Option<Range>,
    /// Replacement text.
    pub text: String,
}
