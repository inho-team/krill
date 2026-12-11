// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime/holder_log.rs, Apache-2.0.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_core::platform::ExitInfo;
use krill_protocol::holder::{CoreHello, HolderWelcome, InputResult, Msg, Reader, VERSION, encode};

use crate::platform::{Stream, endpoint_identity};

use super::{RuntimeError, Shared, TermId, diagnostic};

pub(super) const WAIT: Duration = Duration::from_secs(5);
pub(super) type InputCallback = Box<dyn FnOnce(Result<InputResult, RuntimeError>) + Send>;

pub(super) struct Link {
    pub(super) path: PathBuf,
    pub(super) pid: u32,
    pub(super) build: String,
    draining: AtomicBool,
    closed: AtomicBool,
    writer: Mutex<Stream>,
    closer: Stream,
    input_receipts: bool,
    next_input: AtomicU64,
    input_pending: Mutex<BTreeMap<u64, InputCallback>>,
}

impl Link {
    #[cfg(all(test, unix))]
    pub(super) fn test_pair(path: PathBuf) -> io::Result<(Arc<Self>, Stream)> {
        let (writer, peer) = Stream::pair()?;
        Ok((
            Arc::new(Self {
                path,
                pid: 1,
                build: String::new(),
                draining: AtomicBool::new(false),
                closed: AtomicBool::new(false),
                closer: writer.try_clone()?,
                writer: Mutex::new(writer),
                input_receipts: false,
                next_input: AtomicU64::new(0),
                input_pending: Mutex::default(),
            }),
            peer,
        ))
    }

    pub(super) fn draining(&self) -> bool {
        self.draining.load(Ordering::Relaxed)
    }

    pub(super) fn closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }

    pub(super) fn drain(&self) -> Result<(), RuntimeError> {
        self.draining.store(true, Ordering::Relaxed);
        self.send(&Msg::Drain)
    }

    pub(super) fn send(&self, msg: &Msg) -> Result<(), RuntimeError> {
        let frame = encode(msg)?;
        self.write(&frame)
    }

    pub(super) fn write(&self, frame: &[u8]) -> Result<(), RuntimeError> {
        let mut stream = self.writer.lock().unwrap_or_else(PoisonError::into_inner);
        self.write_locked(&mut stream, frame)
    }

    pub(super) fn send_ordered(
        &self,
        prepare: impl FnOnce() -> Result<Vec<Msg>, RuntimeError>,
    ) -> Result<(), RuntimeError> {
        self.with_writer(|send| send(prepare()?))
    }

    pub(super) fn with_writer<T>(
        &self,
        operation: impl FnOnce(
            &mut dyn FnMut(Vec<Msg>) -> Result<(), RuntimeError>,
        ) -> Result<T, RuntimeError>,
    ) -> Result<T, RuntimeError> {
        let mut stream = self.writer.lock().unwrap_or_else(PoisonError::into_inner);
        operation(&mut |messages| {
            for message in messages {
                self.write_locked(&mut stream, &encode(&message)?)?;
            }
            Ok(())
        })
    }

    fn write_locked(&self, stream: &mut Stream, frame: &[u8]) -> Result<(), RuntimeError> {
        if self.closed() {
            return Err(RuntimeError::Disconnected);
        }
        if let Err(error) = stream.write_all(frame) {
            self.close();
            return Err(error.into());
        }
        Ok(())
    }

    pub(super) fn close(&self) {
        if !self.closed.swap(true, Ordering::AcqRel) {
            drop(self.closer.shutdown(Shutdown::Both));
            let pending = std::mem::take(
                &mut *self
                    .input_pending
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner),
            );
            for complete in pending.into_values() {
                complete(Err(RuntimeError::InputUnconfirmed));
            }
        }
    }

    pub(super) fn track_input(
        &self,
        callback: &mut Option<InputCallback>,
        control: bool,
    ) -> Result<Option<u64>, RuntimeError> {
        if !self.input_receipts {
            return Err(RuntimeError::Protocol(
                "this holder does not support input receipts",
            ));
        }
        let mut pending = self
            .input_pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if self.closed() {
            return Err(RuntimeError::Disconnected);
        }
        let limit = if control { 128 } else { 120 };
        if pending.len() >= limit {
            return Ok(None);
        }
        let request = self.next_input.fetch_add(1, Ordering::Relaxed);
        if let Some(callback) = callback.take() {
            let _old = pending.insert(request, callback);
        }
        Ok(Some(request))
    }

    pub(super) fn finish_input(&self, request: u64, result: Result<InputResult, RuntimeError>) {
        let callback = self
            .input_pending
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .remove(&request);
        if let Some(callback) = callback {
            callback(result);
        }
    }
}

pub(super) struct Worker(JoinHandle<()>);

