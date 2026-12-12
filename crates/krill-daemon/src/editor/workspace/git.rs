//! Bounded coverage for worktree contents and the Git metadata that affects status.

use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use krill_ide::filesystem::watch_excluded;
use krill_ide::git;

use super::{EditorError, Key, MAX_PATH_BYTES, directory};

const MAX_GIT_TARGETS: usize = 3072;
const MAX_DEPTH: usize = 128;
const MAX_SCAN_ENTRIES: usize = 50_000;

#[derive(Clone)]
pub(super) struct GitTree {
    pub(super) root: PathBuf,
    private: PathBuf,
    common: PathBuf,
}

impl GitTree {
    pub(super) fn new(path: &str) -> Result<Self, EditorError> {
        let path = directory(path).ok_or(EditorError::NotFound)?;
        let root = git::worktree_root(&path)
            .map_err(|error| as_error(&error))?
            .canonicalize()?;
        let private = git::git_dir(&root)
            .map_err(|error| as_error(&error))?
            .canonicalize()?;
        let common = git::common_dir(&root)
            .map_err(|error| as_error(&error))?
            .canonicalize()?;
        Ok(Self {
            root,
            private,
            common,
        })
    }

    pub(super) fn locked(&self) -> bool {
        self.private.join("index.lock").try_exists().unwrap_or(true)
    }

    pub(super) fn plan(&self) -> (BTreeSet<Key>, bool) {
        let mut plan = Plan::default();
        for (dir, paths) in [
            (
                &self.private,
                [
                    "index",
                    "HEAD",
                    "MERGE_HEAD",
                    "CHERRY_PICK_HEAD",
                    "REVERT_HEAD",
                ]
                .as_slice(),
            ),
            (&self.common, ["packed-refs", "config"].as_slice()),
        ] {
            for name in paths {
                plan.add(Key::file(&dir.join(name)));
            }
            let refs = dir.join("refs");
            if refs.is_dir() {
                plan.walk(&refs, true, 0);
            }
        }
        plan.walk(&self.root, false, 0);
        (plan.keys, plan.incomplete)
    }
}

#[derive(Default)]
struct Plan {
    keys: BTreeSet<Key>,
    incomplete: bool,
    visited: usize,
}

impl Plan {
    fn add(&mut self, key: Key) {
        if key.path.as_os_str().len() > MAX_PATH_BYTES || key.path.to_str().is_none() {
            self.incomplete = true;
        } else if self.keys.len() < MAX_GIT_TARGETS {
            let _added = self.keys.insert(key);
        } else {
            self.incomplete = true;
        }
    }

    fn walk(&mut self, dir: &Path, metadata: bool, depth: usize) {
        if depth > MAX_DEPTH
            || self.keys.len() >= MAX_GIT_TARGETS
            || dir.as_os_str().len() > MAX_PATH_BYTES
        {
            self.incomplete = true;
            return;
        }
        self.add(Key::directory(dir));
        let entries = match fs::read_dir(dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return,
            Err(_) => {
                self.incomplete = true;
                return;
            }
        };
        for entry in entries {
            if self.keys.len() >= MAX_GIT_TARGETS || self.visited >= MAX_SCAN_ENTRIES {
                self.incomplete = true;
                break;
            }
            self.visited += 1;
            match entry.and_then(|entry| entry.file_type().map(|kind| (entry, kind))) {
                Ok((entry, kind))
                    if kind.is_dir() && (metadata || !watch_excluded(&entry.file_name())) =>
                {
                    self.walk(&entry.path(), metadata, depth + 1);
                }
                Ok((entry, kind))
                    if cfg!(target_os = "macos")
                        && kind.is_file()
                        && (metadata || !entry.file_name().eq_ignore_ascii_case(".git")) =>
                {
                    self.add(Key::file(&entry.path()));
                }
                Ok(_) => {}
                Err(_) => self.incomplete = true,
            }
        }
    }
}

fn as_error(error: &git::GitError) -> EditorError {
    EditorError::code(error.code(), error.to_string())
}
