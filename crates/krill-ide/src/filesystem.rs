//! Shared path exclusions and nonrecursive ignore-aware listing.

use std::ffi::OsStr;
use std::fs::FileType;
use std::io;
use std::path::{Path, PathBuf};

use ignore::WalkBuilder;

/// Returns whether a directory name is excluded from change watching.
pub fn watch_excluded(name: &OsStr) -> bool {
    [
        ".git",
        "node_modules",
        "target",
        ".dart_tool",
        ".next",
        ".venv",
        "__pycache__",
    ]
    .iter()
    .any(|excluded| name.eq_ignore_ascii_case(excluded))
}

/// Streams visible immediate child paths using the same ignore flags as search.
///
/// # Errors
///
/// Yields an error when a directory entry cannot be read.
pub fn visible_children(
    path: &Path,
    hide_dotfiles: bool,
) -> impl Iterator<Item = io::Result<(PathBuf, FileType)>> + use<> {
    WalkBuilder::new(path)
        .hidden(hide_dotfiles)
        .require_git(false)
        .max_depth(Some(1))
        .filter_entry(|entry| {
            entry.depth() == 0
                || !entry.file_type().is_some_and(|kind| kind.is_dir())
                || !watch_excluded(entry.file_name())
        })
        .build()
        .filter_map(|entry| match entry {
            Ok(entry) if entry.depth() == 0 => None,
            Ok(entry) => Some(
                entry
                    .file_type()
                    .ok_or_else(|| io::Error::from(io::ErrorKind::InvalidData))
                    .map(|kind| (entry.into_path(), kind)),
            ),
            Err(error) => Some(Err(io::Error::other(error))),
        })
}
