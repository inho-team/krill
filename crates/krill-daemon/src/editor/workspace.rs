//! Connection-scoped Files and Changes subscriptions using the editor watcher.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use krill_ide::filesystem::watch_excluded;
use krill_protocol::api::Event;
use krill_protocol::fs::{FsWatchParams, FsWatchResult, MAX_CHANGED_DIRS, MAX_EXPANDED_DIRS};

use krill_protocol::git::{GitWatchParams, GitWatchResult};

use crate::platform::Wake;

use super::watch::{Batch, FileWatcher, Key};
use super::{ConnId, EditorError, Outbox};

mod git;
use git::GitTree;

const MAX_PATH_BYTES: usize = 4096;
const MAX_GIT_PEERS: usize = 8;
const GIT_QUIET: Duration = Duration::from_millis(175);
const LOCK_RETRY: Duration = Duration::from_millis(100);

pub(crate) struct Workspace {
    state: Mutex<State>,
    outbox: Arc<Outbox>,
}

#[derive(Default)]
struct State {
    files: BTreeMap<ConnId, FilesTree>,
    git: BTreeMap<ConnId, Changes>,
}

struct FilesTree {
    root: PathBuf,
    keys: BTreeSet<Key>,
}

struct Changes {
    tree: GitTree,
    keys: BTreeSet<Key>,
    wake: Weak<Wake>,
    due: Option<Instant>,
    rescan: bool,
    incomplete: bool,
}

impl Workspace {
    pub(crate) fn new(outbox: Arc<Outbox>) -> Self {
        Self {
            state: Mutex::default(),
            outbox,
        }
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn files(
        &self,
        watcher: &FileWatcher,
        conn: ConnId,
        params: FsWatchParams,
    ) -> Result<FsWatchResult, EditorError> {
        if params.expanded.len() > MAX_EXPANDED_DIRS
            || params
                .root
                .iter()
                .chain(&params.expanded)
                .any(|path| path.len() > MAX_PATH_BYTES)
            || params
                .root
                .iter()
                .chain(&params.expanded)
                .map(String::len)
                .sum::<usize>()
                > 120_000
        {
            return Err(EditorError::Invalid(
                "expanded directory limit exceeded".into(),
            ));
        }
        let mut failed = Vec::new();
        let plan = params
            .root
            .map(|root| FilesTree::plan(root, params.expanded, &mut failed));
        let (root, keys) = {
            let mut state = self.lock();
            let mut keys = state
                .files
                .remove(&conn)
                .map_or_else(BTreeSet::new, |tree| tree.keys);
            let Some((root, desired)) = plan.flatten() else {
                drop(replace(watcher, &mut keys, &BTreeSet::new()));
                return Ok(FsWatchResult { root: None, failed });
            };
            failed.extend(
                replace(watcher, &mut keys, &desired)
                    .iter()
                    .map(|key| display(&key.path)),
            );
            let _old = state.files.insert(
                conn,
                FilesTree {
                    root: root.clone(),
                    keys: keys.clone(),
                },
            );
            (root, keys)
        };
        for key in watcher.failed(&keys) {
            if let Some(tree) = self.lock().files.get_mut(&conn)
                && tree.keys.remove(&key)
            {
                watcher.release(&key);
            }
            failed.push(display(&key.path));
        }
        Ok(FsWatchResult {
            root: Some(display(&root)),
            failed,
        })
    }

    pub(crate) fn changes(
        &self,
        watcher: &FileWatcher,
        conn: ConnId,
        params: &GitWatchParams,
        wake: Weak<Wake>,
    ) -> Result<GitWatchResult, EditorError> {
        let tree = params.root.as_deref().map(GitTree::new).transpose()?;
        let Some(tree) = tree else {
            self.remove_git(watcher, conn);
            return Ok(GitWatchResult {
                root: None,
                incomplete: false,
            });
        };
        let root = display(&tree.root);
        let (desired, mut incomplete) = tree.plan();
        let keys = {
            let mut state = self.lock();
            if state.git.len() >= MAX_GIT_PEERS && !state.git.contains_key(&conn) {
                return Ok(GitWatchResult {
                    root: Some(root),
                    incomplete: true,
                });
            }
            let mut keys = state
                .git
                .remove(&conn)
                .map_or_else(BTreeSet::new, |changes| changes.keys);
            incomplete |= !replace(watcher, &mut keys, &desired).is_empty();
            let _old = state.git.insert(
                conn,
                Changes {
                    tree,
                    keys: keys.clone(),
                    wake,
                    due: None,
                    rescan: false,
                    incomplete,
                },
            );
            keys
        };
        incomplete |= !watcher.failed(&keys).is_empty();
        Ok(GitWatchResult {
            root: Some(root),
            incomplete,
        })
    }

    pub(crate) fn disconnect(&self, watcher: &FileWatcher, conn: ConnId) {
        if let Some(tree) = self.lock().files.remove(&conn) {
            for key in &tree.keys {
                watcher.release(key);
            }
        }
        self.remove_git(watcher, conn);
    }

    fn remove_git(&self, watcher: &FileWatcher, conn: ConnId) {
        if let Some(changes) = self.lock().git.remove(&conn) {
            for key in &changes.keys {
                watcher.release(key);
            }
        }
    }

    pub(crate) fn changed(&self, batch: &Batch) {
        let mut state = self.lock();
        for (conn, tree) in &state.files {
            if let Some(event) = tree.event(batch) {
                let _sent = self.outbox.send(*conn, event);
            }
        }
        for changes in state.git.values_mut() {
            changes.observe(batch);
        }
    }

    pub(crate) fn tick(&self, watcher: &FileWatcher, conn: ConnId) -> Option<Duration> {
        let (due, tree, rescan) = {
            let mut state = self.lock();
            let changes = state.git.get_mut(&conn)?;
            if let Some(wait) = changes.wait() {
                return Some(wait);
            }
            (
                changes.due?,
                changes.tree.clone(),
                std::mem::take(&mut changes.rescan),
            )
        };
        let incomplete = if rescan {
            self.refresh_git(watcher, conn, &tree)
        } else {
            None
        };
        let root = tree.root;
        let mut state = self.lock();
        let changes = state
            .git
            .get_mut(&conn)
            .filter(|changes| changes.tree.root == root)?;
        if let Some(incomplete) = incomplete {
            if incomplete && !changes.incomplete {
                let _sent = self.outbox.send(
                    conn,
                    Event::GitWatchIncomplete {
                        root: display(&root),
                    },
                );
            }
            changes.incomplete = incomplete;
        }
        if changes.due != Some(due) {
            return changes.delay();
        }
        if let Some(wait) = changes.wait() {
            return Some(wait);
        }
        changes.due = None;
        let _sent = self.outbox.send(
            conn,
            Event::GitChanged {
                root: display(&root),
            },
        );
        None
    }

    fn refresh_git(&self, watcher: &FileWatcher, conn: ConnId, tree: &GitTree) -> Option<bool> {
        let (desired, incomplete) = tree.plan();
        let (keys, incomplete) = {
            let mut state = self.lock();
            let changes = state
                .git
                .get_mut(&conn)
                .filter(|changes| changes.tree.root == tree.root)?;
            let incomplete = incomplete | !replace(watcher, &mut changes.keys, &desired).is_empty();
            (changes.keys.clone(), incomplete)
        };
        Some(incomplete | !watcher.failed(&keys).is_empty())
    }
}

impl Changes {
    fn delay(&self) -> Option<Duration> {
        Some(self.due?.saturating_duration_since(Instant::now()))
    }

