//! Bounded system Git commands and stable worktree output.

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::fmt;
use std::io;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use krill_protocol::errors::{GIT_FAILED, NOT_A_REPOSITORY, OPERATION_IN_PROGRESS};

use crate::git::change::{Change, ChangeKind};

mod capture;
pub mod change;
pub mod commit;
mod file;
mod forge;
mod history;
mod pick;
mod porcelain;
mod push;
mod status;
pub mod sync;
mod write;

pub use file::{HunkTarget, apply_hunk, blame, log_file, patch_paths, show};
pub use forge::{NewPr, find_gh, github_repo, pr_create, pr_view};
pub use history::{branches, log, show_commit};
pub use pick::{PickKind, pick, sequence};
pub use porcelain::GitWorktree;
pub use push::push;
pub use status::{diff, status, worktree_root};
pub use write::{checkout, commit, commit_observed, ensure_committable, stage, unstage};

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

/// Returns the commit currently checked out at the worktree root.
///
/// # Errors
///
/// Returns a Git error if the worktree has no current commit or Git fails.
pub fn head(root: &Path) -> Result<String, GitError> {
    verify_commit(root, "HEAD")
}

/// Returns committed, staged, unstaged, and untracked changes relative to a base.
///
/// Paths are relative to the worktree root and sorted by name. Renames appear as a deletion
/// and an addition.
///
/// # Errors
///
/// Returns a Git error if the base is missing, Git fails, or a path cannot be decoded.
pub fn changes_since(root: &Path, base: &str) -> Result<Vec<Change>, GitError> {
    let root = toplevel(root)?;
    let root = root.as_path();
    let base = verify_commit(root, base)?;
    let diff = path_output(checked(
        root,
        [
            "diff",
            "--name-status",
            "--no-renames",
            "--no-ext-diff",
            "--ignore-submodules=none",
            "-z",
            &base,
            "--",
        ],
    )?)?;
    let mut records = diff.split_terminator('\0');
    let mut changes = BTreeMap::new();
    while let Some(status) = records.next() {
        let kind = match status {
            "A" => ChangeKind::Added,
            "D" => ChangeKind::Deleted,
            "M" | "T" | "U" => ChangeKind::Modified,
            _ => {
                return Err(GitError::message(format!(
                    "unexpected Git change status: {status}"
                )));
            }
        };
        let path = records
            .next()
            .filter(|path| !path.is_empty())
            .ok_or_else(|| GitError::message("missing Git change path"))?;
        let _previous = changes.insert(path, kind);
    }
    let untracked = path_output(checked(
        root,
        ["ls-files", "--others", "--exclude-standard", "-z", "--"],
    )?)?;
    for path in untracked.split_terminator('\0') {
        let _previous = changes.insert(path, ChangeKind::Added);
    }
    Ok(changes
        .into_iter()
        .map(|(path, kind)| Change {
            path: path.to_owned(),
            kind,
        })
        .collect())
}

/// Lists changed worktree paths, including both sides of renames.
///
/// Paths are relative to the worktree root and sorted by name. Files ignored by Git are omitted.
///
/// # Errors
///
/// Returns a Git error if Git fails or a path cannot be decoded.
pub fn dirty_paths(root: &Path) -> Result<Vec<String>, GitError> {
    let output = path_output(checked(
        root,
        [
            "status",
            "--porcelain=v1",
            "-z",
            "--no-renames",
            "--untracked-files=all",
            "--ignore-submodules=none",
        ],
    )?)?;
    let mut paths = output
        .split_terminator('\0')
        .map(|record| {
            record
                .get(2..)
                .and_then(|rest| rest.strip_prefix(' '))
                .filter(|path| !path.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| GitError::message("invalid Git status record"))
        })
        .collect::<Result<Vec<_>, _>>()?;
    paths.sort_unstable();
    paths.dedup();
    Ok(paths)
}

