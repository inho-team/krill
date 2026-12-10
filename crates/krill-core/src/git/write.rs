//! Index, commit, and branch changes.

use std::ffi::OsStr;
use std::path::Path;
use std::time::Duration;

use krill_protocol::errors::NOTHING_TO_COMMIT;
use krill_protocol::git::{CheckoutResult, GitCommit};

use super::history::log;
use super::status::{relative_file, worktree_root};
use super::{
    GitError, checked, checked_within, current_branch, ensure_idle, has_head, optional_text,
    verify_commit,
};

/// Adds the files, including deletions, to the index.
///
/// # Errors
///
/// Returns a Git error if the list is empty, a path leaves the worktree, or Git refuses.
pub fn stage(path: &Path, files: &[String]) -> Result<(), GitError> {
    let root = worktree_root(path)?;
    check_files(files)?;
    let mut args = vec!["--literal-pathspecs", "add", "-A", "--"];
    args.extend(files.iter().map(String::as_str));
    checked(&root, args).map(|_| ())
}

/// Removes the files from the index and keeps the working copies.
///
/// # Errors
///
/// Returns a Git error if the list is empty, a path leaves the worktree, or Git refuses.
pub fn unstage(path: &Path, files: &[String]) -> Result<(), GitError> {
    let root = worktree_root(path)?;
    check_files(files)?;
    // Before the first commit there is no HEAD to restore the index from.
    let mut args = if has_head(&root)? {
        vec!["--literal-pathspecs", "restore", "--staged", "--"]
    } else {
        vec!["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--"]
    };
    args.extend(files.iter().map(String::as_str));
    checked(&root, args).map(|_| ())
}

fn check_files(files: &[String]) -> Result<(), GitError> {
    if files.is_empty() {
        return Err(GitError::message("no files given"));
    }
    match files.iter().find(|file| !relative_file(Path::new(file))) {
        Some(file) => Err(GitError::message(format!(
            "file must be relative to the worktree: {file}"
        ))),
        None => Ok(()),
    }
}

/// Commits the staged changes, running the repository's hooks within `timeout`.
///
/// # Errors
///
/// Returns `operation_in_progress` while an operation is stopped, `nothing_to_commit` when the
/// index matches HEAD, or a Git error for a blank message or a failing hook.
pub fn commit(path: &Path, message: &str, timeout: Duration) -> Result<GitCommit, GitError> {
    let root = worktree_root(path)?;
    ensure_committable(&root)?;
    if message.trim().is_empty() {
        return Err(GitError::message("commit message is empty"));
    }
    let _output = checked_within(&root, ["commit", "-q", "-m", message], timeout)?;
    log(&root, None, 1, 0)?
        .into_iter()
        .next()
        .ok_or_else(|| GitError::message("commit was not recorded"))
}

/// Checks that a commit could be made now, without making it.
///
/// # Errors
///
/// Returns `operation_in_progress` or `nothing_to_commit` as [`commit`] would.
pub fn ensure_committable(path: &Path) -> Result<(), GitError> {
    let root = worktree_root(path)?;
    ensure_idle(&root)?;
    let staged = if has_head(&root)? {
        // `--quiet` exits 1 when the index differs from HEAD.
        optional_text(&root, ["diff", "--cached", "--quiet"])?.is_none()
    } else {
        !checked(&root, ["ls-files", "-z"])?.is_empty()
    };
    if staged {
        Ok(())
    } else {
        Err(GitError::coded(NOTHING_TO_COMMIT, "no changes are staged"))
    }
}

/// Switches to `branch`, creating it at `start` (default HEAD) when `create` is set.
///
/// An existing `origin/<branch>` without a local branch is checked out as a tracking branch.
///
/// # Errors
///
/// Returns `operation_in_progress` while an operation is stopped, or a Git error for an invalid
/// name, an unknown start point, or a switch Git refuses.
pub fn checkout(
    path: &Path,
    branch: &str,
    create: bool,
    start: Option<&str>,
) -> Result<CheckoutResult, GitError> {
    let root = worktree_root(path)?;
    ensure_idle(&root)?;
    if branch.starts_with('-') {
        return Err(GitError::message(format!("invalid branch name: {branch}")));
    }
    let _valid = checked(&root, ["check-ref-format", "--branch", branch])?;
    let start = start.map(|rev| verify_commit(&root, rev)).transpose()?;
    let mut args = vec![OsStr::new("switch"), OsStr::new("-q")];
    if create {
        args.extend([OsStr::new("-c"), OsStr::new(branch)]);
        args.extend(start.as_deref().map(OsStr::new));
    } else {
        args.push(OsStr::new(branch));
    }
    let _output = checked(&root, args)?;
    let head = verify_commit(&root, "HEAD")?;
    let branch = current_branch(&root)?.unwrap_or_else(|| branch.to_owned());
    Ok(CheckoutResult { branch, head })
}
