//! Watches registered files, their immediate parents and selected directories on macOS.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex, PoisonError, Weak};
use std::thread;
use std::time::Instant;

use kqueue::{Event, EventData, EventFilter, FilterFlag, Ident, Vnode, Watcher};
use krill_ide::editor::MAX_OPEN_DOCS;
use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};

use crate::editor::docs::Watch;
use crate::runtime::diagnostic;

use super::{Batch, ChangeCallback, DEBOUNCE, Key, MAX_TARGETS, WorkerCount, normalize};

const VNODE: EventFilter = EventFilter::EVFILT_VNODE;
const READ: EventFilter = EventFilter::EVFILT_READ;

type Slot = (Mutex<Option<Active>>, Condvar);

pub(crate) fn reserve_descriptors() {
    let target = u64::try_from(2 * (MAX_OPEN_DOCS + MAX_TARGETS)).unwrap_or_default() + 256;
    let limit = getrlimit(Resource::Nofile);
    let Some(current) = limit.current else {
        return;
    };
    if current >= target {
        return;
    }
    let desired = limit.maximum.map_or(target, |maximum| maximum.min(target));
    if desired > current
        && let Err(error) = setrlimit(
            Resource::Nofile,
            Rlimit {
                current: Some(desired),
                maximum: limit.maximum,
            },
        )
    {
        diagnostic(format_args!(
            "cannot raise the editor file descriptor limit: {error}"
        ));
    }
    if let Some(actual) = getrlimit(Resource::Nofile).current
        && actual < target
    {
        diagnostic(format_args!(
            "editor descriptor limit {actual} is below the requested {target}"
        ));
    }
}

pub(crate) struct FileWatcher {
    active: Arc<Slot>,
    workers: Arc<AtomicUsize>,
    callback: Arc<ChangeCallback>,
}

struct Active {
    wake: UnixStream,
    paths: BTreeMap<Key, usize>,
    requested: u64,
    applied: u64,
    failed: BTreeSet<Key>,
}

impl Active {
    fn notify(&mut self) {
        self.requested = self.requested.wrapping_add(1);
        let mut wake = &self.wake;
        drop(wake.write_all(&[1]));
    }
}

impl FileWatcher {
    pub(crate) fn new(callback: Box<ChangeCallback>) -> Arc<Self> {
        Arc::new(Self {
            active: Arc::default(),
            workers: Arc::default(),
            callback: callback.into(),
        })
    }

    pub(crate) fn is_running(&self) -> bool {
        self.workers.load(Ordering::Acquire) != 0
    }

    pub(crate) fn track(&self, key: &Key) -> io::Result<()> {
        let mut slot = lock(&self.active.0);
        let Some(active) = slot.as_mut() else {
            *slot = Some(self.start(key)?);
            return Ok(());
        };
        if let Some(count) = active.paths.get_mut(key) {
            *count += 1;
            if active.failed.contains(key) {
                active.notify();
            }
            return Ok(());
        }
        let limit = MAX_TARGETS + usize::from(key.is_document()) * MAX_OPEN_DOCS;
        if active.paths.len() >= limit {
            return Err(io::Error::other("watch target limit reached"));
        }
        let _added = active.paths.insert(key.clone(), 1);
        active.notify();
        Ok(())
    }

    pub(crate) fn release(&self, key: &Key) {
        let mut slot = lock(&self.active.0);
        if let Some(active) = slot.as_mut()
            && let Some(count) = active.paths.get_mut(key)
        {
            *count -= 1;
            if *count == 0 {
                let _removed = active.paths.remove(key);
                active.notify();
            }
        }
    }

    pub(crate) fn failed(&self, keys: &BTreeSet<Key>) -> Vec<Key> {
        let mut slot = lock(&self.active.0);
        if let Some(generation) = slot.as_ref().map(|active| active.requested) {
            slot = self
                .active
                .1
                .wait_while(slot, |active| {
                    active
                        .as_ref()
                        .is_some_and(|active| active.applied < generation)
                })
                .unwrap_or_else(PoisonError::into_inner);
        }
        keys.iter()
            .filter(|key| {
                slot.as_ref().is_none_or(|active| {
                    active.failed.contains(*key) || !active.paths.contains_key(*key)
                })
            })
            .cloned()
            .collect()
    }

