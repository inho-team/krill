//! Watches only registered files and their immediate parents on macOS.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::unix::fs::MetadataExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::{Arc, Mutex, PoisonError, Weak};
use std::thread;
use std::time::{Duration, Instant};

use kqueue::{Event, EventData, EventFilter, FilterFlag, Ident, Watcher};
use krill_core::editor::MAX_OPEN_DOCS;
use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};

use crate::editor::docs::Watch;
use crate::runtime::diagnostic;

use super::{ChangeCallback, DEBOUNCE, WorkerCount, normalize};

const VNODE: EventFilter = EventFilter::EVFILT_VNODE;
const READ: EventFilter = EventFilter::EVFILT_READ;

type Slot = Mutex<Option<Active>>;

pub(crate) fn reserve_descriptors() {
    let target = u64::try_from(2 * MAX_OPEN_DOCS).unwrap_or_default() + 256;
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
    commands: Sender<Command>,
    wake: UnixStream,
    paths: BTreeSet<PathBuf>,
}

enum Command {
    Add(PathBuf),
    Remove(PathBuf),
}

impl Active {
    fn send(&self, command: Command) -> io::Result<()> {
        self.commands
            .send(command)
            .map_err(|_| io::ErrorKind::BrokenPipe)?;
        let mut wake = &self.wake;
        match wake.write_all(&[1]) {
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => Ok(()),
            result => result,
        }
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

    fn try_watch(&self, path: &Path) -> io::Result<()> {
        let mut slot = self.active.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(active) = slot.as_mut() {
            if active.paths.contains(path) {
                return Ok(());
            }
            active.send(Command::Add(path.to_path_buf()))?;
            let _added = active.paths.insert(path.to_path_buf());
        } else {
            *slot = Some(self.start(path)?);
        }
        Ok(())
    }

    fn start(&self, path: &Path) -> io::Result<Active> {
        let (wake, read) = UnixStream::pair()?;
        wake.set_nonblocking(true)?;
        read.set_nonblocking(true)?;
        let (send, receive) = mpsc::channel();
        let mut watcher = Watcher::new()?;
        watcher.add_fd(read.as_raw_fd(), READ, FilterFlag::empty())?;
        let mut state = State {
            watcher,
            paths: BTreeMap::new(),
            pending: BTreeSet::new(),
        };
        state.register(path)?;
        let callback = Arc::clone(&self.callback);
        let slot = Arc::downgrade(&self.active);
        let count = WorkerCount::new(Arc::clone(&self.workers));
        let _thread = thread::Builder::new()
            .name("editor-watch".into())
            .spawn(move || {
                run(state, read, &receive, &slot, &*callback, count);
            })?;
        Ok(Active {
            commands: send,
            wake,
            paths: BTreeSet::from([path.to_path_buf()]),
        })
    }
}

impl Watch for FileWatcher {
    fn watch(&self, path: &Path) {
        if let Err(error) = self.try_watch(path) {
            diagnostic(format_args!(
                "skipping editor file watch for {}: {error}",
                path.display()
            ));
        }
    }

    fn unwatch(&self, path: &Path) {
        let mut slot = self.active.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(active) = slot.as_mut()
            && active.paths.remove(path)
            && let Err(error) = active.send(Command::Remove(path.to_path_buf()))
        {
            diagnostic(format_args!("cannot remove editor file watch: {error}"));
        }
    }
}

struct State {
    watcher: Watcher,
    paths: BTreeMap<PathBuf, WatchedFile>,
    pending: BTreeSet<PathBuf>,
}

struct WatchedFile {
    normalized: PathBuf,
    identity: Option<(u64, u64)>,
}

impl State {
    fn register(&mut self, path: &Path) -> io::Result<()> {
        let normalized = normalize(path).ok_or(io::ErrorKind::NotFound)?;
        let parent = normalized.parent().ok_or(io::ErrorKind::NotFound)?;
        let new_parent = !self
            .paths
            .values()
            .any(|file| file.normalized.parent() == Some(parent));
        if new_parent {
            add(&mut self.watcher, parent)?;
        }
        let mut file = WatchedFile {
            normalized,
            identity: None,
        };
        let result = refresh(&mut self.watcher, &mut file).and_then(|_| self.watcher.watch());
        if result.is_ok() {
            let _prior = self.paths.insert(path.to_path_buf(), file);
        } else {
            if new_parent && let Some(parent) = file.normalized.parent() {
                let _removed = self.watcher.remove_filename(parent, VNODE);
            }
            let _removed = self.watcher.remove_filename(&file.normalized, VNODE);
        }
        result
    }

