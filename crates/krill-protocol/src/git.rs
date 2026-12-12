//! Files and Changes requests and results.

use serde::{Deserialize, Serialize};

use crate::editor::EditKey;

/// Reads a worktree's current Git status.
pub const GIT_STATUS: &str = "git.status";
/// Replaces this connection's observed Git worktree for Changes.
pub const GIT_WATCH_STATUS: &str = "git.watch_status";
/// Reads a staged or working-tree patch for one file.
pub const GIT_DIFF: &str = "git.diff";
/// Lists commits reachable from a revision, newest first.
pub const GIT_LOG: &str = "git.log";
/// Reads one commit's message and patch.
pub const GIT_SHOW_COMMIT: &str = "git.show_commit";
/// Lists local and `origin` branches.
pub const GIT_BRANCHES: &str = "git.branches";
/// Adds files to the index.
pub const GIT_STAGE: &str = "git.stage";
/// Removes files from the index, keeping the working copy.
pub const GIT_UNSTAGE: &str = "git.unstage";
/// Starts a commit job for the staged changes.
pub const GIT_COMMIT: &str = "git.commit";
/// Starts a push job for the current branch.
pub const GIT_PUSH: &str = "git.push";
/// Switches to an existing or new branch.
pub const GIT_CHECKOUT: &str = "git.checkout";
/// Applies commits onto the current branch.
pub const GIT_CHERRY_PICK: &str = "git.cherry_pick";
/// Creates commits that undo the given commits.
pub const GIT_REVERT: &str = "git.revert";
/// Continues, skips, or aborts a stopped cherry-pick or revert.
pub const GIT_SEQUENCE: &str = "git.sequence";
/// Reads the GitHub pull request of the current branch.
pub const GIT_PR: &str = "git.pr";
/// Starts a job that opens a GitHub pull request for the current branch.
pub const GIT_PR_CREATE: &str = "git.pr_create";
/// Reads a recent git job.
pub const GIT_JOB: &str = "git.job";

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
    /// Multi-step operation stopped in the worktree, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub operation: Option<GitOperation>,
    /// Paths with unresolved conflicts.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conflicts: Vec<String>,
}

/// A multi-step Git operation waiting for the user.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum GitOperation {
    /// A cherry-pick stopped on a conflict or an empty commit.
    CherryPick,
    /// A revert stopped on a conflict.
    Revert,
    /// A merge started outside krill.
    Merge,
    /// A rebase started outside krill.
    Rebase,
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

/// Parameters for [`GIT_LOG`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LogParams {
    /// A directory in the working tree.
    pub path: String,
    /// Starting revision; defaults to HEAD.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rev: Option<String>,
    /// Most commits returned; defaults to 50 and is capped at 200.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    /// Commits to skip from the start, for paging.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skip: Option<u32>,
}

/// Result of [`GIT_LOG`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LogResult {
    /// Commits, newest first; empty before the first commit.
    pub commits: Vec<GitCommit>,
}

/// Summary of one commit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitCommit {
    /// Full object name.
    pub hash: String,
    /// Abbreviated object name.
    pub short: String,
    /// First line of the message.
    pub subject: String,
    /// Author name.
    pub author: String,
    /// Commit time in Unix seconds.
    pub time: i64,
    /// Full parent object names.
    pub parents: Vec<String>,
}

/// Parameters for [`GIT_SHOW_COMMIT`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ShowParams {
    /// A directory in the working tree.
    pub path: String,
    /// Commit to read.
    pub commit: String,
}

/// Result of [`GIT_SHOW_COMMIT`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitShow {
    /// Commit summary.
    pub commit: GitCommit,
    /// Message after the subject line.
    pub body: String,
    /// Plain patch text.
    pub patch: String,
    /// Whether the patch reached an output limit.
    pub truncated: bool,
}

/// Result of [`GIT_BRANCHES`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitBranches {
    /// Checked-out branch, or none when HEAD is detached.
    pub current: Option<String>,
    /// Local branches.
    pub local: Vec<LocalBranch>,
    /// `origin` remote-tracking branches, such as `origin/main`.
    pub remote: Vec<String>,
}

/// A local branch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LocalBranch {
    /// Branch name.
    pub name: String,
    /// Upstream branch, such as `origin/main`.
    pub upstream: Option<String>,
    /// Commits ahead of the upstream.
    pub ahead: u32,
    /// Commits behind the upstream.
    pub behind: u32,
    /// Worktree that has the branch checked out, if any.
    pub worktree: Option<String>,
}

/// Parameters for [`GIT_STAGE`] and [`GIT_UNSTAGE`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct FilesParams {
    /// A directory in the working tree.
    pub path: String,
    /// Paths relative to the worktree root.
    pub files: Vec<String>,
    /// Client token; a repeated token returns the first result without running again.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Parameters for [`GIT_COMMIT`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CommitParams {
    /// A directory in the working tree.
    pub path: String,
    /// Commit message.
    pub message: String,
    /// Client retry token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Parameters for [`GIT_PUSH`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushParams {
    /// A directory in the working tree.
    pub path: String,
    /// Client retry token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Parameters for [`GIT_PR_CREATE`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PrCreateParams {
    /// A directory in the working tree.
    pub path: String,
    /// Pull request title.
    pub title: String,
    /// Pull request description.
    #[serde(default)]
    pub body: String,
    /// Base branch; defaults to the repository default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base: Option<String>,
    /// Open as a draft.
    #[serde(default)]
    pub draft: bool,
    /// Client retry token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Result of a request that starts a job.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct JobStarted {
    /// Job number, reported again by the `git_job` event.
    pub job: u64,
}

