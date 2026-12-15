//! Git panel model: grouping changes, reading diffs, and wording results.
//!
//! The panel entity in [`crate::panel`] asks the daemon; this module only
//! decides what the answers mean, so it can be tested without a daemon.

use krill_client::ClientError;
use krill_protocol::errors;
use krill_protocol::git::{
    CheckoutResult, GitBranches, GitEntry, GitOperation, GitStatus, JobKind, JobOutcome,
};

use crate::text;
use crate::theme;

/// One row of the changes list.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Change {
    /// Path relative to the worktree root.
    pub path: String,
    /// Prior path of a rename or copy.
    pub from: Option<String>,
    /// Porcelain letter shown beside the path.
    pub letter: char,
    /// Whether the row lists the index side.
    pub staged: bool,
}

/// The status entries split the way the panel lists them.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Changes {
    /// Paths with unresolved conflicts.
    pub conflicts: Vec<String>,
    /// Changes recorded in the index.
    pub staged: Vec<Change>,
    /// Working-tree changes and untracked files.
    pub unstaged: Vec<Change>,
}

impl Changes {
    /// Splits `status` into conflicts, staged changes, and unstaged changes.
    ///
    /// A path changed both in the index and the working tree appears in both lists.
    #[must_use]
    pub fn of(status: &GitStatus) -> Self {
        let mut changes = Self {
            conflicts: status.conflicts.clone(),
            ..Self::default()
        };
        for entry in &status.entries {
            let listed = changes.conflicts.contains(&entry.path);
            if !listed && is_conflict(entry) {
                changes.conflicts.push(entry.path.clone());
            }
            if listed || is_conflict(entry) {
                continue;
            }
            if entry.index == '?' {
                changes.unstaged.push(change(entry, '?', false));
                continue;
            }
            if changed(entry.index) {
                changes.staged.push(change(entry, entry.index, true));
            }
            if changed(entry.worktree) {
                changes.unstaged.push(change(entry, entry.worktree, false));
            }
        }
        changes
    }

    /// Paths of `changes`, for staging or unstaging them all.
    #[must_use]
    pub fn paths(changes: &[Change]) -> Vec<String> {
        changes.iter().map(|change| change.path.clone()).collect()
    }
}

fn change(entry: &GitEntry, letter: char, staged: bool) -> Change {
    Change {
        path: entry.path.clone(),
        from: entry.orig_path.clone(),
        letter,
        staged,
    }
}

/// Whether a porcelain side letter records a change; v1 writes a space and v2 a dot for none.
const fn changed(letter: char) -> bool {
    !matches!(letter, ' ' | '.')
}

/// Whether porcelain marks `entry` as unmerged.
fn is_conflict(entry: &GitEntry) -> bool {
    matches!(
        (entry.index, entry.worktree),
        ('U', _) | (_, 'U') | ('A', 'A') | ('D', 'D')
    )
}

/// Color of a porcelain letter.
#[must_use]
pub const fn letter_color(letter: char) -> u32 {
    match letter {
        'A' | '?' => theme::GREEN,
        'D' => theme::RED_TEXT,
        'R' | 'C' => theme::BLUE,
        _ => theme::AMBER,
    }
}

/// What kind of line a patch line is, which picks its color.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DiffLine {
    /// File and index headers.
    Meta,
    /// A hunk header.
    Hunk,
    /// An added line.
    Added,
    /// A removed line.
    Removed,
    /// An unchanged line or anything else.
    Context,
}

impl DiffLine {
    /// Classifies one line of plain Git patch text.
    #[must_use]
    pub fn of(line: &str) -> Self {
        if line.starts_with("+++") || line.starts_with("---") {
            Self::Meta
        } else if line.starts_with("@@") {
            Self::Hunk
        } else if line.starts_with('+') {
            Self::Added
        } else if line.starts_with('-') {
            Self::Removed
        } else if line.starts_with("diff ")
            || line.starts_with("index ")
            || line.starts_with("new file")
            || line.starts_with("deleted file")
            || line.starts_with("similarity")
            || line.starts_with("rename ")
        {
            Self::Meta
        } else {
            Self::Context
        }
    }