    fn remove(&mut self, path: &Path) {
        let Some(file) = self.paths.remove(path) else {
            return;
        };
        let _removed = self.watcher.remove_filename(&file.normalized, VNODE);
        let _obsolete = self.pending.remove(path);
        if let Some(parent) = file.normalized.parent()
            && !self
                .paths
                .values()
                .any(|file| file.normalized.parent() == Some(parent))
        {
            let _removed = self.watcher.remove_filename(parent, VNODE);
        }
    }

    fn event(&mut self, event: Event) {
        match (event.ident, event.data) {
            (Ident::Filename(_, name), EventData::Vnode(_)) => self.changed(Path::new(&name)),
            (_, EventData::Error(error)) => {
                diagnostic(format_args!("editor kqueue event failed: {error}"));
            }
            _ => {}
        }
    }

    fn changed(&mut self, target: &Path) {
        let mut rearmed = false;
        for (path, file) in self.paths.iter_mut().filter(|(_, file)| {
            file.normalized == target || file.normalized.parent() == Some(target)
        }) {
            let Ok(changed) =
                refresh(&mut self.watcher, file).inspect_err(|error| skipped(path, error))
            else {
                continue;
            };
            rearmed |= changed;
            if changed || file.normalized == target {
                let _added = self.pending.insert(path.clone());
            }
        }
        if rearmed && let Err(error) = self.watcher.watch() {
            diagnostic(format_args!("cannot rearm editor file watches: {error}"));
        }
    }

    fn commands(&mut self, receive: &Receiver<Command>) {
        for command in receive.try_iter() {
            match command {
                Command::Add(path) => self.register_queued(path),
                Command::Remove(path) => self.remove(&path),
            }
        }
    }

    fn register_queued(&mut self, path: PathBuf) {
        if let Err(error) = self.register(&path) {
            skipped(&path, &error);
        } else {
            let _added = self.pending.insert(path);
        }
    }

    fn next(
        &mut self,
        read: &mut UnixStream,
        receive: &Receiver<Command>,
        delay: Option<Duration>,
    ) -> Activity {
        let Some(event) = self.watcher.poll_forever(delay) else {
            return Activity::File;
        };
        if !matches!(event.ident, Ident::Fd(fd) if fd == read.as_raw_fd()) {
            self.event(event);
            return Activity::File;
        }
        if !drain(read) {
            return Activity::Closed;
        }
        self.commands(receive);
        Activity::Command
    }
}

#[derive(PartialEq)]
enum Activity {
    File,
    Command,
    Closed,
}

fn run(
    state: State,
    mut read: UnixStream,
    receive: &Receiver<Command>,
    slot: &Weak<Slot>,
    callback: &ChangeCallback,
    count: WorkerCount,
) {
    let mut state = Some(state);
    let mut count = Some(count);
    let mut deadline = None;
    while let Some(current) = state.as_mut() {
        let delay = deadline.map(|end: Instant| end.saturating_duration_since(Instant::now()));
        let activity = current.next(&mut read, receive, delay);
        if activity == Activity::Closed {
            return;
        }
        if deadline.is_some_and(|end| Instant::now() >= end) {
            deadline = None;
            for path in std::mem::take(&mut current.pending) {
                callback(&path);
            }
        }
        if deadline.is_none() && !current.pending.is_empty() {
            deadline = Some(Instant::now() + DEBOUNCE);
        }
        if activity == Activity::Command && stop_if_empty(slot, &mut state, &mut count) {
            return;
        }
    }
}

fn stop_if_empty(
    slot: &Weak<Slot>,
    state: &mut Option<State>,
    count: &mut Option<WorkerCount>,
) -> bool {
    let Some(active) = slot.upgrade() else {
        return true;
    };
    let mut active = active.lock().unwrap_or_else(PoisonError::into_inner);
    if active.as_ref().is_some_and(|item| !item.paths.is_empty()) {
        return false;
    }
    // Close the queue before another opener is allowed to start a worker.
    drop(state.take());
    drop(count.take());
    *active = None;
    true
}

fn skipped(path: &Path, error: &io::Error) {
    diagnostic(format_args!(
        "skipping editor file watch for {}: {error}",
        path.display()
    ));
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

fn refresh(watcher: &mut Watcher, file: &mut WatchedFile) -> io::Result<bool> {
    let identity = match fs::symlink_metadata(&file.normalized) {
        Ok(metadata) if metadata.is_file() => Some((metadata.dev(), metadata.ino())),
        Ok(_) => None,
        Err(error) if error.kind() == io::ErrorKind::NotFound => None,
        Err(error) => return Err(error),
    };
    if identity == file.identity {
        return Ok(false);
    }
    if file.identity.take().is_some() {
        let _removed = watcher.remove_filename(&file.normalized, VNODE);
    }
    if identity.is_some() {
        add(watcher, &file.normalized)?;
    }
    file.identity = identity;
    Ok(true)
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