impl Worker {
    pub(super) fn start(connected: Connected, shared: &Arc<Shared>) -> io::Result<Self> {
        let link = Arc::clone(&connected.link);
        let owner = Arc::clone(shared);
        match thread::Builder::new()
            .name("core-holder-reader".into())
            .spawn(move || {
                connected.serve(&owner);
            }) {
            Ok(thread) => Ok(Self(thread)),
            Err(error) => {
                link.close();
                let _retry = shared.disconnected(&link);
                Err(error)
            }
        }
    }

    pub(super) fn finished(&self) -> bool {
        self.0.is_finished()
    }

    pub(super) fn join(self) {
        drop(self.0.join());
    }
}

fn set_deadline(stream: &Stream, deadline: Instant) -> io::Result<()> {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    stream.set_read_timeout(Some(remaining))
}

struct SocketReader {
    stream: Stream,
    reader: Reader,
}

impl SocketReader {
    fn recv(&mut self, deadline: Option<Instant>) -> Result<Option<Msg>, RuntimeError> {
        let mut bytes = [0; 8192];
        loop {
            if let Some(msg) = self.reader.next()? {
                return Ok(Some(msg));
            }
            if let Some(deadline) = deadline {
                set_deadline(&self.stream, deadline)?;
            }
            match self.stream.read(&mut bytes) {
                Ok(0) => return Ok(None),
                Ok(count) => self.reader.push(bytes.get(..count).unwrap_or_default()),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => return Err(error.into()),
            }
        }
    }

    fn read_live(&mut self, shared: &Shared, link: &Link) {
        loop {
            match self.recv(None) {
                Ok(Some(Msg::Goodbye) | None) => break,
                Ok(Some(Msg::InputReceipt { request, result })) => {
                    link.finish_input(request, Ok(result));
                }
                Ok(Some(msg)) => shared.receive(link, msg),
                Err(error) => {
                    diagnostic(format_args!("holder {} disconnected: {error}", link.pid));
                    break;
                }
            }
        }
    }
}

pub(super) struct Replay {
    pub(super) welcome: HolderWelcome,
    pub(super) tails: BTreeMap<TermId, (u64, Vec<u8>)>,
    pub(super) statuses: BTreeMap<TermId, Vec<u8>>,
    pub(super) exits: BTreeMap<TermId, ExitInfo>,
}

impl Replay {
    fn read(
        welcome: HolderWelcome,
        input: &mut SocketReader,
        deadline: Instant,
    ) -> Result<Self, RuntimeError> {
        let mut replay = Self {
            welcome,
            tails: BTreeMap::new(),
            statuses: BTreeMap::new(),
            exits: BTreeMap::new(),
        };
        let ids: BTreeSet<_> = replay
            .welcome
            .terms
            .iter()
            .map(|term| TermId(term.term))
            .collect();
        if ids.len() != replay.welcome.terms.len() || ids.contains(&TermId(0)) {
            return Err(RuntimeError::Protocol("invalid terminal inventory"));
        }
        while replay.tails.len() < ids.len() {
            let id = replay.push(input.recv(Some(deadline))?)?;
            if !ids.contains(&id) {
                return Err(RuntimeError::Protocol("replay for an unknown terminal"));
            }
        }
        Ok(replay)
    }

    fn push(&mut self, msg: Option<Msg>) -> Result<TermId, RuntimeError> {
        match msg {
            Some(Msg::Tail {
                term,
                offset,
                bytes,
            }) => {
                let id = TermId(term);
                if offset.checked_add(bytes.len() as u64).is_none()
                    || self.tails.insert(id, (offset, bytes)).is_some()
                {
                    return Err(RuntimeError::Protocol("invalid replay tail"));
                }
                Ok(id)
            }
            Some(Msg::Status { term, report }) => {
                let _previous = self.statuses.insert(TermId(term), report);
                Ok(TermId(term))
            }
            Some(Msg::Exited { term, code, signal }) => {
                let _previous = self.exits.insert(TermId(term), ExitInfo { code, signal });
                Ok(TermId(term))
            }
            None | Some(Msg::Goodbye) => Err(RuntimeError::Disconnected),
            _ => Err(RuntimeError::Protocol("unexpected holder replay message")),
        }
    }
}