    fn start(&self, key: &Key) -> io::Result<Active> {
        let (wake, read) = UnixStream::pair()?;
        wake.set_nonblocking(true)?;
        read.set_nonblocking(true)?;
        let mut watcher = Watcher::new()?;
        watcher.add_fd(read.as_raw_fd(), READ, FilterFlag::empty())?;
        let mut state = State {
            watcher,
            paths: BTreeMap::new(),
            physical: BTreeMap::new(),
            pending: Batch::default(),
        };
        state.register(key)?;
        state.watcher.watch()?;
        let callback = Arc::clone(&self.callback);
        let slot = Arc::downgrade(&self.active);
        let count = WorkerCount::new(Arc::clone(&self.workers));
        let _thread = thread::Builder::new()
            .name("editor-watch".into())
            .spawn(move || run(state, read, &slot, &*callback, count))?;
        Ok(Active {
            wake,
            paths: BTreeMap::from([(key.clone(), 1)]),
            requested: 0,
            applied: 0,
            failed: BTreeSet::new(),
        })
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

struct State {
    watcher: Watcher,
    paths: BTreeMap<Key, PathBuf>,
    physical: BTreeMap<PathBuf, Physical>,
    pending: Batch,
}

struct Physical {
    refs: usize,
    identity: Option<(u64, u64)>,
    /// Status change time last seen, to tell real attribute changes from access-time updates.
    changed: Option<(i64, i64)>,
}

impl State {
    fn register(&mut self, key: &Key) -> io::Result<()> {
        let normalized = if key.is_directory() {
            key.path.canonicalize()?
        } else {
            normalize(&key.path).ok_or(io::ErrorKind::NotFound)?
        };
        let parent = normalized.parent();
        if let Some(parent) = parent {
            self.retain(parent, true)?;
        }
        if let Err(error) = self.retain(&normalized, key.is_directory()) {
            if let Some(parent) = parent {
                self.release(parent);
            }
            return Err(error);
        }
        let _old = self.paths.insert(key.clone(), normalized);
        Ok(())
    }

    fn retain(&mut self, path: &Path, required: bool) -> io::Result<()> {
        if let Some(physical) = self.physical.get_mut(path) {
            physical.refs += 1;
            return Ok(());
        }
        let identity = identity(path)?;
        if required && identity.is_none() {
            return Err(io::ErrorKind::NotFound.into());
        }
        // Stamped before arming, so a change landing in between is not taken for a read.
        let changed = status_time(path);
        if identity.is_some() {
            add(&mut self.watcher, path)?;
        }
        let physical = Physical {
            refs: 1,
            identity,
            changed,
        };
        let _old = self.physical.insert(path.to_path_buf(), physical);
        Ok(())
    }

    /// Whether an attribute event on `path` only moved its access time.
    ///
    /// Reading a file through `mmap` updates its access time on every read,
    /// which kqueue reports as `NOTE_ATTRIB`. Git maps `.git/index` on every
    /// status, so without this check each status read would report a change.
    fn only_accessed(&mut self, path: &Path) -> bool {
        let Some(physical) = self.physical.get_mut(path) else {
            return false;
        };
        let now = status_time(path);
        let same = now.is_some() && now == physical.changed;
        physical.changed = now;
        same
    }

    fn release(&mut self, path: &Path) {
        if let Some(physical) = self.physical.get_mut(path) {
            physical.refs -= 1;
            if physical.refs == 0 {
                let _old = self.physical.remove(path);
                drop(self.watcher.remove_filename(path, VNODE));
            }
        }
    }

    fn remove(&mut self, key: &Key) {
        if let Some(path) = self.paths.remove(key) {
            self.release(&path);
            if let Some(parent) = path.parent() {
                self.release(parent);
            }
            let _removed = self.pending.changed.remove(key);
        }
    }

    fn changed(&mut self, path: &Path) {
        let (mut rearm, lost) = refresh(&mut self.watcher, &mut self.physical, path);
        self.pending.lost |= lost;
        for (key, watched) in &self.paths {
            if watched == path {
                self.pending.push(key);
                continue;
            }
            if watched.parent() != Some(path) {
                continue;
            }
            let (changed, lost) = refresh(&mut self.watcher, &mut self.physical, watched);
            self.pending.lost |= lost;
            rearm |= changed;
            if changed {
                self.pending.push(key);
            }
        }
        if rearm && self.watcher.watch().is_err() {
            self.pending.lost = true;
        }
    }

    fn synchronize(&mut self, desired: &BTreeSet<Key>) -> BTreeSet<Key> {
        let obsolete: Vec<_> = self
            .paths
            .keys()
            .filter(|key| !desired.contains(*key))
            .cloned()
            .collect();
        for key in obsolete {
            self.remove(&key);
        }
        let mut failed = BTreeSet::new();
        let mut added = false;
        for key in desired {
            if self.paths.contains_key(key) {
                continue;
            }
            if self.register(key).is_err() {
                let _added = failed.insert(key.clone());
                continue;
            }
            added = true;
            if key.is_document() {
                self.pending.push(key);
            }
        }
        if added && self.watcher.watch().is_err() {
            failed.extend(desired.iter().cloned());
        }
        failed
    }
}

fn run(
    mut state: State,
    mut read: UnixStream,
    slot: &Weak<Slot>,
    callback: &ChangeCallback,
    _count: WorkerCount,
) {
    let mut deadline = None;
    loop {
        let wait = deadline.map(|end: Instant| end.saturating_duration_since(Instant::now()));
        if let Some(event) = state.watcher.poll_forever(wait)
            && !process(event, &mut state, &mut read, slot)
        {
            return;
        }
        if deadline.is_some_and(|end| Instant::now() >= end) {
            deadline = None;
            callback(std::mem::take(&mut state.pending));
        }
        if deadline.is_none() && state.pending.dirty() {
            deadline = Some(Instant::now() + DEBOUNCE);
        }
    }
}

fn process(event: Event, state: &mut State, read: &mut UnixStream, slot: &Weak<Slot>) -> bool {
    match (event.ident, event.data) {
        (Ident::Fd(fd), _) if fd == read.as_raw_fd() => return drain(read) && apply(state, slot),
        (Ident::Filename(_, name), EventData::Vnode(Vnode::Attrib))
            if state.only_accessed(Path::new(&name)) => {}
        (Ident::Filename(_, name), EventData::Vnode(_)) => {
            let path = Path::new(&name);
            if let Some(physical) = state.physical.get_mut(path) {
                physical.changed = status_time(path);
            }
            state.changed(path);
        }
        (_, EventData::Error(_)) => state.pending.lost = true,
        _ => {}
    }
    true
}

fn apply(state: &mut State, slot: &Weak<Slot>) -> bool {
    let Some(slot) = slot.upgrade() else {
        return false;
    };
    let (desired, generation) = {
        let mut active = lock(&slot.0);
        let Some(current) = active.as_ref() else {
            return false;
        };
        if current.paths.is_empty() {
            let _old = active.take();
            slot.1.notify_all();
            return false;
        }
        (current.paths.keys().cloned().collect(), current.requested)
    };
    let failed = state.synchronize(&desired);
    let mut active = lock(&slot.0);
    if let Some(active) = active.as_mut() {
        state.pending.lost |= !failed.is_empty() && failed != active.failed;
        active.failed = failed;
        active.applied = generation;
        slot.1.notify_all();
    }
    true
}

fn lock<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn drain(read: &mut UnixStream) -> bool {
    let mut bytes = [0; 128];
    loop {
        match read.read(&mut bytes) {
            Ok(0) => return false,
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return error.kind() == io::ErrorKind::WouldBlock,
        }
    }
}

/// Returns the status change time of `path`, which reads do not move.
fn status_time(path: &Path) -> Option<(i64, i64)> {
    fs::symlink_metadata(path)
        .ok()
        .map(|metadata| (metadata.ctime(), metadata.ctime_nsec()))
}

fn identity(path: &Path) -> io::Result<Option<(u64, u64)>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() || metadata.is_dir() => {
            Ok(Some((metadata.dev(), metadata.ino())))
        }
        Ok(_) => Ok(None),
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            Ok(None)
        }
        Err(error) => Err(error),
    }
}

fn refresh(
    watcher: &mut Watcher,
    physical: &mut BTreeMap<PathBuf, Physical>,
    path: &Path,
) -> (bool, bool) {
    let Some(file) = physical.get_mut(path) else {
        return (false, false);
    };
    let Ok(identity) = identity(path) else {
        return (false, true);
    };
    if identity == file.identity {
        return (false, false);
    }
    if file.identity.take().is_some() {
        drop(watcher.remove_filename(path, VNODE));
    }
    file.changed = status_time(path);
    if identity.is_some() && add(watcher, path).is_err() {
        return (true, true);
    }
    file.identity = identity;
    (true, false)
}

fn add(watcher: &mut Watcher, path: &Path) -> io::Result<()> {
    watcher.add_filename(
        path,
        VNODE,
        FilterFlag::NOTE_DELETE
            | FilterFlag::NOTE_WRITE
            | FilterFlag::NOTE_EXTEND
            | FilterFlag::NOTE_ATTRIB
            | FilterFlag::NOTE_LINK
            | FilterFlag::NOTE_RENAME
            | FilterFlag::NOTE_REVOKE,
    )
}
