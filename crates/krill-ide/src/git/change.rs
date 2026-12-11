//! Changed paths between a worktree and its base.

/// How a file differs from the dispatch base.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ChangeKind {
    /// The file was added.
    Added,
    /// The file's contents or metadata changed.
    Modified,
    /// The file was removed.
    Deleted,
}

/// A changed path and its final kind of change.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Change {
    /// Worktree-relative path using forward slashes.
    pub path: String,
    /// How this path differs from the base.
    pub kind: ChangeKind,
}
