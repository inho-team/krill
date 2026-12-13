//! Result types of the typed `git.*` calls.
//!
//! Required and defaulted fields mirror what the Dart screens do with the
//! old JSON: a field the screen casts non-null stays required, one it treats
//! as null or compares loosely gets a default.

use serde::Deserialize;
use serde_json::Value;

/// One changed path in a worktree.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitEntryView {
    /// Path relative to the worktree root.
    pub path: String,
    /// Index status in Git's porcelain notation (one character).
    pub index: String,
    /// Working-tree status in Git's porcelain notation (one character).
    pub worktree: String,
}

/// Multi-step operation stopped in a worktree.
#[derive(Clone, Debug, Eq, PartialEq, Deserialize)]
#[serde(from = "String")]
pub enum GitOperationView {
    /// A cherry-pick stopped.
    CherryPick,
    /// A revert stopped.
    Revert,
    /// A merge started outside krill.
    Merge,
    /// A rebase started outside krill.
    Rebase,
    /// An operation this build does not know; the raw name is kept.
    Unknown {
        /// Raw operation name from the daemon.
        kind: String,
    },
}

impl From<String> for GitOperationView {
    fn from(kind: String) -> Self {
        match kind.as_str() {
            "cherry_pick" => Self::CherryPick,
            "revert" => Self::Revert,
            "merge" => Self::Merge,
            "rebase" => Self::Rebase,
            _ => Self::Unknown { kind },
        }
    }
}

/// A worktree and its bounded set of changes.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitStatusView {
    /// Root of the working tree, or empty when the daemon sent none.
    #[serde(default)]
    pub root: String,
    /// Current branch, or none when HEAD is detached.
    pub branch: Option<String>,
    /// Commits ahead of the upstream branch.
    pub ahead: u32,
    /// Commits behind the upstream branch.
    pub behind: u32,
    /// Changed and untracked paths in Git's order.
    pub entries: Vec<GitEntryView>,
    /// Whether additional entries were omitted.
    #[serde(default)]
    pub truncated: bool,
    /// Multi-step operation stopped in the worktree, if any.
    pub operation: Option<GitOperationView>,
    /// Paths with unresolved conflicts.
    #[serde(default)]
    pub conflicts: Vec<String>,
}

/// Summary of one commit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitCommitView {
    /// Full object name.
    pub hash: String,
    /// Abbreviated object name, or empty when missing.
    #[serde(default)]
    pub short: String,
    /// First line of the message.
    pub subject: String,
    /// Author name, or empty when missing.
    #[serde(default)]
    pub author: String,
    /// Commit time in Unix seconds.
    pub time: i64,
}

/// Commits reachable from a revision, newest first.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitLogPageView {
    /// Commits, newest first.
    pub commits: Vec<GitCommitView>,
}

/// A local branch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct LocalBranchView {
    /// Branch name.
    pub name: String,
    /// Upstream branch, such as `origin/main`.
    pub upstream: Option<String>,
    /// Worktree that has the branch checked out, if any.
    pub worktree: Option<String>,
}

/// Local and `origin` branches.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitBranchesView {
    /// Checked-out branch, or none when HEAD is detached.
    pub current: Option<String>,
    /// Local branches.
    pub local: Vec<LocalBranchView>,
    /// `origin` remote-tracking branches, such as `origin/main`.
    pub remote: Vec<String>,
}

/// A GitHub pull request.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct PullRequestView {
    /// Pull request number, if sent.
    pub number: Option<i64>,
    /// Web address, or empty when missing.
    #[serde(default)]
    pub url: String,
    /// GitHub state such as `OPEN`, or empty when missing.
    #[serde(default)]
    pub state: String,
    /// Title, if sent.
    pub title: Option<String>,
    /// Whether it is a draft.
    #[serde(default)]
    pub draft: bool,
    /// Head branch, or empty when missing.
    #[serde(default)]
    pub head: String,
}

/// The current branch's pull request.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitPrView {
    /// The pull request, if any.
    pub pr: Option<PullRequestView>,
}

/// One commit's message and patch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitShowView {
    /// Commit summary.
    pub commit: GitCommitView,
    /// Message after the subject line.
    pub body: String,
    /// Plain patch text.
    pub patch: String,
    /// Whether the patch reached an output limit.
    #[serde(default)]
    pub truncated: bool,
}

/// Result of a checkout.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq)]
pub struct CheckoutView {
    /// Git reported an error after the checkout had already applied.
    pub warning: Option<String>,
    /// The durable ref that preserves the detached commit, if one was needed.
    pub saved_ref: Option<String>,
}

