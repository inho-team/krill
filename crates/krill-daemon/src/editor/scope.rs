//! Canonical paths within registered projects and worktrees.

use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

use krill_protocol::errors::FS_FORBIDDEN;

use crate::store_handle::StoreHandle;

use super::EditorError;

pub(crate) fn roots(store: &StoreHandle) -> Result<Vec<PathBuf>, EditorError> {
    let paths = store
        .with(|db| {
            let repos = db.repos()?.into_iter().map(|repo| repo.path);
            let worktrees = db.worktrees()?.into_iter().map(|worktree| worktree.path);
            Ok(repos.chain(worktrees).collect::<Vec<_>>())
        })
        .map_err(|error| EditorError::Io(io::Error::other(error.to_string())))?;
    Ok(paths
        .into_iter()
        .filter_map(|path| path.canonicalize().ok())
        .collect())
}

pub(crate) fn resolve(roots: &[PathBuf], path: &str) -> Result<PathBuf, EditorError> {
    let path = checked_absolute(path)?;
    in_scope(roots, resolve_ancestor(path)?)
}

pub(crate) fn resolve_resource(roots: &[PathBuf], path: &str) -> Result<PathBuf, EditorError> {
    let path = checked_absolute(path)?;
    let parent = path.parent().ok_or_else(forbidden)?;
    let name = path.file_name().ok_or_else(forbidden)?;
    let resolved = in_scope(roots, resolve_ancestor(parent)?.join(name))?;
    if roots.iter().any(|root| root.starts_with(&resolved)) {
        return Err(forbidden());
    }
    // A differently cased spelling of a registered directory is still protected.
    if fs::symlink_metadata(&resolved).is_ok_and(|meta| meta.is_dir()) {
        let actual = resolved.canonicalize()?;
        if roots.iter().any(|root| root.starts_with(&actual)) {
            return Err(forbidden());
        }
    }
    Ok(resolved)
}

fn checked_absolute(path: &str) -> Result<&Path, EditorError> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return Err(EditorError::Invalid("expected an absolute path".into()));
    }
    if path.components().any(forbidden_component) {
        return Err(forbidden());
    }
    Ok(path)
}

fn in_scope(roots: &[PathBuf], resolved: PathBuf) -> Result<PathBuf, EditorError> {
    if root_of(roots, &resolved).is_none() || resolved.components().any(forbidden_component) {
        return Err(forbidden());
    }
    Ok(resolved)
}

fn forbidden_component(component: Component<'_>) -> bool {
    component == Component::ParentDir
        || matches!(component, Component::Normal(name) if name.eq_ignore_ascii_case(".git"))
}

fn resolve_ancestor(path: &Path) -> Result<PathBuf, EditorError> {
    for ancestor in path.ancestors() {
        match fs::canonicalize(ancestor) {
            Ok(real) => {
                let tail = path.strip_prefix(ancestor).map_err(|_| forbidden())?;
                return Ok(if tail.as_os_str().is_empty() {
                    real
                } else {
                    real.join(tail)
                });
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                if fs::symlink_metadata(ancestor).is_ok_and(|meta| meta.is_symlink()) {
                    return Err(forbidden());
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotADirectory => {
                return Err(EditorError::NotFound);
            }
            Err(error) => return Err(EditorError::Io(error)),
        }
    }
    Err(forbidden())
}

pub(crate) fn root_of<'a>(roots: &'a [PathBuf], resolved: &Path) -> Option<&'a Path> {
    roots
        .iter()
        .filter(|root| resolved.starts_with(root))
        .max_by_key(|root| root.components().count())
        .map(PathBuf::as_path)
}

fn forbidden() -> EditorError {
    EditorError::code(
        FS_FORBIDDEN,
        "path must stay inside a registered project or worktree",
    )
}
