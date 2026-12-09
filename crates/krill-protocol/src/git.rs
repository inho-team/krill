//! Files and Changes requests and results.

use serde::{Deserialize, Serialize};

/// Reads a worktree's current Git status.
pub const GIT_STATUS: &str = "git.status";
/// Reads a staged or working-tree patch for one file.
pub const GIT_DIFF: &str = "git.diff";

/// Folder in which to run Git status.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitStatusParams {
    /// A directory in the working tree.
    pub path: String,
}

/// A worktree and its bounded set of changes.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitStatus {
    /// Root of the working tree.
    pub root: String,
    /// Current branch, or none when HEAD is detached.
    pub branch: Option<String>,
    /// Commits ahead of the upstream branch.
    pub ahead: u32,
    /// Commits behind the upstream branch.
    pub behind: u32,
    /// Changed and untracked paths in Git's order.
    pub entries: Vec<GitEntry>,
    /// Whether additional entries were omitted.
    pub truncated: bool,
}

/// Status of one changed path.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitEntry {
    /// Path relative to the worktree root.
    pub path: String,
    /// Prior path in a rename or copy.
    pub orig_path: Option<String>,
    /// Index status in Git's porcelain notation.
    pub index: char,
    /// Working-tree status in Git's porcelain notation.
    pub worktree: char,
}

/// Arguments for a file diff.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitDiffParams {
    /// A directory in the working tree.
    pub path: String,
    /// File relative to the worktree root.
    pub file: String,
    /// Compare the index to HEAD instead of the working copy to the index.
    pub staged: bool,
}

/// A bounded single-file diff.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitDiff {
    /// Plain Git patch text or Git's binary-file notice.
    pub text: String,
    /// Whether the patch reached an output limit.
    pub truncated: bool,
    /// Whether Git identified the file as binary.
    pub binary: bool,
}
