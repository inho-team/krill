//! Requests and results for a single directory listing.

use serde::{Deserialize, Serialize};

/// Lists a directory without descending into subdirectories.
pub const FS_LIST: &str = "fs.list";
/// Replaces this connection's active Files tree and expanded directories.
pub const FS_WATCH: &str = "fs.watch";
/// Maximum expanded directories in a single subscription.
pub const MAX_EXPANDED_DIRS: usize = 128;
/// Maximum paths in one Files invalidation.
pub const MAX_CHANGED_DIRS: usize = 32;
/// The requested path does not identify an existing directory.
pub const NOT_FOUND: i32 = -32016;

/// Directory whose immediate children are requested.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsListParams {
    /// Path on the daemon's machine.
    pub path: String,
    /// Resume after this name using the same directory and filters.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<String>,
    /// Exclude names beginning with a dot.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hide_dotfiles: bool,
    /// Apply search's ignore rules and omit directories excluded from watching.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub hide_ignored: bool,
}

/// Immediate children of a directory, ordered by their names.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsListResult {
    /// Up to 2000 entries, excluding `.git`.
    pub entries: Vec<FsEntry>,
    /// Whether entries were omitted because of encoding or response limits.
    pub truncated: bool,
    /// The last returned name when a further page is available.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next_cursor: Option<String>,
}

/// One directory entry.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsEntry {
    /// Name relative to the requested directory.
    pub name: String,
    /// Whether this entry can be expanded as a directory.
    pub dir: bool,
}

/// Desired Files coverage. Use null to release it, or omit a directory to collapse it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsWatchParams {
    /// Active directory on the daemon's machine.
    pub root: Option<String>,
    /// Absolute directories under the root.
    #[serde(default)]
    pub expanded: Vec<String>,
}

/// Files coverage that the daemon could set up.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FsWatchResult {
    /// Canonical active root, or null when the subscription is cleared.
    pub root: Option<String>,
    /// Requested paths that could not be watched and should be read directly.
    pub failed: Vec<String>,
}
