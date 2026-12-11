//! GitHub pull requests through the `gh` CLI.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::time::Duration;

use krill_protocol::errors::{BRANCH_NOT_PUSHED, GH_AUTH, UNSUPPORTED_FORGE};
use krill_protocol::git::PullRequest;
use serde::Deserialize;

use super::status::worktree_root;
use super::{
    GitError, TIMEOUT, capture, checked, current_branch, ensure_idle, git_path, optional_text,
};

/// Overrides where `gh` is found; an empty value means it is unavailable.
const GH_ENV: &str = "KRILL_GH";
const PR_FIELDS: &str = "number,url,state,title,isDraft,baseRefName,headRefName";

/// Returns `owner/repo` for a github.com remote URL.
#[must_use]
pub fn github_repo(url: &str) -> Option<String> {
    let rest = [
        "https://github.com/",
        "http://github.com/",
        "ssh://git@github.com/",
        "git@github.com:",
    ]
    .iter()
    .find_map(|prefix| url.strip_prefix(prefix))?;
    let rest = rest.trim_end_matches('/');
    let rest = rest.strip_suffix(".git").unwrap_or(rest);
    let (owner, name) = rest.split_once('/')?;
    let valid = |part: &str| !part.is_empty() && !part.contains('/');
    (valid(owner) && valid(name)).then(|| format!("{owner}/{name}"))
}

/// Finds `gh` from `KRILL_GH`, then `search` (default `PATH`), then the login shell's `PATH`.
#[must_use]
pub fn find_gh(search: Option<&OsStr>) -> Option<PathBuf> {
    if let Some(configured) = std::env::var_os(GH_ENV) {
        return (!configured.is_empty()).then(|| PathBuf::from(configured));
    }
    let path = search
        .map(OsStr::to_os_string)
        .or_else(|| std::env::var_os("PATH"));
    path.as_deref().and_then(lookup).or_else(|| {
        krill_core::platform::login_path()
            .as_deref()
            .and_then(lookup)
    })
}

fn lookup(path: &OsStr) -> Option<PathBuf> {
    let names: &[&str] = if cfg!(windows) { &["gh.exe"] } else { &["gh"] };
    std::env::split_paths(path)
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|candidate| candidate.is_file())
}

/// The pushed branch a pull request is made from.
struct Upstream {
    branch: String,
    repo: String,
}

/// Reads the current branch's pull request in its upstream GitHub repository.
///
/// A branch without an upstream has no pull request.
///
/// # Errors
///
/// Returns `unsupported_forge` for a non-GitHub upstream, `gh_auth` when `gh` is signed out, or a
/// Git error for a detached HEAD or a failing `gh`.
pub fn pr_view(path: &Path, gh: &Path) -> Result<Option<PullRequest>, GitError> {
    let root = worktree_root(path)?;
    let Some(upstream) = upstream(&root)? else {
        return Ok(None);
    };
    ensure_signed_in(&root, gh)?;
    view(&root, gh, &upstream)
}

/// Contents of a pull request to open.
#[derive(Clone, Copy, Debug)]
pub struct NewPr<'a> {
    /// Title.
    pub title: &'a str,
    /// Description.
    pub body: &'a str,
    /// Base branch; `gh` uses the repository default when absent.
    pub base: Option<&'a str>,
    /// Open as a draft.
    pub draft: bool,
}