    /// Text color of the line.
    #[must_use]
    pub const fn color(self) -> u32 {
        match self {
            Self::Meta => theme::MUTED,
            Self::Hunk => theme::PURPLE,
            Self::Added => theme::GREEN,
            Self::Removed => theme::RED_TEXT,
            Self::Context => theme::TEXT3,
        }
    }
}

/// Name of a stopped operation.
#[must_use]
pub const fn operation_name(operation: GitOperation) -> &'static str {
    match operation {
        GitOperation::CherryPick => "Cherry-pick",
        GitOperation::Revert => "Revert",
        GitOperation::Merge => "Merge",
        GitOperation::Rebase => "Rebase",
    }
}

/// Whether krill can continue, skip, or abort `operation`.
///
/// Merges and rebases started outside krill are finished in the terminal.
#[must_use]
pub const fn can_sequence(operation: GitOperation) -> bool {
    matches!(operation, GitOperation::CherryPick | GitOperation::Revert)
}

/// Words for a failed Git request.
#[must_use]
pub fn error_text(error: &ClientError) -> String {
    match error {
        ClientError::Rpc(error) => code_text(&error.message),
        ClientError::Timeout => text::panel::TIMEOUT.get().to_owned(),
        ClientError::Unavailable => text::panel::DISCONNECTED.get().to_owned(),
        other => other.to_string(),
    }
}

/// Words for a stable Git error code; other messages are shown as Git wrote them.
#[must_use]
pub fn code_text(code: &str) -> String {
    match code {
        errors::GIT_BUSY => text::panel::ERR_GIT_BUSY.get(),
        errors::NOTHING_TO_COMMIT => text::panel::ERR_NOTHING_TO_COMMIT.get(),
        errors::BRANCH_NOT_PUSHED => text::panel::ERR_BRANCH_NOT_PUSHED.get(),
        errors::OPERATION_IN_PROGRESS => text::panel::ERR_OPERATION_IN_PROGRESS.get(),
        errors::GH_UNAVAILABLE => text::panel::ERR_GH_UNAVAILABLE.get(),
        errors::GH_AUTH => text::panel::ERR_GH_AUTH.get(),
        errors::UNSUPPORTED_FORGE => text::panel::ERR_UNSUPPORTED_FORGE.get(),
        errors::NOT_A_REPOSITORY => text::panel::ERR_NOT_A_REPOSITORY.get(),
        errors::NOT_FOUND => text::panel::ERR_NOT_FOUND.get(),
        other => return other.to_owned(),
    }
    .to_owned()
}

/// What a finished job means to the user.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum JobResult {
    /// The job did what it was asked; the text says what.
    Done(String),
    /// The job failed; the text says why.
    Failed(String),
}

/// Words for a finished job of `kind`.
#[must_use]
pub fn job_result(kind: JobKind, outcome: &JobOutcome) -> JobResult {
    match outcome {
        JobOutcome::Commit { commit, warning } => {
            let done = text::panel::committed(&commit.short, &commit.subject);
            JobResult::Done(match warning {
                Some(warning) => text::panel::with_warning(&done, warning),
                None => done,
            })
        }
        JobOutcome::Push(push) => JobResult::Done(text::panel::pushed(
            &push.remote,
            &push.branch,
            push.created,
        )),
        JobOutcome::PrCreate { pr } => {
            JobResult::Done(text::panel::pr_created(pr.number, &pr.title))
        }
        JobOutcome::Failed { code, message } => {
            if kind == JobKind::Push
                && code == errors::GIT_FAILED
                && message.starts_with("rejected:")
            {
                JobResult::Failed(text::panel::PUSH_REJECTED.get().to_owned())
            } else if code == errors::GIT_FAILED {
                JobResult::Failed(message.clone())
            } else {
                JobResult::Failed(code_text(code))
            }
        }
    }
}