fn scan_socket(path: &Path) -> io::Result<Option<Stream>> {
    let identity = match endpoint_identity(path) {
        Ok(identity) => identity,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    if identity.2 {
        // A leftover ordinary file cannot be a listener, even on systems
        // that return ENOTSOCK instead of connection refusal for this path.
        return remove_stale(path, identity);
    }
    let start = Instant::now();
    for _ in 0..2 {
        match Stream::connect(path) {
            Ok(stream) => return Ok(Some(stream)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => {}
            Err(error) => return Err(error),
        }
        thread::sleep(Duration::from_millis(100));
    }
    match Stream::connect(path) {
        Ok(stream) => Ok(Some(stream)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error)
            if error.kind() == io::ErrorKind::ConnectionRefused
                && start.elapsed() <= Duration::from_secs(1) =>
        {
            remove_stale(path, identity)
        }
        Err(error) => Err(error),
    }
}

fn remove_stale(path: &Path, identity: (u64, u64, bool)) -> io::Result<Option<Stream>> {
    match endpoint_identity(path) {
        Ok(current) if current == identity => match fs::remove_file(path) {
            Ok(()) => Ok(None),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        },
        Ok(_) => Err(io::ErrorKind::ConnectionRefused.into()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

pub(super) fn scan(
    path: &Path,
    shared: &Arc<Shared>,
    next_id_before_adoption: u32,
) -> Result<Option<Worker>, RuntimeError> {
    let Some(stream) = scan_socket(path)? else {
        return Ok(None);
    };
    match adopt(
        path.to_owned(),
        stream,
        shared,
        Instant::now() + WAIT,
        next_id_before_adoption,
    ) {
        Ok(connected) => Ok(Some(Worker::start(connected, shared)?)),
        Err(RuntimeError::Disconnected) if !path.exists() => Ok(None),
        Err(error) => Err(error),
    }
}

pub(super) struct Connected {
    pub(super) link: Arc<Link>,
    input: SocketReader,
}

impl Connected {
    fn serve(mut self, shared: &Shared) {
        loop {
            self.input.read_live(shared, &self.link);
            self.link.close();
            if !shared.disconnected(&self.link) {
                return;
            }
            let path = self.link.path.clone();
            drop(self);
            let Some(connected) = recover(&path, shared) else {
                shared.lost(&path);
                return;
            };
            self = connected;
        }
    }
}

fn recover(path: &Path, shared: &Shared) -> Option<Connected> {
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut delay = Duration::from_millis(200);
    loop {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || !shared.wait_for_reconnect(path, delay.min(remaining)) {
            return None;
        }
        delay = (delay * 2).min(Duration::from_secs(2));
        if Instant::now() >= deadline {
            return None;
        }
        match recover_once(path, shared, deadline) {
            Ok(Some(connected)) => return Some(connected),
            Ok(None) => {
                if shared.retry_missing_spawn(path) {
                    return None;
                }
            }
            Err(RuntimeError::Io(error)) if error.kind() == io::ErrorKind::ConnectionRefused => {}
            Err(error) => diagnostic(format_args!(
                "cannot reconnect holder {}: {error}",
                path.display()
            )),
        }
    }
}

fn recover_once(
    path: &Path,
    shared: &Shared,
    deadline: Instant,
) -> Result<Option<Connected>, RuntimeError> {
    let stream = match Stream::connect(path) {
        Ok(stream) => stream,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    };
    let next_id = shared.lock().saved.next_id;
    adopt(
        path.to_owned(),
        stream,
        shared,
        deadline.min(Instant::now() + WAIT),
        next_id,
    )
    .map(Some)
}

pub(super) fn adopt(
    path: PathBuf,
    mut stream: Stream,
    shared: &Shared,
    deadline: Instant,
    next_id_before_adoption: u32,
) -> Result<Connected, RuntimeError> {
    let hello = Msg::Hello(CoreHello {
        version: VERSION,
        build_id: shared.build.clone(),
        generation: shared.lock().saved.generation,
    });
    let remaining = deadline.saturating_duration_since(Instant::now());
    if remaining.is_zero() {
        return Err(io::Error::from(io::ErrorKind::TimedOut).into());
    }
    stream.set_write_timeout(Some(remaining))?;
    stream.write_all(&encode(&hello)?)?;
    let mut input = SocketReader {
        stream,
        reader: Reader::new(),
    };
    let welcome = match input.recv(Some(deadline))? {
        Some(Msg::Welcome(welcome)) if welcome.version == VERSION => welcome,
        Some(Msg::Goodbye) | None => return Err(RuntimeError::Disconnected),
        _ => return Err(RuntimeError::Protocol("invalid holder welcome")),
    };
    let replay = Replay::read(welcome, &mut input, deadline)?;
    input.stream.set_read_timeout(None)?;
    let link = Arc::new(Link {
        path,
        pid: replay.welcome.pid,
        build: replay.welcome.build_id.clone(),
        draining: AtomicBool::new(replay.welcome.draining),
        closed: AtomicBool::new(false),
        writer: Mutex::new(input.stream.try_clone()?),
        closer: input.stream.try_clone()?,
        input_receipts: replay.welcome.input_receipts,
        next_input: AtomicU64::new(0),
        input_pending: Mutex::default(),
    });
    if link.build != shared.build || link.draining() {
        link.drain()?;
    }
    let exited = shared.adopt(&link, replay, next_id_before_adoption)?;
    shared.restore_controls(&link);
    for id in exited {
        drop(link.send(&Msg::Release { term: id.0 }));
    }
    Ok(Connected { link, input })
}