/// Opens a pull request from the current branch, which must already be pushed.
///
/// # Errors
///
/// Returns `operation_in_progress`, `branch_not_pushed` when the branch has no upstream or local
/// commits the upstream lacks, `unsupported_forge`, `gh_auth`, or a Git error from `gh`.
pub fn pr_create(
    path: &Path,
    gh: &Path,
    pr: &NewPr<'_>,
    timeout: Duration,
) -> Result<PullRequest, GitError> {
    let root = worktree_root(path)?;
    ensure_idle(&root)?;
    let not_pushed = || GitError::coded(BRANCH_NOT_PUSHED, "push the branch first");
    let upstream = upstream(&root)?.ok_or_else(not_pushed)?;
    let ahead = checked(&root, ["rev-list", "--count", "@{upstream}..HEAD"])?;
    if String::from_utf8_lossy(&ahead).trim() != "0" {
        return Err(not_pushed());
    }
    ensure_signed_in(&root, gh)?;
    let mut args: Vec<&str> = vec![
        "pr",
        "create",
        "--repo",
        &upstream.repo,
        "--head",
        &upstream.branch,
        "--title",
        pr.title,
        "--body",
        pr.body,
    ];
    if let Some(base) = pr.base {
        args.extend(["--base", base]);
    }
    if pr.draft {
        args.push("--draft");
    }
    let _url = gh_checked(&root, gh, &args, timeout)?;
    view(&root, gh, &upstream)?.ok_or_else(|| GitError::message("gh created no pull request"))
}

fn upstream(root: &Path) -> Result<Option<Upstream>, GitError> {
    let Some(branch) = current_branch(root)? else {
        return Err(GitError::message("HEAD is detached"));
    };
    let config =
        |key: &str| optional_text(root, ["config", "--get", &format!("branch.{branch}.{key}")]);
    let (Some(remote), Some(merge)) = (config("remote")?, config("merge")?) else {
        return Ok(None);
    };
    let url = optional_text(root, ["config", "--get", &format!("remote.{remote}.url")])?
        .unwrap_or_default();
    let repo = github_repo(&url).ok_or_else(|| {
        GitError::coded(UNSUPPORTED_FORGE, format!("{remote} is not on github.com"))
    })?;
    let branch = merge.trim_start_matches("refs/heads/").to_owned();
    Ok(Some(Upstream { branch, repo }))
}

fn ensure_signed_in(root: &Path, gh: &Path) -> Result<(), GitError> {
    let output = run_gh(
        root,
        gh,
        &["auth", "status", "--hostname", "github.com"],
        TIMEOUT,
    )?;
    if output.status.success() {
        Ok(())
    } else {
        Err(GitError::coded(
            GH_AUTH,
            "gh is not signed in to github.com",
        ))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct GhPullRequest {
    number: u64,
    url: String,
    state: String,
    title: String,
    is_draft: bool,
    base_ref_name: String,
    head_ref_name: String,
}

fn view(root: &Path, gh: &Path, upstream: &Upstream) -> Result<Option<PullRequest>, GitError> {
    let args = [
        "pr",
        "view",
        &upstream.branch,
        "--repo",
        &upstream.repo,
        "--json",
        PR_FIELDS,
    ];
    let output = run_gh(root, gh, &args, TIMEOUT)?;
    if !output.status.success() {
        if String::from_utf8_lossy(&output.stderr).contains("no pull requests found") {
            return Ok(None);
        }
        return Err(GitError::from_output(&output));
    }
    let found: GhPullRequest = serde_json::from_slice(&output.stdout)
        .map_err(|error| GitError::message(format!("unexpected gh output: {error}")))?;
    Ok(Some(PullRequest {
        number: found.number,
        url: found.url,
        state: found.state,
        title: found.title,
        draft: found.is_draft,
        base: found.base_ref_name,
        head: found.head_ref_name,
    }))
}

fn gh_checked(
    root: &Path,
    gh: &Path,
    args: &[&str],
    timeout: Duration,
) -> Result<Vec<u8>, GitError> {
    let output = run_gh(root, gh, args, timeout)?;
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(GitError::from_output(&output))
    }
}

fn run_gh(root: &Path, gh: &Path, args: &[&str], timeout: Duration) -> Result<Output, GitError> {
    let mut command = Command::new(gh);
    let _command = command
        .current_dir(git_path(root))
        .args(args)
        .env("GH_PROMPT_DISABLED", "1")
        .env("NO_COLOR", "1")
        .env("GIT_TERMINAL_PROMPT", "0")
        .stdin(Stdio::null());
    Ok(capture::run(command, timeout)?)
}
