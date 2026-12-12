//! Index, commit, and branch changes.

use std::ffi::OsStr;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use krill_protocol::errors::NOTHING_TO_COMMIT;
use krill_protocol::git::{CheckoutResult, GitCommit};

use super::history::log;
use super::status::{relative_file, worktree_root};
use super::{
    GitError, capture, checked, checked_output, command, ensure_idle, has_head, optional_text,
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
    commit_observed(path, message, timeout).map(|(commit, _warning)| commit)
}

/// Commits staged changes and returns any diagnostic from a verified applied command.
///
/// # Errors
///
/// Returns a Git error if the commit does not apply or its effect cannot be attributed.
pub fn commit_observed(
    path: &Path,
    message: &str,
    timeout: Duration,
) -> Result<(GitCommit, Option<String>), GitError> {
    let root = worktree_root(path)?;
    ensure_committable(&root)?;
    if message.trim().is_empty() {
        return Err(GitError::message("commit message is empty"));
    }
    let before = Head::read(&root)?;
    let action = commit_action();
    let mut process = command(&root, ["commit", "-q", "-m", message]);
    let _env = process.env("GIT_REFLOG_ACTION", &action);
    let result = capture::run(process, timeout)
        .map_err(GitError::from)
        .and_then(checked_output);
    let after = Head::read(&root).map_err(|error| unverified(result.as_ref().err(), &error))?;
    let warning = match result {
        Ok(_) => None,
        Err(error)
            if before != after
                && before.reference == after.reference
                && commit_recorded(&root, &after, &action)? =>
        {
            Some(error.to_string())
        }
        Err(error) => return Err(observed_error(&error, &before, &after)),
    };
    let hash = after
        .hash
        .as_deref()
        .filter(|_| before != after)
        .ok_or_else(|| GitError::message("commit was not recorded"))?;
    let commit = log(&root, Some(hash), 1, 0)?
        .into_iter()
        .next()
        .ok_or_else(|| GitError::message("commit was not recorded"))?;
    Ok((commit, warning))
}

fn commit_action() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let time = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let next = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("krill commit {}-{time}-{next}", std::process::id())
}

fn commit_recorded(root: &Path, head: &Head, action: &str) -> Result<bool, GitError> {
    let output = checked(root, ["reflog", "show", "-1", "--format=%H%x00%gs", "HEAD"])?;
    let output = String::from_utf8_lossy(&output);
    Ok(output.split_once('\0').is_some_and(|(hash, subject)| {
        head.hash.as_deref() == Some(hash)
            && subject
                .strip_prefix(action)
                .is_some_and(|rest| rest.starts_with(':'))
    }))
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
    let validated = checked(&root, ["check-ref-format", "--branch", branch])?;
    let validated =
        std::str::from_utf8(&validated).map_err(|error| GitError::message(error.to_string()))?;
    let branch = validated.trim_end_matches(['\r', '\n']);
    let start = start.map(|rev| verify_commit(&root, rev)).transpose()?;
    let mut args = vec![OsStr::new("switch"), OsStr::new("-q")];
    if create {
        args.extend([OsStr::new("-c"), OsStr::new(branch)]);
        args.extend(start.as_deref().map(OsStr::new));
    } else {
        args.push(OsStr::new(branch));
    }
    let before = Head::read(&root)?;
    let saved_ref = preserve_detached(&root, &before)?;
    if Head::read(&root)? != before {
        return Err(GitError::message("HEAD changed before checkout"));
    }
    let result = checked(&root, args);
    let after = Head::read(&root).map_err(|error| unverified(result.as_ref().err(), &error))?;
    let reference = format!("refs/heads/{branch}");
    let target_matches = after.reference.as_deref() == Some(&reference)
        && (!create || start.as_ref().or(before.hash.as_ref()) == after.hash.as_ref());
    let warning = match result {
        Ok(_) if target_matches => None,
        Err(error) if target_matches && before != after => Some(error.to_string()),
        Err(error) => return Err(observed_error(&error, &before, &after)),
        Ok(_) => {
            return Err(GitError::message(
                "HEAD does not match the requested checkout",
            ));
        }
    };
    let head = after
        .hash
        .ok_or_else(|| GitError::message("HEAD has no commit after checkout"))?;
    Ok(CheckoutResult {
        branch: branch.to_owned(),
        head,
        saved_ref,
        warning,
    })
}

#[derive(PartialEq)]
struct Head {
    reference: Option<String>,
    hash: Option<String>,
}

impl Head {
    fn read(root: &Path) -> Result<Self, GitError> {
        Ok(Self {
            reference: optional_text(root, ["symbolic-ref", "--quiet", "HEAD"])?,
            hash: optional_text(root, ["rev-parse", "--verify", "--quiet", "HEAD"])?,
        })
    }
}

fn preserve_detached(root: &Path, head: &Head) -> Result<Option<String>, GitError> {
    let Some(hash) = head.hash.as_deref().filter(|_| head.reference.is_none()) else {
        return Ok(None);
    };
    if !checked(
        root,
        [
            "for-each-ref",
            "--count=1",
            "--contains",
            hash,
            "--format=%(refname)",
        ],
    )?
    .is_empty()
    {
        return Ok(None);
    }
    let reference = format!("refs/krill/detached/{hash}");
    let _updated = checked(
        root,
        [
            "update-ref",
            "--no-deref",
            &reference,
            hash,
            &"0".repeat(hash.len()),
        ],
    )?;
    Ok(Some(reference))
}

fn unverified(command: Option<&GitError>, observation: &GitError) -> GitError {
    GitError::message(match command {
        Some(command) => format!("{command}; cannot verify HEAD: {observation}"),
        None => format!("cannot verify HEAD: {observation}"),
    })
}

fn observed_error(error: &GitError, before: &Head, after: &Head) -> GitError {
    if before == after {
        GitError::message(format!("{error}; HEAD unchanged"))
    } else {
        let reference = after.reference.as_deref().unwrap_or("detached HEAD");
        let hash = after.hash.as_deref().unwrap_or("unborn");
        GitError::message(format!(
            "{error}; operation unconfirmed, current HEAD is {reference} ({hash})"
        ))
    }
}
