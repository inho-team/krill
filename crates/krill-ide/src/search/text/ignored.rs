use std::fs;
use std::path::{Path, PathBuf};

use ignore::DirEntry;

use super::super::git_metadata;
use super::Batch;

#[derive(Default)]
pub(super) struct Ignored {
    dirs: Vec<Directory>,
    pub(super) files: u64,
    pub(super) directories: u64,
}

struct Directory {
    path: PathBuf,
    visible: Children,
}

#[derive(Default)]
struct Children {
    files: u64,
    directories: u64,
}

impl Ignored {
    pub(super) fn observe(&mut self, entry: &DirEntry, batch: &Batch<'_>) {
        self.finish_dirs(entry.depth(), batch);
        let Some(kind) = entry.file_type() else {
            return;
        };
        if let Some(parent) = self.dirs.last_mut() {
            parent.visible.record(kind);
        }
        if kind.is_dir() {
            self.dirs.push(Directory {
                path: entry.path().to_path_buf(),
                visible: Children::default(),
            });
        }
    }

    pub(super) fn finish_dirs(&mut self, depth: usize, batch: &Batch<'_>) {
        // The ignore walker hides rejected entries. Compare just the direct
        // children of finished directories without walking ignored subtrees.
        while self.dirs.len() > depth && batch.running() {
            if let Some(dir) = self.dirs.pop()
                && let Some(total) = count_children(&dir.path, batch)
            {
                self.files += total.files.saturating_sub(dir.visible.files);
                self.directories += total.directories.saturating_sub(dir.visible.directories);
            }
        }
    }
}

fn count_children(path: &Path, batch: &Batch<'_>) -> Option<Children> {
    let mut children = Children::default();
    for entry in fs::read_dir(path).ok()? {
        if !batch.running() {
            return None;
        }
        let entry = entry.ok()?;
        if !git_metadata(&entry.file_name()) {
            children.record(entry.file_type().ok()?);
        }
    }
    Some(children)
}

impl Children {
    fn record(&mut self, kind: fs::FileType) {
        self.files += u64::from(kind.is_file());
        self.directories += u64::from(kind.is_dir());
    }
}
