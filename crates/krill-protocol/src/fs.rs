//! Requests and results for a single directory listing.

use serde::{Deserialize, Serialize};

/// Lists a directory without descending into subdirectories.
pub const FS_LIST: &str = "fs.list";
/// The requested path does not identify an existing directory.
pub const NOT_FOUND: i32 = -32016;

/// Directory whose immediate children are requested.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsListParams {
    /// Path on the daemon's machine.
    pub path: String,
}

/// Immediate children of a directory, ordered by their names.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsListResult {
    /// Up to 2000 entries, excluding `.git`.
    pub entries: Vec<FsEntry>,
    /// Whether entries were omitted because of encoding or response limits.
    pub truncated: bool,
}

/// One directory entry.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsEntry {
    /// Name relative to the requested directory.
    pub name: String,
    /// Whether this entry can be expanded as a directory.
    pub dir: bool,
}
