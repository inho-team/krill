//! Files and Changes requests and results.

use serde::{Deserialize, Serialize};

use crate::editor::EditKey;

/// Reads a worktree's current Git status.
pub const GIT_STATUS: &str = "git.status";
/// Reads a staged or working-tree patch for one file.
pub const GIT_DIFF: &str = "git.diff";

/// Reads per-line blame for a file.
pub const GIT_BLAME: &str = "git.blame";
/// Reads the commit history of a file.
pub const GIT_LOG_FILE: &str = "git.log_file";
/// Reads a file at a commit.
pub const GIT_SHOW: &str = "git.show";
/// Stages one hunk in a file.
pub const GIT_STAGE_HUNK: &str = "git.stage_hunk";
/// Reverts one hunk in a file.
pub const GIT_REVERT_HUNK: &str = "git.revert_hunk";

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

/// Arguments for reading a file's blame.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitPathParams {
    /// Absolute path on the daemon's machine.
    pub path: String,
}

/// Blame information for one file line.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct BlameLine {
    /// Zero-based document line.
    pub line: u32,
    /// Commit object identifier, or forty zeroes for an uncommitted line.
    pub commit: String,
    /// Commit author.
    pub author: String,
    /// Commit time in RFC 3339 format.
    pub time: String,
    /// Commit summary.
    pub summary: String,
}

/// Per-line blame for a file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitBlameResult {
    /// Blame entries in document order.
    pub lines: Vec<BlameLine>,
}

/// Arguments for reading a file's commit history.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitLogFileParams {
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Maximum number of commits to return.
    pub limit: u32,
}

/// A commit from a file's history.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FileCommit {
    /// Commit object identifier.
    pub commit: String,
    /// Commit author.
    pub author: String,
    /// Commit time in RFC 3339 format.
    pub time: String,
    /// Commit subject.
    pub subject: String,
}

/// Commit history for a file.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitLogFileResult {
    /// Commits in history order.
    pub commits: Vec<FileCommit>,
}

/// Arguments for reading a file at a commit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitShowParams {
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Commit object identifier.
    pub commit: String,
}

/// Contents of a file at a commit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitShowResult {
    /// File contents at the requested commit.
    pub text: String,
}

/// Arguments for staging or reverting a file hunk.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitHunkParams {
    /// Request identifier scoped to the connection.
    pub key: EditKey,
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Unified patch containing the hunk.
    pub patch: String,
}