/// Words for a finished branch switch.
#[must_use]
pub fn checkout_text(done: &CheckoutResult) -> String {
    let mut parts = vec![text::panel::switched_branch(&done.branch)];
    if let Some(saved) = &done.saved_ref {
        parts.push(text::panel::detached_saved(saved));
    }
    if let Some(warning) = &done.warning {
        parts.push(text::panel::warning(warning));
    }
    parts.join(" · ")
}

/// A branch offered in the switch menu.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BranchChoice {
    /// Name shown in the menu.
    pub label: String,
    /// Local branch name to switch to; Git creates it from a remote one.
    pub name: String,
    /// Why the branch cannot be switched to, if it cannot.
    pub blocked: Option<String>,
}

/// Branches to switch to: local ones, then `origin` ones without a local namesake.
#[must_use]
pub fn branch_choices(branches: &GitBranches) -> Vec<BranchChoice> {
    let current = branches.current.as_deref();
    let local = branches.local.iter().map(|branch| BranchChoice {
        label: branch.name.clone(),
        name: branch.name.clone(),
        blocked: if Some(branch.name.as_str()) == current {
            Some(text::panel::CURRENT_BRANCH.get().to_owned())
        } else {
            branch
                .worktree
                .as_ref()
                .map(|worktree| text::panel::used_in_worktree(worktree))
        },
    });
    let remote = branches.remote.iter().filter_map(|remote| {
        let name = remote.strip_prefix("origin/")?;
        if name == "HEAD" || branches.local.iter().any(|branch| branch.name == name) {
            return None;
        }
        Some(BranchChoice {
            label: remote.clone(),
            name: name.to_owned(),
            blocked: None,
        })
    });
    local.chain(remote).collect()
}