fn path_output(bytes: Vec<u8>) -> Result<String, GitError> {
    String::from_utf8(bytes)
        .map_err(|error| GitError::message(format!("non-UTF-8 Git path: {error}")))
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
    let dir = git_dir(root)?;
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

/// Returns the private Git administration directory for this worktree.
///
/// # Errors
///
/// Returns a Git error when the directory cannot be located.
pub fn git_dir(root: &Path) -> Result<PathBuf, GitError> {
    decode_root(checked(root, ["rev-parse", "--absolute-git-dir"])?)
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
    Ok(krill_core::platform::git::path(bytes)?)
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

/// Reads the current object of a local branch, if the branch exists.
///
/// # Errors
///
/// Returns a Git error when the ref cannot be inspected.
pub fn branch_tip(repo: &Path, name: &str) -> Result<Option<String>, GitError> {
    let reference = format!("refs/heads/{name}");
    optional_text(
        repo,
        [
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &reference,
        ],
    )
}

/// Removes the branch ref only if its tip matches the supplied object and it is not checked out.
///
/// # Errors
///
/// Returns a Git error when the ref changed, is in use, or cannot be removed.
pub fn branch_delete_at(repo: &Path, name: &str, tip: &str) -> Result<(), GitError> {
    if worktree_list(repo)?
        .iter()
        .any(|tree| tree.branch.as_deref() == Some(name))
    {
        return Err(GitError::message("the branch is checked out"));
    }
    let reference = format!("refs/heads/{name}");
    checked(repo, ["update-ref", "--no-deref", "-d", &reference, tip]).map(|_| ())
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use super::{changes_since, checked, dirty_paths, head};
    use crate::git::change::{Change, ChangeKind};
    use crate::git::commit::{commit_all, init_if_missing};

    struct Repo(PathBuf);

    impl Repo {
        fn new(name: &str) -> Self {
            let root =
                std::env::temp_dir().join(format!("krill-git-{name}-{}", std::process::id()));
            let _removed = fs::remove_dir_all(&root);
            fs::create_dir_all(&root).unwrap();
            assert!(init_if_missing(&root).unwrap());
            Self(root)
        }

        fn write(&self, path: &str, content: &str) {
            fs::write(self.0.join(path), content).unwrap();
        }

        fn commit(&self) -> String {
            commit_all(&self.0, "fixture").unwrap().unwrap()
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _removed = fs::remove_dir_all(&self.0);
        }
    }

    fn change(path: &str, kind: ChangeKind) -> Change {
        Change {
            path: path.into(),
            kind,
        }
    }

    #[test]
    fn changes_include_committed_unstaged_and_untracked() {
        let repo = Repo::new("changes");
        for path in ["a", "b", "d"] {
            repo.write(path, "initial");
        }
        let base = repo.commit();
        assert_eq!(head(&repo.0).unwrap(), base);

        repo.write("a", "committed change");
        let latest = repo.commit();
        assert_eq!(head(&repo.0).unwrap(), latest);
        repo.write("b", "unstaged change");
        repo.write("c", "untracked file");
        fs::remove_file(repo.0.join("d")).unwrap();
        let new = changes_since(&repo.0, &base).unwrap();
        assert_eq!(
            new,
            [
                change("a", ChangeKind::Modified),
                change("b", ChangeKind::Modified),
                change("c", ChangeKind::Added),
                change("d", ChangeKind::Deleted),
            ]
        );
    }

    #[test]
    fn changes_since_subdirectory_include_all_repository_paths() {
        let repo = Repo::new("changes-subdirectory");
        let subdir = repo.0.join("src");
        fs::create_dir(&subdir).unwrap();
        repo.write("src/tracked", "original");
        repo.write("tracked", "original");
        let base = repo.commit();
        for path in ["src/tracked", "tracked", "src/new", "new"] {
            repo.write(path, "changed");
        }
        assert_eq!(
            changes_since(&subdir, &base).unwrap(),
            [
                change("new", ChangeKind::Added),
                change("src/new", ChangeKind::Added),
                change("src/tracked", ChangeKind::Modified),
                change("tracked", ChangeKind::Modified),
            ]
        );
    }

    #[test]
    fn dirty_paths_from_subdirectory_are_repository_relative() {
        let repo = Repo::new("dirty-subdirectory");
        let subdir = repo.0.join("src");
        fs::create_dir(&subdir).unwrap();
        repo.write("src/tracked", "original");
        let _base = repo.commit();
        repo.write("src/new", "untracked");
        repo.write("new", "untracked");
        assert_eq!(dirty_paths(&subdir).unwrap(), ["new", "src/new"]);
    }

    #[test]
    fn missing_base_is_a_check_failure() {
        let repo = Repo::new("missing-base");
        repo.write("a", "initial");
        let _base = repo.commit();
        assert!(changes_since(&repo.0, "missing-base").is_err());
    }

    #[test]
    fn rename_lists_both_paths_and_preserves_whitespace() {
        let repo = Repo::new("renames");
        repo.write("old name", "initial");
        let base = repo.commit();
        // Windows file names cannot contain control characters.
        let new_name = if cfg!(windows) {
            "new name"
        } else {
            "new\nname"
        };
        let _output = checked(&repo.0, ["mv", "--", "old name", new_name]).unwrap();
        repo.write(".gitignore", "ignored\n");
        repo.write("ignored", "excluded");
        let changes = changes_since(&repo.0, &base).unwrap();
        assert!(changes.contains(&change("old name", ChangeKind::Deleted)));
        assert!(changes.contains(&change(new_name, ChangeKind::Added)));
        assert!(changes.contains(&change(".gitignore", ChangeKind::Added)));
        assert_eq!(changes.len(), 3);
        let dirty = dirty_paths(&repo.0).unwrap();
        assert_eq!(dirty, [".gitignore", new_name, "old name"]);
    }
}
