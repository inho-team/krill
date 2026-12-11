use std::path::PathBuf;

use super::GitError;

/// One entry returned by `git worktree list --porcelain -z`.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct GitWorktree {
    /// The absolute worktree path.
    pub path: PathBuf,
    /// The checked-out commit, when Git reports one.
    pub head: Option<String>,
    /// The local branch name, without the `refs/heads/` prefix.
    pub branch: Option<String>,
    /// Whether this entry is the bare repository itself.
    pub bare: bool,
    /// Whether this worktree has a detached HEAD.
    pub detached: bool,
    /// Lock reason, or an empty string for a lock without a reason.
    pub locked: Option<String>,
    /// Prune reason, or an empty string if Git supplied no reason.
    pub prunable: Option<String>,
}

pub(super) fn parse(bytes: &[u8]) -> Result<Vec<GitWorktree>, GitError> {
    let mut result = Vec::new();
    for record in bytes
        .split(|byte| *byte == 0)
        .collect::<Vec<_>>()
        .split(|field| field.is_empty())
    {
        if let Some((first, fields)) = record.split_first() {
            result.push(parse_record(first, fields)?);
        }
    }
    Ok(result)
}

fn parse_record(first: &[u8], fields: &[&[u8]]) -> Result<GitWorktree, GitError> {
    let path = first
        .strip_prefix(b"worktree ")
        .filter(|path| !path.is_empty())
        .ok_or_else(|| GitError::message("malformed git worktree record"))?;
    let mut worktree = GitWorktree {
        path: krill_core::platform::git::path(path.to_vec())?,
        ..GitWorktree::default()
    };
    for field in fields {
        let mut parts = field.splitn(2, |byte| *byte == b' ');
        let key = parts.next().unwrap_or_default();
        let value = parts.next().unwrap_or_default();
        match key {
            b"HEAD" => worktree.head = Some(text(value)),
            b"branch" => {
                worktree.branch = Some(text(value.strip_prefix(b"refs/heads/").unwrap_or(value)));
            }
            b"bare" => worktree.bare = true,
            b"detached" => worktree.detached = true,
            b"locked" => worktree.locked = Some(text(value)),
            b"prunable" => worktree.prunable = Some(text(value)),
            _ => {}
        }
    }
    Ok(worktree)
}

fn text(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}
