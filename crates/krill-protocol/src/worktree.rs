//! Requests and results for repository and worktree management.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::api::TermId;

/// Registers a Git repository.
pub const REPO_ADD: &str = "repo.add";
/// Lists registered repositories.
pub const REPO_LIST: &str = "repo.list";
/// Shows a registered repository.
pub const REPO_SHOW: &str = "repo.show";
/// Sets a repository’s default base override.
pub const REPO_SET_BASE: &str = "repo.set_base";
/// Creates a managed worktree.
pub const WORKTREE_CREATE: &str = "worktree.create";
/// Lists managed worktrees.
pub const WORKTREE_LIST: &str = "worktree.list";
/// Shows a managed worktree.
pub const WORKTREE_SHOW: &str = "worktree.show";
/// Removes a managed worktree.
pub const WORKTREE_RM: &str = "worktree.rm";
/// Updates worktree metadata.
pub const WORKTREE_SET: &str = "worktree.set";

/// Whether to run the repository’s configured setup command.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SetupMode {
    /// Run the setup command when present.
    #[default]
    Run,
    /// Skip the setup command.
    Skip,
}

/// Repository directory to register.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RepoAddParams {
    /// An absolute path inside the repository.
    pub path: PathBuf,
}

/// Repository selector with a fallback to the caller’s directory.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RepoSelector {
    /// ID, name, or absolute path. When absent, uses the caller’s directory.
    pub selector: Option<String>,
    /// Absolute working directory of the caller.
    pub cwd: PathBuf,
}

/// Sets the default base override for a registered repository.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RepoSetBaseParams {
    /// Repository to update.
    pub repo: RepoSelector,
    /// Git reference to use by default.
    pub base: String,
}

/// Registered repository.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Repo {
    /// Session-local repository identifier.
    pub id: i64,
    /// Canonical Git repository root.
    pub path: PathBuf,
    /// Repository directory name.
    pub name: String,
    /// Default branch discovered at registration.
    pub default_branch: String,
    /// Explicit default base override.
    pub base: Option<String>,
}

/// Registered repositories in identifier order.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RepoListResult {
    /// Registered repositories.
    pub repos: Vec<Repo>,
}

/// Worktree selector and its path context.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeSelector {
    /// Explicit selector or the current selector.
    pub selector: String,
    /// Absolute working directory of the caller.
    pub cwd: PathBuf,
}

/// Creates a Git worktree in a registered repository.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeCreateParams {
    /// Repository to use.
    pub repo: RepoSelector,
    /// Requested name before normalization and collision handling.
    pub name: String,
    /// Explicit Git base reference.
    pub base: Option<String>,
    /// Optional worktree selector for lineage.
    pub parent: Option<String>,
    /// Whether to run the repository setup command.
    #[serde(default)]
    pub setup: SetupMode,
    /// Calling terminal for receipt scoping.
    pub caller: Option<TermId>,
    /// Identifier reused on retries.
    pub request_id: Option<String>,
}

/// Lists managed worktrees.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeListParams {
    /// Optional repository filter.
    pub repo: Option<RepoSelector>,
}

/// Looks up a managed worktree.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeShowParams {
    /// Worktree to look up.
    pub target: WorktreeSelector,
    /// For a path selector, chooses the innermost containing worktree.
    #[serde(default)]
    pub containing: bool,
}

/// Removes a managed worktree.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeRmParams {
    /// Explicit worktree to remove.
    pub target: WorktreeSelector,
    /// Allows Git to remove an unclean worktree.
    #[serde(default)]
    pub force: bool,
    /// Also deletes the worktree branch.
    #[serde(default)]
    pub delete_branch: bool,
}

/// Updates metadata on a managed worktree.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeSetParams {
    /// Worktree to update.
    pub target: WorktreeSelector,
    /// New display name, or none to keep the current value.
    pub display_name: Option<String>,
    /// New comment, or none to keep the current value.
    pub comment: Option<String>,
    /// New status, or none to keep the current value.
    pub status: Option<String>,
}

/// Managed worktree and its metadata.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Worktree {
    /// Session-local worktree identifier.
    pub id: i64,
    /// Identifier of the registered repository.
    pub repo_id: i64,
    /// Canonical worktree directory.
    pub path: PathBuf,
    /// Normalized worktree name.
    pub name: String,
    /// Local Git branch.
    pub branch: String,
    /// Git base reference used when creating the branch.
    pub base: String,
    /// Optional parent worktree identifier.
    pub parent_id: Option<i64>,
    /// User-facing display name.
    pub display_name: Option<String>,
    /// User-supplied comment.
    pub comment: Option<String>,
    /// User-supplied status.
    pub status: Option<String>,
}

/// Created worktree and setup outcome.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeCreateResult {
    /// The new worktree.
    #[serde(flatten)]
    pub worktree: Worktree,
    /// Identifier of the setup terminal, if started.
    pub setup_terminal: Option<TermId>,
    /// Fetch or setup diagnostics.
    pub warnings: Vec<String>,
}

/// Managed worktrees in identifier order.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeListResult {
    /// Matching managed worktrees.
    pub worktrees: Vec<Worktree>,
}

/// Removed worktree and branch deletion outcome.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WorktreeRmResult {
    /// Identifier of the removed worktree.
    pub id: i64,
    /// Whether the local branch was deleted.
    pub branch_deleted: bool,
    /// Diagnostics from any unsuccessful branch deletion.
    pub warnings: Vec<String>,
}