    fn wait(&mut self) -> Option<Duration> {
        let delay = self.delay()?;
        if !delay.is_zero() {
            return Some(delay);
        }
        if self.tree.locked() {
            self.due = Some(Instant::now() + LOCK_RETRY);
            return Some(LOCK_RETRY);
        }
        None
    }

    fn observe(&mut self, batch: &Batch) {
        if !batch.lost && self.keys.is_disjoint(&batch.changed) {
            return;
        }
        self.rescan |= batch.lost
            || batch
                .changed
                .iter()
                .any(|key| key.is_directory() && self.keys.contains(key));
        self.due = Some(Instant::now() + GIT_QUIET);
        if let Some(wake) = self.wake.upgrade() {
            wake.notify();
        }
    }
}

impl FilesTree {
    fn plan(
        root: String,
        expanded: Vec<String>,
        failed: &mut Vec<String>,
    ) -> Option<(PathBuf, BTreeSet<Key>)> {
        let Some(root) = directory(&root).filter(|path| eligible(path)) else {
            failed.push(root);
            return None;
        };
        let mut keys = BTreeSet::from([Key::directory(&root)]);
        for path in expanded {
            let Some(dir) = directory(&path).filter(|dir| dir.starts_with(&root) && eligible(dir))
            else {
                failed.push(path);
                continue;
            };
            let _added = keys.insert(Key::directory(&dir));
        }
        Some((root, keys))
    }

    fn event(&self, batch: &Batch) -> Option<Event> {
        let mut paths: Vec<_> = self
            .keys
            .intersection(&batch.changed)
            .take(MAX_CHANGED_DIRS + 1)
            .map(|key| display(&key.path))
            .collect();
        if paths.is_empty() && !batch.lost {
            return None;
        }
        let overflow = batch.lost || paths.len() > MAX_CHANGED_DIRS;
        if overflow {
            paths.clear();
        }
        Some(Event::FsChanged {
            root: display(&self.root),
            paths,
            overflow,
        })
    }
}

fn replace(
    watcher: &FileWatcher,
    current: &mut BTreeSet<Key>,
    desired: &BTreeSet<Key>,
) -> Vec<Key> {
    current.retain(|key| {
        if desired.contains(key) {
            true
        } else {
            watcher.release(key);
            false
        }
    });
    let mut failed = Vec::new();
    for key in desired {
        if !current.contains(key) {
            if watcher.track(key).is_ok() {
                let _added = current.insert(key.clone());
            } else {
                failed.push(key.clone());
            }
        }
    }
    failed
}

fn directory(path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return None;
    }
    let path = path.canonicalize().ok()?;
    (path.is_dir() && path.as_os_str().len() <= MAX_PATH_BYTES).then_some(path)
}

fn eligible(path: &Path) -> bool {
    !path
        .components()
        .any(|part| watch_excluded(part.as_os_str()))
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use krill_protocol::api::Event;
    use krill_protocol::fs::MAX_CHANGED_DIRS;

    use super::{Batch, FilesTree, Key};

    #[test]
    fn files_watch_overflow_invalidates_every_observed_directory() {
        let root = PathBuf::from("root");
        let keys = (0..=MAX_CHANGED_DIRS)
            .map(|index| Key::directory(&root.join(index.to_string())))
            .collect();
        let batch = Batch {
            changed: keys,
            lost: false,
        };
        let tree = FilesTree {
            root,
            keys: batch.changed.clone(),
        };
        assert!(
            matches!(tree.event(&batch), Some(Event::FsChanged { overflow: true, paths, .. }) if paths.is_empty())
        );
    }
}