/// Name of a pull request state in the current language.
#[must_use]
pub fn pr_state(state: &str, draft: bool) -> &'static str {
    match state {
        "OPEN" if draft => text::panel::PR_DRAFT.get(),
        "OPEN" => text::panel::PR_OPEN.get(),
        "MERGED" => text::panel::PR_MERGED.get(),
        "CLOSED" => text::panel::PR_CLOSED.get(),
        _ => text::panel::PR_UNKNOWN.get(),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::git::{GitCommit, PushOutcome};
    use krill_protocol::rpc::RpcError;

    use super::*;

    fn entry(path: &str, index: char, worktree: char) -> GitEntry {
        GitEntry {
            path: path.to_owned(),
            orig_path: None,
            index,
            worktree,
        }
    }

    fn status(entries: Vec<GitEntry>, conflicts: Vec<String>) -> GitStatus {
        GitStatus {
            root: "/r".to_owned(),
            branch: Some("main".to_owned()),
            ahead: 0,
            behind: 0,
            entries,
            truncated: false,
            operation: None,
            conflicts,
        }
    }

    #[test]
    fn entries_split_into_staged_unstaged_and_conflicts() {
        let changes = Changes::of(&status(
            vec![
                entry("both.rs", 'M', 'M'),
                entry("new.rs", 'A', '.'),
                entry("edit.rs", '.', 'M'),
                entry("loose.txt", '?', '?'),
                entry("fight.rs", 'U', 'U'),
                entry("listed.rs", 'M', ' '),
            ],
            vec!["listed.rs".to_owned()],
        ));
        let names = |list: &[Change]| -> Vec<(String, char)> {
            list.iter()
                .map(|change| (change.path.clone(), change.letter))
                .collect()
        };
        assert_eq!(
            names(&changes.staged),
            vec![("both.rs".to_owned(), 'M'), ("new.rs".to_owned(), 'A')]
        );
        assert_eq!(
            names(&changes.unstaged),
            vec![
                ("both.rs".to_owned(), 'M'),
                ("edit.rs".to_owned(), 'M'),
                ("loose.txt".to_owned(), '?')
            ]
        );
        assert_eq!(changes.conflicts, vec!["listed.rs", "fight.rs"]);
    }

    #[test]
    fn patch_lines_are_classified() {
        assert_eq!(DiffLine::of("diff --git a/x b/x"), DiffLine::Meta);
        assert_eq!(DiffLine::of("--- a/x"), DiffLine::Meta);
        assert_eq!(DiffLine::of("+++ b/x"), DiffLine::Meta);
        assert_eq!(DiffLine::of("@@ -1 +1 @@"), DiffLine::Hunk);
        assert_eq!(DiffLine::of("+new"), DiffLine::Added);
        assert_eq!(DiffLine::of("-old"), DiffLine::Removed);
        assert_eq!(DiffLine::of(" same"), DiffLine::Context);
    }

    #[test]
    fn job_outcomes_read_like_mobile() {
        let commit = GitCommit {
            hash: "abc".to_owned(),
            short: "abc1234".to_owned(),
            subject: "fix".to_owned(),
            author: "me".to_owned(),
            time: 0,
            parents: Vec::new(),
        };
        assert_eq!(
            job_result(
                JobKind::Commit,
                &JobOutcome::Commit {
                    commit,
                    warning: None
                }
            ),
            JobResult::Done("커밋했어요 · abc1234 fix".to_owned())
        );
        let push = PushOutcome {
            remote: "origin".to_owned(),
            branch: "dev".to_owned(),
            old: None,
            new: "abc".to_owned(),
            created: true,
        };
        assert_eq!(
            job_result(JobKind::Push, &JobOutcome::Push(push)),
            JobResult::Done("푸시했어요 · origin/dev (새 브랜치)".to_owned())
        );
        let rejected = JobOutcome::Failed {
            code: errors::GIT_FAILED.to_owned(),
            message: "rejected: fetch first".to_owned(),
        };
        assert!(matches!(
            job_result(JobKind::Push, &rejected),
            JobResult::Failed(text) if text.contains("pull")
        ));
        let busy = JobOutcome::Failed {
            code: errors::NOTHING_TO_COMMIT.to_owned(),
            message: String::new(),
        };
        assert!(matches!(
            job_result(JobKind::Commit, &busy),
            JobResult::Failed(text) if text.starts_with("스테이지된")
        ));
    }

    #[test]
    fn rpc_codes_become_words() {
        let error = ClientError::Rpc(RpcError {
            code: -32003,
            message: errors::GIT_BUSY.to_owned(),
            data: None,
        });
        assert_eq!(error_text(&error), "다른 git 작업이 끝난 뒤 다시 해 주세요");
        let raw = ClientError::Rpc(RpcError {
            code: -32003,
            message: "fatal: bad".to_owned(),
            data: None,
        });
        assert_eq!(error_text(&raw), "fatal: bad");
    }
    #[test]
    fn branch_choices_skip_shadowed_remotes_and_block_busy_ones() {
        use krill_protocol::git::LocalBranch;
        let local = |name: &str, worktree: Option<&str>| LocalBranch {
            name: name.to_owned(),
            upstream: None,
            ahead: 0,
            behind: 0,
            worktree: worktree.map(str::to_owned),
        };
        let branches = GitBranches {
            current: Some("main".to_owned()),
            local: vec![local("main", None), local("feat", Some("/w/feat"))],
            remote: vec![
                "origin/HEAD".to_owned(),
                "origin/main".to_owned(),
                "origin/fix".to_owned(),
            ],
        };
        let choices = branch_choices(&branches);
        let names: Vec<&str> = choices.iter().map(|choice| choice.label.as_str()).collect();
        assert_eq!(names, vec!["main", "feat", "origin/fix"]);
        assert!(choices[0].blocked.is_some());
        assert!(
            choices[1]
                .blocked
                .as_deref()
                .is_some_and(|why| why.contains("/w/feat"))
        );
        assert_eq!(choices[2].name, "fix");
        assert!(choices[2].blocked.is_none());
    }
}
