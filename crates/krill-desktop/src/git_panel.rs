//! Git panel model: grouping changes, reading diffs, and wording results.
//!
//! The panel entity in [`crate::panel`] asks the daemon; this module only
//! decides what the answers mean, so it can be tested without a daemon.

use krill_client::ClientError;
use krill_protocol::errors;
use krill_protocol::git::{GitEntry, GitOperation, GitStatus, JobKind, JobOutcome};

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
        ClientError::Timeout => "응답이 늦어요. 잠시 뒤 다시 해 주세요".to_owned(),
        ClientError::Unavailable => "연결이 끊겼어요".to_owned(),
        other => other.to_string(),
    }
}

/// Words for a stable Git error code; other messages are shown as Git wrote them.
#[must_use]
pub fn code_text(code: &str) -> String {
    match code {
        errors::GIT_BUSY => "다른 git 작업이 끝난 뒤 다시 해 주세요",
        errors::NOTHING_TO_COMMIT => {
            "스테이지된 변경 사항이 없어요. 커밋할 변경 사항을 스테이지해 주세요"
        }
        errors::BRANCH_NOT_PUSHED => "풀 리퀘스트를 열기 전에 현재 브랜치를 푸시해 주세요",
        errors::OPERATION_IN_PROGRESS => "진행 중인 git 작업을 완료하거나 중단한 뒤 다시 해 주세요",
        errors::GH_UNAVAILABLE => "연결된 기기에 GitHub CLI(gh)를 설치한 뒤 다시 해 주세요",
        errors::GH_AUTH => {
            "연결된 기기에서 gh auth login을 실행해 GitHub에 로그인한 뒤 다시 해 주세요"
        }
        errors::UNSUPPORTED_FORGE => "이 저장소의 호스팅 서비스에서 풀 리퀘스트를 열어 주세요",
        errors::NOT_A_REPOSITORY => "Git 저장소가 아니에요",
        errors::NOT_FOUND => "찾을 수 없어요",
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
            let done = format!("커밋했어요 · {} {}", commit.short, commit.subject);
            JobResult::Done(match warning {
                Some(warning) => format!("{done} (경고: {warning})"),
                None => done,
            })
        }
        JobOutcome::Push(push) => JobResult::Done(format!(
            "푸시했어요 · {}/{}{}",
            push.remote,
            push.branch,
            if push.created { " (새 브랜치)" } else { "" }
        )),
        JobOutcome::PrCreate { pr } => {
            JobResult::Done(format!("PR #{}을 만들었어요 · {}", pr.number, pr.title))
        }
        JobOutcome::Failed { code, message } => {
            if kind == JobKind::Push
                && code == errors::GIT_FAILED
                && message.starts_with("rejected:")
            {
                JobResult::Failed(
                    "원격이 앞서 있어요. 터미널에서 pull 후 다시 올려 주세요.".to_owned(),
                )
            } else if code == errors::GIT_FAILED {
                JobResult::Failed(message.clone())
            } else {
                JobResult::Failed(code_text(code))
            }
        }
    }
}

/// Korean name of a pull request state.
#[must_use]
pub fn pr_state(state: &str, draft: bool) -> &'static str {
    match state {
        "OPEN" if draft => "초안",
        "OPEN" => "열림",
        "MERGED" => "병합됨",
        "CLOSED" => "닫힘",
        _ => "알 수 없음",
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
}
