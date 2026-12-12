//! Native notifications scoped to registered paths on Linux and Windows.

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::Instant;

use krill_ide::editor::MAX_OPEN_DOCS;
use notify::{RecommendedWatcher, RecursiveMode, Watcher};

use crate::editor::docs::Watch;
use crate::runtime::diagnostic;

use super::{
    Batch, ChangeCallback, DEBOUNCE, Key, MAX_PENDING, MAX_TARGETS, WorkerCount, normalize,
};

type Watched = Arc<Mutex<Paths>>;

pub(crate) struct FileWatcher {
    active: Mutex<Option<Active>>,
    workers: Arc<AtomicUsize>,
    on_change: Arc<ChangeCallback>,
}

#[derive(Default)]
struct Paths {
    targets: BTreeMap<Key, Target>,
    counts: BTreeMap<PathBuf, usize>,
}

struct Active {
    backend: RecommendedWatcher,
    paths: Watched,
}

struct Target {
    absolute: PathBuf,
    count: usize,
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

    fn start(&self, key: &Key) -> io::Result<Active> {
        let paths = Watched::default();
        let (send, receive) = mpsc::sync_channel(MAX_PENDING);
        let overflow = Arc::new(AtomicBool::new(false));
        let sender_overflow = Arc::clone(&overflow);
        let backend =
            notify::recommended_watcher(move |event| forward(event, &send, &sender_overflow))
                .map_err(io::Error::other)?;
        let mut active = Active { backend, paths };
        active.track(key)?;
        let worker = WorkerCount::new(Arc::clone(&self.workers));
        let watches = Arc::clone(&active.paths);
        let on_change = Arc::clone(&self.on_change);
        let _job = thread::Builder::new()
            .name("editor-watch".into())
            .spawn(move || {
                let _worker = worker;
                run(&receive, &watches, &overflow, &*on_change);
            })?;
        Ok(active)
    }

    pub(crate) fn track(&self, key: &Key) -> io::Result<()> {
        let mut active = lock(&self.active);
        if let Some(active) = active.as_mut() {
            return active.track(key);
        }
        *active = Some(self.start(key)?);
        Ok(())
    }

    pub(crate) fn release(&self, key: &Key) {
        let mut active = lock(&self.active);
        if let Some(current) = active.as_mut()
            && current.release(key)
        {
            // Closing the channel lets the worker exit after any document callback returns.
            *active = None;
        }
    }

    pub(crate) fn failed(&self, keys: &BTreeSet<Key>) -> Vec<Key> {
        let active = lock(&self.active);
        let paths = active.as_ref().map(|active| lock(&active.paths));
        keys.iter()
            .filter(|key| {
                paths
                    .as_ref()
                    .is_none_or(|paths| !paths.targets.contains_key(*key))
            })
            .cloned()
            .collect()
    }
}

impl Watch for FileWatcher {
    fn watch(&self, path: &Path) {
        if let Err(error) = self.track(&Key::document(path)) {
            diagnostic(format_args!("cannot watch editor file: {error}"));
        }
    }

    fn unwatch(&self, path: &Path) {
        self.release(&Key::document(path));
    }
}

impl Active {
    fn track(&mut self, key: &Key) -> io::Result<()> {
        let mut paths = lock(&self.paths);
        if let Some(target) = paths.targets.get_mut(key) {
            target.count += 1;
            return Ok(());
        }
        let limit = MAX_TARGETS + usize::from(key.is_document()) * MAX_OPEN_DOCS;
        if paths.targets.len() >= limit {
            return Err(io::Error::other("watch target limit reached"));
        }
        let absolute = if key.is_directory() {
            key.path.canonicalize()?
        } else {
            normalize(&key.path).ok_or(io::ErrorKind::NotFound)?
        };
        let directory = watch_dir(key, &absolute).ok_or(io::ErrorKind::NotFound)?;
        if let Some(count) = paths.counts.get_mut(directory) {
            *count += 1;
        } else {
            self.backend
                .watch(directory, RecursiveMode::NonRecursive)
                .map_err(io::Error::other)?;
            let _old = paths.counts.insert(directory.to_path_buf(), 1);
        }
        let _old = paths
            .targets
            .insert(key.clone(), Target { absolute, count: 1 });
        Ok(())
    }

    fn release(&mut self, key: &Key) -> bool {
        let mut paths = lock(&self.paths);
        let remove = paths.targets.get_mut(key).is_some_and(|target| {
            target.count -= 1;
            target.count == 0
        });
        if remove
            && let Some(target) = paths.targets.remove(key)
            && let Some(directory) = watch_dir(key, &target.absolute)
            && let Some(count) = paths.counts.get_mut(directory)
        {
            *count -= 1;
            if *count == 0 {
                let _old = paths.counts.remove(directory);
                drop(self.backend.unwatch(directory));
            }
        }
        paths.targets.is_empty()
    }
}

fn watch_dir<'a>(key: &Key, absolute: &'a Path) -> Option<&'a Path> {
    if key.is_directory() {
        Some(absolute)
    } else {
        absolute.parent()
    }
}

fn forward(event: notify::Result<notify::Event>, send: &SyncSender<Signal>, overflow: &AtomicBool) {
    let signal = match event {
        Ok(event) if !event.need_rescan() => {
            if event.kind.is_access() {
                return;
            }
            if event.paths.len() <= MAX_PENDING {
                Signal::Paths(event.paths)
            } else {
                Signal::Rescan
            }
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
        let mut lost = add_signal(first, &mut paths);
        let deadline = Instant::now() + DEBOUNCE;
        while let Some(delay) = deadline.checked_duration_since(Instant::now()) {
            match receive.recv_timeout(delay) {
                Ok(signal) => lost |= add_signal(signal, &mut paths),
                Err(_) => break,
            }
        }
        let mut batch = Batch {
            changed: BTreeSet::new(),
            lost: lost || overflow.swap(false, Ordering::AcqRel),
        };
        for (key, target) in &lock(watched).targets {
            if paths.contains(&target.absolute)
                || key.is_directory()
                    && paths
                        .iter()
                        .any(|path| path.parent() == Some(target.absolute.as_path()))
            {
                batch.push(key);
            }
        }
        if batch.dirty() {
            callback(batch);
        }
    }
}

fn add_signal(signal: Signal, paths: &mut BTreeSet<PathBuf>) -> bool {
    let Signal::Paths(incoming) = signal else {
        return true;
    };
    for path in incoming {
        let path = normalize(&path).unwrap_or(path);
        if paths.len() == MAX_PENDING && !paths.contains(&path) {
            return true;
        }
        let _added = paths.insert(path);
    }
    false
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
