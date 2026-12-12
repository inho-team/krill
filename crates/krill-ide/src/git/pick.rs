//! Cherry-pick and revert, including resuming a stopped sequence.

use std::fs;
use std::path::Path;

use krill_protocol::git::{GitOperation, PickOutcome, SequenceAction};

use super::status::{status, worktree_root};
use super::{GitError, checked, decode_root, ensure_idle, operation, run, verify_commit};

/// Which sequencer command [`pick`] runs.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PickKind {
    /// Apply the commits.
    CherryPick,
    /// Undo the commits with new commits.
    Revert,
}

/// Applies or reverts `commits` in order on the current branch.
///
/// A conflict is a normal outcome, not an error; the operation then waits for [`sequence`].
///
/// # Errors
///
/// Returns `operation_in_progress` while an operation is stopped, or a Git error for an empty
/// list, an unknown commit, or a failure other than a conflict.
pub fn pick(path: &Path, kind: PickKind, commits: &[String]) -> Result<PickOutcome, GitError> {
    let root = worktree_root(path)?;
    ensure_idle(&root)?;
    if commits.is_empty() {
        return Err(GitError::message("no commits given"));
    }
    let hashes = commits
        .iter()
        .map(|commit| verify_commit(&root, commit))
        .collect::<Result<Vec<_>, _>>()?;
    let mut args = match kind {
        PickKind::CherryPick => vec!["cherry-pick"],
        PickKind::Revert => vec!["revert", "--no-edit"],
    };
    args.extend(hashes.iter().map(String::as_str));
    let output = run(&root, args)?;
    if output.status.success() {
        return done(&root);
    }
    match stopped(&root)? {
        Some(_) => conflict(&root),
        None => Err(GitError::from_output(&output)),
    }
}

/// Continues, skips, or aborts the stopped cherry-pick or revert.
///
/// # Errors
///
/// Returns a Git error when no cherry-pick or revert is stopped (a merge or rebase included),
/// when `continue` finds unresolved conflicts, or when Git fails otherwise.
pub fn sequence(path: &Path, action: SequenceAction) -> Result<PickOutcome, GitError> {
    let root = worktree_root(path)?;
    let Some(command) = stopped(&root)? else {
        return Err(GitError::message("no cherry-pick or revert in progress"));
    };
    let before = current(&root, command)?;
    let flag = match action {
        SequenceAction::Continue => "--continue",
        SequenceAction::Skip => "--skip",
        SequenceAction::Abort => "--abort",
    };
    let output = run(&root, [command, flag])?;
    if output.status.success() {
        return match (action, stopped(&root)?) {
            (SequenceAction::Abort, _) => Ok(PickOutcome::Aborted),
            (_, Some(_)) => conflict(&root),
            (_, None) => done(&root),
        };
    }
    // Git also exits non-zero when it moves on and stops at the next conflicting commit.
    match stopped(&root)? {
        Some(next) if action != SequenceAction::Abort && current(&root, next)? != before => {
            conflict(&root)
        }
        _ => Err(GitError::from_output(&output)),
    }
}

/// Names the sequencer command waiting in the worktree, ignoring merges and rebases.
fn stopped(root: &Path) -> Result<Option<&'static str>, GitError> {
    Ok(match operation(root)? {
        Some(GitOperation::CherryPick) => Some("cherry-pick"),
        Some(GitOperation::Revert) => Some("revert"),
        _ => None,
    })
}

fn current(root: &Path, command: &str) -> Result<Option<String>, GitError> {
    let marker = if command == "revert" {
        "REVERT_HEAD"
    } else {
        "CHERRY_PICK_HEAD"
    };
    let dir = decode_root(checked(root, ["rev-parse", "--absolute-git-dir"])?)?;
    Ok(fs::read_to_string(dir.join(marker))
        .ok()
        .map(|text| text.trim().to_owned()))
}

fn conflict(root: &Path) -> Result<PickOutcome, GitError> {
    let files = status(root)?.conflicts;
    let current = match stopped(root)? {
        Some(command) => current(root, command)?,
        None => None,
    };
    Ok(PickOutcome::Conflict { files, current })
}

fn done(root: &Path) -> Result<PickOutcome, GitError> {
    ensure_idle(root)?;
    Ok(PickOutcome::Done {
        head: verify_commit(root, "HEAD")?,
    })
}
