//! File notifications scoped to the parents of open documents.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;
use std::time::Instant;

use notify::{RecommendedWatcher, RecursiveMode, Watcher};

use crate::runtime::diagnostic;

use crate::editor::docs::Watch;

use super::{ChangeCallback, DEBOUNCE, WorkerCount, normalize};
const MAX_PENDING: usize = 1024;

type Watched = Arc<Mutex<BTreeMap<PathBuf, PathBuf>>>;

pub(crate) struct FileWatcher {
    active: Mutex<Option<Active>>,
    workers: Arc<AtomicUsize>,
    on_change: Arc<ChangeCallback>,
}

struct Active {
    backend: RecommendedWatcher,
    paths: Watched,
}

enum Signal {
    Paths(Vec<PathBuf>),
    Rescan,
}

impl FileWatcher {
    pub(crate) fn new(on_change: Box<ChangeCallback>) -> Arc<Self> {
        Arc::new(Self {
            active: Mutex::default(),
            workers: Arc::default(),
            on_change: on_change.into(),
        })
    }

    pub(crate) fn is_running(&self) -> bool {
        self.workers.load(Ordering::Acquire) != 0
    }

    fn start(&self) -> notify::Result<Active> {
        let paths = Watched::default();
        let (send, receive) = mpsc::sync_channel(MAX_PENDING);
        let overflow = Arc::new(AtomicBool::new(false));
        let sender_overflow = Arc::clone(&overflow);
        let backend =
            notify::recommended_watcher(move |event| forward(event, &send, &sender_overflow))?;
        let worker = WorkerCount::new(Arc::clone(&self.workers));
        let watches = Arc::clone(&paths);
        let on_change = Arc::clone(&self.on_change);
        let _job = thread::Builder::new()
            .name("editor-watch".into())
            .spawn(move || {
                let _worker = worker;
                run(&receive, &watches, &overflow, &*on_change);
            })
            .map_err(notify::Error::io)?;
        Ok(Active { backend, paths })
    }

    fn try_watch(&self, path: &Path) -> notify::Result<()> {
        let normalized = normalize(path).ok_or_else(notify::Error::path_not_found)?;
        let parent = normalized
            .parent()
            .ok_or_else(notify::Error::path_not_found)?;
        let mut active = self.active.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(active) = active.as_mut() {
            return active.watch(path, &normalized, parent);
        }
        let mut first = self.start()?;
        first.watch(path, &normalized, parent)?;
        *active = Some(first);
        Ok(())
    }
}

impl Watch for FileWatcher {
    fn watch(&self, path: &Path) {
        if let Err(error) = self.try_watch(path) {
            diagnostic(format_args!("cannot watch open editor document: {error}"));
        }
    }

    fn unwatch(&self, path: &Path) {
        let mut active = self.active.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(current) = active.as_mut()
            && current.unwatch(path)
        {
            // The worker may be waiting for the document lock. Closing its channel
            // lets it exit after that lock has been released by the caller.
            *active = None;
        }
    }
}

impl Active {
    fn watch(&mut self, path: &Path, normalized: &Path, parent: &Path) -> notify::Result<()> {
        let mut paths = self.paths.lock().unwrap_or_else(PoisonError::into_inner);
        if paths.contains_key(path) {
            return Ok(());
        }
        if !paths.values().any(|file| file.parent() == Some(parent)) {
            self.backend.watch(parent, RecursiveMode::NonRecursive)?;
        }
        let _prior = paths.insert(path.to_path_buf(), normalized.to_path_buf());
        Ok(())
    }

    fn unwatch(&mut self, path: &Path) -> bool {
        let mut paths = self.paths.lock().unwrap_or_else(PoisonError::into_inner);
        let removed = paths.remove(path);
        if let Some(parent) = removed.as_deref().and_then(Path::parent)
            && !paths.values().any(|file| file.parent() == Some(parent))
            && let Err(error) = self.backend.unwatch(parent)
        {
            diagnostic(format_args!(
                "cannot unwatch editor document directory: {error}"
            ));
        }
        paths.is_empty()
    }
}

fn forward(event: notify::Result<notify::Event>, send: &SyncSender<Signal>, overflow: &AtomicBool) {
    let signal = match event {
        Ok(event) if !event.need_rescan() => {
            if event.kind.is_access() {
                return;
            }
            Signal::Paths(event.paths)
        }
        _ => Signal::Rescan,
    };
    if let Err(mpsc::TrySendError::Full(_)) = send.try_send(signal) {
        overflow.store(true, Ordering::Release);
    }
}

fn run(
    receive: &Receiver<Signal>,
    watched: &Watched,
    overflow: &AtomicBool,
    callback: &ChangeCallback,
) {
    while let Ok(first) = receive.recv() {
        let mut paths = BTreeSet::new();
        let mut rescan = add_signal(first, &mut paths);
        let deadline = Instant::now() + DEBOUNCE;
        while let Some(delay) = deadline.checked_duration_since(Instant::now()) {
            match receive.recv_timeout(delay) {
                Ok(signal) => rescan |= add_signal(signal, &mut paths),
                Err(_) => break,
            }
        }
        rescan |= overflow.swap(false, Ordering::AcqRel);
        let paths: Vec<_> = watched
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .iter()
            .filter(|(_, normalized)| rescan || paths.contains(*normalized))
            .map(|(path, _)| path.clone())
            .collect();
        for path in paths {
            callback(&path);
        }
    }
}

fn add_signal(signal: Signal, paths: &mut BTreeSet<PathBuf>) -> bool {
    match signal {
        Signal::Paths(incoming) => {
            paths.extend(incoming.iter().filter_map(|path| normalize(path)));
            false
        }
        Signal::Rescan => true,
    }
}
