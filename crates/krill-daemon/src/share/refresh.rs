//! Worktree refresh after accepted ref updates.

use std::collections::BTreeSet;
use std::io;
use std::path::{Path, PathBuf};

use krill_ide::git::{GitError, sync};
use krill_protocol::paths::SessionPaths;

use super::MAIN;
use super::curator_flow::SharedWiki;
use super::edits;
use crate::server::Server;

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
pub(crate) struct RefreshReport<'a> {
    pub(crate) main_changed: bool,
    pub(crate) updated: Vec<(&'a MovedRef, Vec<String>)>,
    pub(crate) failures: Vec<String>,
}

/// Refreshes materialized refs under the caller's wiki lock.
pub(crate) fn apply_received<'a>(
    repo: &Path,
    moved: &'a [MovedRef],
    deferred: &BTreeSet<String>,
) -> RefreshReport<'a> {
    let mut report = RefreshReport::default();
    for item in moved {
        let Some(worktree) = &item.worktree else {
            continue;
        };
        match refresh(repo, item, worktree, deferred) {
            Ok(paths) => {
                report.main_changed |= item.name == MAIN && !paths.is_empty();
                report.updated.push((item, paths));
            }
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
) -> Result<Vec<String>, GitError> {
    let paths = sync::changed_paths(repo, item.old.as_deref(), &item.new)?;
    if item.name != MAIN && !worktree.exists() {
        sync::worktree_add_detached(repo, worktree, &item.new)?;
        return Ok(paths);
    }
    let latest = sync::unstaged_paths(worktree)?;
    let (held, paths): (Vec<_>, Vec<_>) = paths.into_iter().partition(|path| {
        item.dirty
            .iter()
            .chain(deferred)
            .chain(&latest)
            .any(|dirty| overlaps(path, dirty))
    });
    if item.name != MAIN && held.is_empty() {
        sync::checkout_detached(worktree, &item.new)?;
    } else {
        let selected: Vec<_> = paths.iter().map(String::as_str).collect();
        sync::checkout_paths(worktree, &item.new, &selected)?;
        if item.name != MAIN
            && let Some(old) = &item.old
        {
            sync::advance_detached_head(worktree, old, &item.new)?;
        }
    }
    Ok(paths)
}

/// Prepares and refreshes each replica using its own deferred paths.
pub(super) fn apply_with_replica_edits<'a>(
    server: &Server,
    wiki: &SharedWiki,
    moved: &'a mut [MovedRef],
) -> RefreshReport<'a> {
    let mut report = RefreshReport::default();
    for item in moved {
        let mut deferred =
            edits::capture_before_refresh(server, wiki, item).unwrap_or_else(|error| {
                edits::report(Err(error));
                BTreeSet::new()
            });
        match edits::receive_results(server, wiki, item) {
            Ok(released) => {
                item.dirty.retain(|path| !released.contains(path));
                deferred.retain(|path| !released.contains(path));
            }
            Err(error) => edits::report(Err(error)),
        }
        let mut refreshed = apply_received(&wiki.root, std::slice::from_ref(item), &deferred);
        report.main_changed |= refreshed.main_changed;
        report.updated.append(&mut refreshed.updated);
        report.failures.append(&mut refreshed.failures);
    }
    report
}

fn overlaps(path: &str, dirty: &str) -> bool {
    path == dirty || is_under(path, dirty) || is_under(dirty, path)
}

fn is_under(path: &str, directory: &str) -> bool {
    path.strip_prefix(directory)
        .is_some_and(|tail| tail.starts_with('/'))
}

pub(super) fn host_worktree(
    repo: &Path,
    id: &str,
    previous: Option<&str>,
) -> io::Result<Option<PathBuf>> {
    let roster = super::roster_at(repo, MAIN)?;
    let Some(folder) = super::host_folders(&roster).remove(id) else {
        return Ok(None);
    };
    let paths = SessionPaths::resolve().map_err(io::Error::other)?;
    let worktrees = crate::wiki::index_handle::host_worktrees(repo, &paths)?.unwrap_or_default();
    if let Some(host) = worktrees.iter().find(|host| host.id == id) {
        return Ok(Some(host.root.clone()));
    }
    let root = super::host_ref::worktrees_root(&repo.canonicalize()?)?;
    let worktree = root.join(folder);
    if worktree
        .symlink_metadata()
        .is_err_and(|error| error.kind() == io::ErrorKind::NotFound)
        || is_detached_at(repo, &worktree, previous)?
    {
        return Ok(Some(worktree));
    }
    Err(super::invalid("host worktree path is already occupied"))
}

fn is_detached_at(repo: &Path, root: &Path, previous: Option<&str>) -> io::Result<bool> {
    use krill_ide::git::{common_dir, current_branch, head};

    if previous.is_none()
        || !root.symlink_metadata()?.is_dir()
        || !root
            .join(".git")
            .symlink_metadata()
            .is_ok_and(|metadata| metadata.is_file())
    {
        return Ok(false);
    }
    Ok(common_dir(repo).map_err(io::Error::other)?.canonicalize()?
        == common_dir(root).map_err(io::Error::other)?.canonicalize()?
        && current_branch(root).map_err(io::Error::other)?.is_none()
        && Some(head(root).map_err(io::Error::other)?.as_str()) == previous)
}
