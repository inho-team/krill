//! Bounded system Git commands and stable worktree output.

use std::ffi::OsStr;
use std::fmt;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use krill_protocol::errors::{GIT_FAILED, NOT_A_REPOSITORY, OPERATION_IN_PROGRESS};

mod capture;
pub mod commit;
mod file;
mod forge;
mod history;
mod pick;
mod porcelain;
mod push;
mod status;
mod write;

pub use file::{HunkTarget, apply_hunk, blame, log_file, patch_paths, show};
pub use forge::{NewPr, find_gh, github_repo, pr_create, pr_view};
pub use history::{branches, log, show_commit};
pub use pick::{PickKind, pick, sequence};
pub use porcelain::GitWorktree;
pub use push::push;
pub use status::{diff, status};
pub use write::{checkout, commit, ensure_committable, stage, unstage};

use krill_protocol::git::GitOperation;

const TIMEOUT: Duration = Duration::from_secs(30);

/// A system Git command or its output failed.
#[derive(Debug)]
pub struct GitError {
    message: String,
    code: &'static str,
}

impl GitError {
    /// Stable error code for CLI and RPC mapping.
    pub fn code(&self) -> &'static str {
        self.code
    }

    pub(crate) fn coded(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            message: message.into(),
            code,
        }
    }

    pub(crate) fn message(message: impl Into<String>) -> Self {
        Self::coded(GIT_FAILED, message)
    }

    fn not_a_repository() -> Self {
        Self {
            message: "not a Git working tree".into(),
            code: NOT_A_REPOSITORY,
        }
    }

    fn from_output(output: &Output) -> Self {
        let stderr = String::from_utf8_lossy(&output.stderr);
        // Progress lines precede the reason, so prefer Git's own fatal or error line.
        let lines: Vec<&str> = stderr
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .collect();
        let reason = lines
            .iter()
            .find(|line| line.starts_with("fatal:") || line.starts_with("error:"))
            .or_else(|| lines.last());
        match reason {
            Some(line) => Self::message(*line),
            None => Self::message(format!("git exited with {}", output.status)),
        }
    }
}

impl fmt::Display for GitError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for GitError {}

impl From<io::Error> for GitError {
    fn from(error: io::Error) -> Self {
        Self::message(error.to_string())
    }
}

/// Returns the root of the working tree that contains `path`.
///
/// # Errors
///
/// Returns a Git error when the directory is outside a working tree.
pub fn toplevel(path: &Path) -> Result<PathBuf, GitError> {
    decode_root(checked(path, ["rev-parse", "--show-toplevel"])?)
}

