//! Commit history and branch listings.

use std::path::Path;

use krill_protocol::git::{GitBranches, GitCommit, GitShow, LocalBranch};

use super::status::{patch, query, worktree_root};
use super::{GitError, checked_output, current_branch, optional_text, verify_commit};

/// Most commits one [`log`] call returns.
pub(crate) const LOG_LIMIT: u32 = 200;
const RECORD: char = '\u{1e}';
const FIELD: char = '\0';
const COMMIT_FORMAT: &str = "--format=%H%x00%h%x00%s%x00%an%x00%ct%x00%P%x1e";

/// Lists commits reachable from `rev` (default HEAD), newest first.
///
/// `limit` is clamped to 1..=[`LOG_LIMIT`]. A branch with no commits yields an empty list.
///
/// # Errors
///
/// Returns a Git error if the directory has no worktree or `rev` is not a commit.
pub fn log(
    path: &Path,
    rev: Option<&str>,
    limit: u32,
    skip: u32,
) -> Result<Vec<GitCommit>, GitError> {
    let root = worktree_root(path)?;
    let start = match rev {
        Some(rev) => verify_commit(&root, rev)?,
        None => match optional_text(&root, ["rev-parse", "--verify", "--quiet", "HEAD"])? {
            Some(head) => head,
            None => return Ok(Vec::new()),
        },
    };
    let count = format!("--max-count={}", limit.clamp(1, LOG_LIMIT));
    let skip = format!("--skip={skip}");
    let (output, _) = query(&root, ["log", &count, &skip, COMMIT_FORMAT, &start, "--"])?;
    let text = String::from_utf8(checked_output(output)?)
        .map_err(|error| GitError::message(error.to_string()))?;
    Ok(text.split(RECORD).filter_map(parse_commit).collect())
}

fn parse_commit(record: &str) -> Option<GitCommit> {
    let mut fields = record.trim_start_matches('\n').split(FIELD);
    let hash = fields.next().filter(|hash| !hash.is_empty())?.to_owned();
    let short = fields.next()?.to_owned();
    let subject = fields.next()?.to_owned();
    let author = fields.next()?.to_owned();
    let time = fields.next()?.parse().ok()?;
    let parents = fields
        .next()?
        .split_whitespace()
        .map(str::to_owned)
        .collect();
    Some(GitCommit {
        hash,
        short,
        subject,
        author,
        time,
        parents,
    })
}

/// Reads one commit's summary, message body, and bounded patch.
///
/// # Errors
///
/// Returns a Git error if the directory has no worktree or `commit` is not a commit.
pub fn show(path: &Path, commit: &str) -> Result<GitShow, GitError> {
    let root = worktree_root(path)?;
    let hash = verify_commit(&root, commit)?;
    let summary = log(&root, Some(&hash), 1, 0)?
        .into_iter()
        .next()
        .ok_or_else(|| GitError::message(format!("unknown revision: {commit}")))?;
    let (output, _) = query(&root, ["log", "--max-count=1", "--format=%b", &hash, "--"])?;
    let body = String::from_utf8_lossy(&checked_output(output)?).into_owned();
    let (output, limited) = query(
        &root,
        [
            "show",
            "--format=",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            &hash,
            "--",
        ],
    )?;
    let diff = patch(checked_output(output)?, limited);
    Ok(GitShow {
        commit: summary,
        body,
        patch: diff.text,
        truncated: diff.truncated,
    })
}

/// Lists local branches with their upstream state and `origin` remote-tracking branches.
///
/// # Errors
///
/// Returns a Git error if the directory has no worktree or the refs cannot be read.
pub fn branches(path: &Path) -> Result<GitBranches, GitError> {
    let root = worktree_root(path)?;
    let (output, _) = query(
        &root,
        [
            "for-each-ref",
            "--format=%(refname:short)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(worktreepath)%1e",
            "refs/heads/",
        ],
    )?;
    let text = String::from_utf8_lossy(&checked_output(output)?).into_owned();
    let root_text = root.to_string_lossy();
    let local = text
        .split(RECORD)
        .filter_map(|record| parse_branch(record, &root_text))
        .collect();
    let (output, _) = query(
        &root,
        [
            "for-each-ref",
            "--format=%(refname:short)",
            "refs/remotes/origin/",
        ],
    )?;
    let remote = String::from_utf8_lossy(&checked_output(output)?)
        .lines()
        .filter(|name| name.contains('/') && !name.ends_with("/HEAD"))
        .map(str::to_owned)
        .collect();
    Ok(GitBranches {
        current: current_branch(&root)?,
        local,
        remote,
    })
}

fn parse_branch(record: &str, root: &str) -> Option<LocalBranch> {
    let mut fields = record.trim_start_matches('\n').split(FIELD);
    let name = fields.next().filter(|name| !name.is_empty())?.to_owned();
    let upstream = fields.next().filter(|up| !up.is_empty()).map(str::to_owned);
    let track = fields.next().unwrap_or_default();
    let worktree = fields
        .next()
        .filter(|path| !path.is_empty() && !same_path(path, root))
        .map(str::to_owned);
    Some(LocalBranch {
        name,
        upstream,
        ahead: track_count(track, "ahead "),
        behind: track_count(track, "behind "),
        worktree,
    })
}

fn track_count(track: &str, label: &str) -> u32 {
    track
        .split(", ")
        .find_map(|part| part.strip_prefix(label))
        .and_then(|count| count.parse().ok())
        .unwrap_or_default()
}

fn same_path(left: &str, right: &str) -> bool {
    let canonical = |path: &str| Path::new(path).canonicalize().ok();
    left == right || canonical(left).is_some_and(|left| Some(left) == canonical(right))
}