/// How a cherry-pick, revert, or sequence step ended.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(try_from = "Value")]
pub enum PickOutcomeView {
    /// Every commit was applied.
    Done {
        /// Full object name of HEAD, or empty when missing.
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
    /// A kind this build does not know; the raw kind is kept.
    Unknown {
        /// Raw kind from the daemon, empty when absent.
        kind: String,
    },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum KnownPick {
    Done {
        #[serde(default)]
        head: String,
    },
    Conflict {
        files: Vec<String>,
        current: Option<String>,
    },
    Aborted,
}

impl TryFrom<Value> for PickOutcomeView {
    type Error = serde_json::Error;

    fn try_from(value: Value) -> Result<Self, Self::Error> {
        let kind = kind_of(&value)?;
        if !matches!(kind.as_str(), "done" | "conflict" | "aborted") {
            return Ok(Self::Unknown { kind });
        }
        Ok(match serde_json::from_value(value)? {
            KnownPick::Done { head } => Self::Done { head },
            KnownPick::Conflict { files, current } => Self::Conflict { files, current },
            KnownPick::Aborted => Self::Aborted,
        })
    }
}

/// Reply to a request that starts a background job.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
pub struct JobStartedView {
    /// Job number.
    pub job: i64,
}

/// The commit a job created.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct JobCommitView {
    /// Full object name, or empty when missing.
    #[serde(default)]
    pub hash: String,
    /// Abbreviated object name, or empty when missing.
    #[serde(default)]
    pub short: String,
    /// First line of the message, if sent.
    pub subject: Option<String>,
}

/// How a job ended.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
#[serde(try_from = "Value")]
pub enum JobOutcomeView {
    /// The commit was created.
    Commit {
        /// New commit.
        commit: JobCommitView,
        /// Git reported an error after the commit had already been recorded.
        warning: Option<String>,
    },
    /// The branch was pushed.
    Push {
        /// Remote pushed to, or empty when missing.
        remote: String,
        /// Remote branch updated, or empty when missing.
        branch: String,
        /// Previous remote object name; none when the branch was created.
        old_id: Option<String>,
        /// New remote object name, or empty when missing.
        new_id: String,
        /// Whether the remote branch was created.
        created: bool,
    },
    /// The pull request was opened.
    PrCreate {
        /// New pull request.
        pr: PullRequestView,
    },
    /// The job failed.
    Failed {
        /// Stable error code, such as `git_failed`.
        code: String,
        /// Git's or gh's reason.
        message: String,
    },
    /// A kind this build does not know; the raw kind is kept.
    Unknown {
        /// Raw kind from the daemon, empty when absent.
        kind: String,
    },
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum KnownJob {
    Commit {
        commit: JobCommitView,
        warning: Option<String>,
    },
    Push {
        #[serde(default)]
        remote: String,
        #[serde(default)]
        branch: String,
        old: Option<String>,
        #[serde(default)]
        new: String,
        #[serde(default)]
        created: bool,
    },
    PrCreate {
        pr: PullRequestView,
    },
    Failed {
        code: String,
        message: String,
    },
}

impl TryFrom<Value> for JobOutcomeView {
    type Error = serde_json::Error;

    fn try_from(value: Value) -> Result<Self, Self::Error> {
        let kind = kind_of(&value)?;
        if !matches!(kind.as_str(), "commit" | "push" | "pr_create" | "failed") {
            return Ok(Self::Unknown { kind });
        }
        Ok(match serde_json::from_value(value)? {
            KnownJob::Commit { commit, warning } => Self::Commit { commit, warning },
            KnownJob::Push {
                remote,
                branch,
                old,
                new,
                created,
            } => Self::Push {
                remote,
                branch,
                old_id: old,
                new_id: new,
                created,
            },
            KnownJob::PrCreate { pr } => Self::PrCreate { pr },
            KnownJob::Failed { code, message } => Self::Failed { code, message },
        })
    }
}

/// The `kind` of an outcome object, empty when it has none.
///
/// # Errors
/// Fails for a value that is not an object, which the Dart reader also
/// rejected; only an object of an unknown kind becomes `Unknown`.
fn kind_of(value: &Value) -> Result<String, serde_json::Error> {
    let object = value
        .as_object()
        .ok_or_else(|| serde::de::Error::custom("expected an outcome object"))?;
    Ok(object
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned())
}

/// A recent git job.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq)]
pub struct GitJobView {
    /// Worktree root the job ran in, or empty when missing.
    #[serde(default)]
    pub root: String,
    /// Whether it is still running.
    #[serde(default)]
    pub running: bool,
    /// What the job does: `commit`, `push`, `pr_create`, or a newer kind.
    pub kind: String,
    /// Result once finished.
    pub outcome: Option<JobOutcomeView>,
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{GitStatusView, JobOutcomeView, PickOutcomeView, PullRequestView};

    #[test]
    fn git_status_reads_a_minimal_response() {
        let status: GitStatusView =
            serde_json::from_value(json!({"ahead": 0, "behind": 0, "entries": []})).unwrap();
        assert_eq!(
            status,
            GitStatusView {
                root: String::new(),
                branch: None,
                ahead: 0,
                behind: 0,
                entries: vec![],
                truncated: false,
                operation: None,
                conflicts: vec![],
            }
        );
    }

    #[test]
    fn outcomes_must_be_objects_but_may_have_unknown_kinds() {
        for value in [json!(3), json!("done"), json!([]), json!(null)] {
            assert!(PickOutcomeView::try_from(value.clone()).is_err(), "{value}");
            assert!(JobOutcomeView::try_from(value.clone()).is_err(), "{value}");
        }
        assert_eq!(
            PickOutcomeView::try_from(json!({})).unwrap(),
            PickOutcomeView::Unknown {
                kind: String::new()
            }
        );
        assert_eq!(
            JobOutcomeView::try_from(json!({"kind": "later"})).unwrap(),
            JobOutcomeView::Unknown {
                kind: "later".into()
            }
        );
    }

    #[test]
    fn pull_request_number_is_optional() {
        let pr: PullRequestView = serde_json::from_value(json!({})).unwrap();
        assert_eq!(pr.number, None);
        let pr: PullRequestView = serde_json::from_value(json!({"number": 7})).unwrap();
        assert_eq!(pr.number, Some(7));
    }
}