/// Returns the main working tree of the repository that contains `path`, following linked worktrees.
///
/// # Errors
///
/// Returns a Git error when the directory is outside a repository.
pub fn main_worktree(path: &Path) -> Result<PathBuf, GitError> {
    let common = decode_root(checked(
        path,
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?)?;
    // A normal repository keeps its objects in `<root>/.git`; a bare one is the root itself.
    Ok(if common.file_name().is_some_and(|name| name == ".git") {
        common.parent().map_or(common.clone(), Path::to_path_buf)
    } else {
        common
    })
}

/// Returns the directory shared by every worktree of the repository that contains `path`.
///
/// # Errors
///
/// Returns a Git error when the directory is outside a repository.
pub fn common_dir(path: &Path) -> Result<PathBuf, GitError> {
    decode_root(checked(
        path,
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?)
}

/// Reports the multi-step operation stopped in the worktree at `root`.
///
/// # Errors
///
/// Returns a Git error if the Git directory cannot be found.
pub fn operation(root: &Path) -> Result<Option<GitOperation>, GitError> {
    let dir = decode_root(checked(root, ["rev-parse", "--absolute-git-dir"])?)?;
    Ok([
        ("CHERRY_PICK_HEAD", GitOperation::CherryPick),
        ("REVERT_HEAD", GitOperation::Revert),
        ("MERGE_HEAD", GitOperation::Merge),
        ("rebase-merge", GitOperation::Rebase),
        ("rebase-apply", GitOperation::Rebase),
    ]
    .into_iter()
    .find_map(|(marker, operation)| dir.join(marker).exists().then_some(operation)))
}

/// Resolves a revision to a full commit name without letting it act as an option.
pub(crate) fn verify_commit(root: &Path, rev: &str) -> Result<String, GitError> {
    let commit = format!("{rev}^{{commit}}");
    optional_text(
        root,
        [
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &commit,
        ],
    )?
    .ok_or_else(|| GitError::message(format!("unknown revision: {rev}")))
}

fn decode_root(mut bytes: Vec<u8>) -> Result<PathBuf, GitError> {
    if bytes.last() == Some(&b'\n') {
        let _newline = bytes.pop();
    }
    Ok(crate::platform::git::path(bytes)?)
}

/// Reads the default branch from `origin/HEAD`, `init.defaultBranch`, or an existing `main`/`master`.
///
/// # Errors
///
/// Returns a Git error if no default is configured or found, or if Git cannot inspect the repository.
pub fn default_branch(repo: &Path) -> Result<String, GitError> {
    if let Some(origin) = optional_text(
        repo,
        ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"],
    )? && let Some(branch) = origin.strip_prefix("refs/remotes/origin/")
        && remote_branch_exists(repo, branch)?
    {
        return Ok(branch.to_owned());
    }
    if let Some(configured) = optional_text(repo, ["config", "--get", "init.defaultBranch"])?
        && !configured.is_empty()
    {
        return Ok(configured);
    }
    for branch in ["main", "master"] {
        if local_branch_exists(repo, branch)? || remote_branch_exists(repo, branch)? {
            return Ok(branch.to_owned());
        }
    }
    Err(GitError::message("no default branch found"))
}

/// Returns the current branch, or `None` when HEAD is detached.
///
/// # Errors
///
/// Returns a Git error if Git cannot inspect HEAD.
pub fn current_branch(repo: &Path) -> Result<Option<String>, GitError> {
    optional_text(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"])
}

/// Checks the local `origin` remote-tracking ref for a branch.
///
/// # Errors
///
/// Returns a Git error if Git cannot inspect the repository.
pub fn remote_branch_exists(repo: &Path, branch: &str) -> Result<bool, GitError> {
    branch_ref_exists(repo, &format!("refs/remotes/origin/{branch}"))
}

/// Checks the local ref for a branch.
///
/// # Errors
///
/// Returns a Git error if Git cannot inspect the repository.
pub fn local_branch_exists(repo: &Path, branch: &str) -> Result<bool, GitError> {
    branch_ref_exists(repo, &format!("refs/heads/{branch}"))
}

/// Lists all local branches for collision checks, including unchecked-out branches.
///
/// # Errors
///
/// Returns a Git error if the refs cannot be listed or decoded.
pub fn local_branches(repo: &Path) -> Result<Vec<String>, GitError> {
    let bytes = checked(
        repo,
        ["for-each-ref", "--format=%(refname:strip=2)", "refs/heads/"],
    )?;
    let branches =
        String::from_utf8(bytes).map_err(|error| GitError::message(error.to_string()))?;
    Ok(branches.lines().map(str::to_owned).collect())
}

fn branch_ref_exists(repo: &Path, reference: &str) -> Result<bool, GitError> {
    Ok(optional_text(repo, ["show-ref", "--verify", "--quiet", reference])?.is_some())
}

/// Checks whether a revision resolves to a commit.
///
/// # Errors
///
/// Returns a Git error if Git cannot inspect the repository.
pub fn ref_exists(repo: &Path, reference: &str) -> Result<bool, GitError> {
    let commit = format!("{reference}^{{commit}}");
    Ok(optional_text(
        repo,
        [
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &commit,
        ],
    )?
    .is_some())
}

/// Fetches the named branch from `origin`; returns a warning on failure.
pub fn fetch(repo: &Path, branch: &str) -> Option<GitError> {
    let source = format!("refs/heads/{branch}");
    checked(repo, ["check-ref-format", &source])
        .err()
        .or_else(|| {
            let refspec = format!("+{source}:refs/remotes/origin/{branch}");
            checked(repo, ["fetch", "--no-tags", "origin", &refspec]).err()
        })
}

/// Adds a worktree and creates a new local branch at `base`.
///
/// # Errors
///
/// Returns a Git error if the path, branch, or base cannot be used.
pub fn worktree_add(
    repo: &Path,
    path: &Path,
    new_branch: &str,
    base: &str,
) -> Result<(), GitError> {
    checked(
        repo,
        [
            OsStr::new("worktree"),
            OsStr::new("add"),
            OsStr::new("--no-track"),
            OsStr::new("-b"),
            OsStr::new(new_branch),
            OsStr::new("--"),
            git_path(path).as_os_str(),
            OsStr::new(base),
        ],
    )
    .map(|_| ())
}

/// Removes a worktree, using Git's dirty-worktree safety unless `force` is set.
///
/// # Errors
///
/// Returns a Git error when Git refuses removal.
pub fn worktree_remove(repo: &Path, path: &Path, force: bool) -> Result<(), GitError> {
    let mut args = vec![OsStr::new("worktree"), OsStr::new("remove")];
    if force {
        args.push(OsStr::new("--force"));
    }
    let path = git_path(path);
    args.extend([OsStr::new("--"), path.as_os_str()]);
    checked(repo, args).map(|_| ())
}

/// Deletes a local branch, including an unmerged branch.
///
/// # Errors
///
/// Returns a Git error when Git refuses deletion.
pub fn branch_delete(repo: &Path, name: &str) -> Result<(), GitError> {
    checked(repo, ["branch", "-D", "--", name]).map(|_| ())
}

/// Lists Git worktrees using the NUL-delimited porcelain format.
///
/// # Errors
///
/// Returns a Git error if Git fails or the records are malformed.
pub fn worktree_list(repo: &Path) -> Result<Vec<GitWorktree>, GitError> {
    porcelain::parse(&checked(repo, ["worktree", "list", "--porcelain", "-z"])?)
}

fn optional_text<const N: usize>(repo: &Path, args: [&str; N]) -> Result<Option<String>, GitError> {
    let output = run(repo, args)?;
    if output.status.code() == Some(1) && output.stderr.is_empty() {
        return Ok(None);
    }
    let bytes = checked_output(output)?;
    let text = String::from_utf8(bytes).map_err(|error| GitError::message(error.to_string()))?;
    Ok(Some(text.trim_end_matches(['\r', '\n']).to_owned()))
}

fn checked(
    repo: &Path,
    args: impl IntoIterator<Item = impl AsRef<OsStr>>,
) -> Result<Vec<u8>, GitError> {
    checked_output(run(repo, args)?)
}

fn checked_output(output: Output) -> Result<Vec<u8>, GitError> {
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(GitError::from_output(&output))
    }
}

fn run(repo: &Path, args: impl IntoIterator<Item = impl AsRef<OsStr>>) -> Result<Output, GitError> {
    Ok(capture::run(command(repo, args), TIMEOUT)?)
}

/// Runs a Git command that may take longer than [`TIMEOUT`], such as one with hooks.
fn checked_within(
    repo: &Path,
    args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    timeout: Duration,
) -> Result<Vec<u8>, GitError> {
    checked_output(run_within(repo, args, timeout)?)
}

fn run_within(
    repo: &Path,
    args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    timeout: Duration,
) -> Result<Output, GitError> {
    Ok(capture::run(command(repo, args), timeout)?)
}

/// Refuses writes while a cherry-pick, revert, merge, or rebase waits for the user.
fn ensure_idle(root: &Path) -> Result<(), GitError> {
    match operation(root)? {
        Some(operation) => Err(GitError::coded(
            OPERATION_IN_PROGRESS,
            format!("a {operation:?} is in progress"),
        )),
        None => Ok(()),
    }
}

fn has_head(root: &Path) -> Result<bool, GitError> {
    Ok(optional_text(root, ["rev-parse", "--verify", "--quiet", "HEAD"])?.is_some())
}

fn command(repo: &Path, args: impl IntoIterator<Item = impl AsRef<OsStr>>) -> Command {
    let mut command = Command::new("git");
    let _command = command
        .current_dir(git_path(repo))
        .args(args)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        // Never wait for an editor; messages come from arguments or Git's defaults.
        .env("GIT_EDITOR", "true")
        .env("GIT_SEQUENCE_EDITOR", "true")
        .env_remove("GIT_DIR")
        .env_remove("GIT_COMMON_DIR")
        .env_remove("GIT_WORK_TREE")
        .env_remove("GIT_INDEX_FILE")
        .stdin(Stdio::null());
    command
}

/// Drops the Windows verbatim prefix that `canonicalize` adds, which Git cannot parse.
#[cfg(windows)]
pub fn git_path(path: &Path) -> std::borrow::Cow<'_, Path> {
    match path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        Some(rest) if !rest.starts_with(r"UNC\") => std::borrow::Cow::Owned(rest.into()),
        _ => std::borrow::Cow::Borrowed(path),
    }
}

/// Returns the path unchanged; only Windows paths need adjusting for Git.
#[cfg(not(windows))]
pub fn git_path(path: &Path) -> std::borrow::Cow<'_, Path> {
    std::borrow::Cow::Borrowed(path)
}
