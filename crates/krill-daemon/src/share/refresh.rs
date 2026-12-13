//! Worktree refresh after accepted ref updates.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};

use krill_ai::wiki::share::names::assign_folders;
use krill_ide::git::{GitError, sync};

use crate::server::Server;

use super::MAIN;

/// An accepted update and the worktree state observed before it moved.
#[derive(Debug)]
pub(crate) struct MovedRef {
    pub(crate) name: String,
    pub(crate) old: Option<String>,
    pub(crate) new: String,
    pub(crate) worktree: Option<PathBuf>,
    pub(crate) dirty: BTreeSet<String>,
}

/// Result of refreshing the checked-out files of a set of moved refs.
#[derive(Default)]
pub(crate) struct RefreshReport {
    pub(crate) main_changed: bool,
    pub(crate) failures: Vec<String>,
}

/// Refreshes materialized refs under the caller's wiki lock.
pub(crate) fn apply_received(
    repo: &Path,
    moved: &[MovedRef],
    deferred: &BTreeSet<String>,
) -> RefreshReport {
    let mut report = RefreshReport::default();
    for item in moved {
        let Some(worktree) = &item.worktree else {
            continue;
        };
        match refresh(repo, item, worktree, deferred) {
            Ok(changed) => report.main_changed |= changed && item.name == MAIN,
            Err(error) => report.failures.push(format!("{}: {error}", item.name)),
        }
    }
    report
}

fn refresh(
    repo: &Path,
    item: &MovedRef,
    worktree: &Path,
    deferred: &BTreeSet<String>,
) -> Result<bool, GitError> {
    if item.name != MAIN && !worktree.exists() {
        if let Some(parent) = worktree.parent() {
            std::fs::create_dir_all(parent)?;
        }
        sync::worktree_add_detached(repo, worktree, &item.new)?;
        return Ok(true);
    }
    let paths = sync::changed_paths(repo, item.old.as_deref(), &item.new)?;
    let selected: Vec<_> = paths
        .iter()
        .map(String::as_str)
        .filter(|path| {
            !item
                .dirty
                .iter()
                .chain(deferred)
                .any(|dirty| overlaps(path, dirty))
        })
        .collect();
    if item.name != MAIN && selected.len() == paths.len() {
        sync::checkout_detached(worktree, &item.new)?;
    } else {
        sync::checkout_paths(worktree, &item.new, &selected)?;
    }
    Ok(!selected.is_empty())
}

fn overlaps(path: &str, dirty: &str) -> bool {
    path == dirty || is_under(path, dirty) || is_under(dirty, path)
}

fn is_under(path: &str, directory: &str) -> bool {
    path.strip_prefix(directory)
        .is_some_and(|tail| tail.starts_with('/'))
}

pub(super) fn host_worktree(server: &Server, repo: &Path, id: &str) -> io::Result<Option<PathBuf>> {
    let hosts = server
        .store
        .with(|db| db.hosts())
        .map_err(io::Error::other)?;
    let folders = assign_folders(
        &hosts
            .into_iter()
            .map(|host| {
                (
                    host.id,
                    host.name,
                    i64::try_from(host.paired_at).unwrap_or(i64::MAX),
                )
            })
            .collect::<Vec<_>>(),
    );
    let Some(folder) = folders.get(id) else {
        return Ok(None);
    };
    let root = std::env::var_os("KRILL_HOSTS_DIR")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME")
                .filter(|value| !value.is_empty())
                .map(|home| PathBuf::from(home).join("krill/hosts"))
        })
        .ok_or_else(|| super::invalid("no host worktree directory"))?;
    let worktree = root.join(folder);
    if worktree.exists()
        && krill_ide::git::common_dir(&worktree).map_err(io::Error::other)?
            != krill_ide::git::common_dir(repo).map_err(io::Error::other)?
    {
        return Err(super::invalid(
            "host worktree belongs to a different repository",
        ));
    }
    Ok(Some(worktree))
}