/// Parameters for [`GIT_CHECKOUT`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CheckoutParams {
    /// A directory in the working tree.
    pub path: String,
    /// Branch to switch to or create.
    pub branch: String,
    /// Create the branch instead of switching to an existing one.
    #[serde(default)]
    pub create: bool,
    /// Start point of a new branch; defaults to HEAD.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub start: Option<String>,
    /// Client retry token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Result of [`GIT_CHECKOUT`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CheckoutResult {
    /// Branch now checked out.
    pub branch: String,
    /// Full object name of HEAD.
    pub head: String,
    /// The durable ref that preserves the detached commit, when one was needed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub saved_ref: Option<String>,
    /// Git reported an error after the checkout had already applied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub warning: Option<String>,
}

/// Parameters for [`GIT_CHERRY_PICK`] and [`GIT_REVERT`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PickParams {
    /// A directory in the working tree.
    pub path: String,
    /// Commits in the order to apply.
    pub commits: Vec<String>,
    /// Client retry token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Parameters for [`GIT_SEQUENCE`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SequenceParams {
    /// A directory in the working tree.
    pub path: String,
    /// What to do with the stopped operation.
    pub action: SequenceAction,
    /// Client retry token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
}

/// Next step for a stopped cherry-pick or revert.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SequenceAction {
    /// Commit the resolved changes and go on.
    Continue,
    /// Drop the current commit and go on.
    Skip,
    /// Return to the state before the operation.
    Abort,
}

/// How a cherry-pick, revert, or sequence step ended.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum PickOutcome {
    /// Every commit was applied.
    Done {
        /// Full object name of HEAD.
        head: String,
    },
    /// Git stopped on a conflict.
    Conflict {
        /// Paths with unresolved conflicts.
        files: Vec<String>,
        /// Commit being applied, when Git records it.
        current: Option<String>,
    },
    /// The operation was aborted.
    Aborted,
}

/// A GitHub pull request.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PullRequest {
    /// Pull request number.
    pub number: u64,
    /// Web address.
    pub url: String,
    /// GitHub state, such as `OPEN` or `MERGED`.
    pub state: String,
    /// Title.
    pub title: String,
    /// Whether it is a draft.
    pub draft: bool,
    /// Base branch.
    pub base: String,
    /// Head branch.
    pub head: String,
}

/// Result of [`GIT_PR`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PrResult {
    /// The current branch's pull request, if any.
    pub pr: Option<PullRequest>,
}

/// Parameters for [`GIT_JOB`].
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct JobParams {
    /// A directory in the working tree.
    pub path: String,
    /// Job number.
    pub job: u64,
}

/// What a job does.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum JobKind {
    /// Commit the staged changes.
    Commit,
    /// Push the current branch.
    Push,
    /// Open a pull request.
    PrCreate,
}

/// A recent job.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitJob {
    /// Job number.
    pub job: u64,
    /// Worktree root the job ran in.
    pub root: String,
    /// What the job does.
    pub kind: JobKind,
    /// Whether it is still running.
    pub running: bool,
    /// Result once finished.
    pub outcome: Option<JobOutcome>,
}

/// Result of a push.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushOutcome {
    /// Remote pushed to.
    pub remote: String,
    /// Remote branch updated.
    pub branch: String,
    /// Previous remote object name; none when the branch was created.
    pub old: Option<String>,
    /// New remote object name.
    pub new: String,
    /// Whether the remote branch was created.
    pub created: bool,
}

/// How a job ended.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum JobOutcome {
    /// The commit was created.
    Commit {
        /// New commit.
        commit: GitCommit,
        /// Git reported an error after the commit had already been recorded.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        warning: Option<String>,
    },
    /// The branch was pushed.
    Push(PushOutcome),
    /// The pull request was opened.
    PrCreate {
        /// New pull request.
        pr: PullRequest,
    },
    /// The job failed.
    Failed {
        /// Stable error code, such as `git_failed`.
        code: String,
        /// Git's or gh's reason.
        message: String,
    },
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pick_outcome_wire_shape() {
        let conflict = PickOutcome::Conflict {
            files: vec!["a.txt".into()],
            current: Some("abc".into()),
        };
        assert_eq!(
            serde_json::to_value(&conflict).unwrap(),
            serde_json::json!({"kind":"conflict","files":["a.txt"],"current":"abc"})
        );
    }

    #[test]
    fn old_status_without_operation_still_parses() {
        let status: GitStatus = serde_json::from_value(serde_json::json!({
            "root":"/r","branch":"main","ahead":0,"behind":0,"entries":[],"truncated":false
        }))
        .unwrap();
        assert_eq!((status.operation, status.conflicts.len()), (None, 0));
    }

    #[test]
    fn git_job_event_name() {
        let event = crate::api::Event::GitJob {
            job: 7,
            root: "/r".into(),
        };
        assert_eq!(serde_json::to_value(&event).unwrap()["type"], "git_job");
    }

    #[test]
    fn write_params_default_optional_fields() {
        let params: CheckoutParams =
            serde_json::from_value(serde_json::json!({"path":"/r","branch":"feat"})).unwrap();
        assert_eq!(
            (params.create, params.start, params.request_id),
            (false, None, None)
        );
    }
}

/// Desired Changes coverage. Use null to release it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitWatchParams {
    /// Directory in the worktree to observe on the daemon's machine.
    pub root: Option<String>,
}

/// Changes coverage that the daemon could set up.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct GitWatchResult {
    /// Canonical worktree root, or null when the subscription is cleared.
    pub root: Option<String>,
    /// Whether some paths could not be watched and the client should use refresh on demand.
    pub incomplete: bool,
}
