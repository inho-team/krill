// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime/holder_log.rs, Apache-2.0.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_core::platform::ExitInfo;
use krill_protocol::holder::{CoreHello, HolderWelcome, Msg, Reader, VERSION, encode};

use crate::platform::{Stream, endpoint_is_socket};

use super::{RuntimeError, Shared, TermId, diagnostic};

pub(super) const WAIT: Duration = Duration::from_secs(5);

pub(super) struct Link {
    pub(super) path: PathBuf,
    pub(super) pid: u32,
    pub(super) build: String,
    draining: AtomicBool,
    writer: Mutex<Stream>,
    closer: Stream,
}

impl Link {
    pub(super) fn draining(&self) -> bool {
        self.draining.load(Ordering::Relaxed)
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
        if let Err(error) = stream.write_all(frame) {
            self.close();
            return Err(error.into());
        }
        Ok(())
    }

    fn close(&self) {
        drop(self.closer.shutdown(Shutdown::Both));
    }
}

pub(super) struct Worker {
    pub(super) link: Arc<Link>,
    thread: JoinHandle<()>,
}

impl Worker {
    pub(super) fn finished(&self) -> bool {
        self.thread.is_finished()
    }

    pub(super) fn stop(self, goodbye: bool) {
        if goodbye {
            drop(self.link.send(&Msg::Goodbye));
        }
        self.link.close();
        drop(self.thread.join());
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

    fn read_live(mut self, shared: &Shared, link: &Link) {
        loop {
            match self.recv(None) {
                Ok(Some(Msg::Goodbye) | None) => break,
                Ok(Some(msg)) => shared.receive(link, msg),
                Err(error) => {
                    diagnostic(format_args!("holder {} disconnected: {error}", link.pid));
                    break;
                }
            }
        }
        link.close();
        shared.disconnected(link);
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

pub(super) fn connect(path: &Path) -> Result<Option<Stream>, RuntimeError> {
    match endpoint_is_socket(path) {
        Ok(true) => {}
        Ok(false) => return remove_stale(path),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.into()),
    }
    match Stream::connect(path) {
        Ok(stream) => Ok(Some(stream)),
        Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => remove_stale(path),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

fn remove_stale(path: &Path) -> Result<Option<Stream>, RuntimeError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(None),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

pub(super) fn reattach(
    path: &Path,
    shared: &Arc<Shared>,
    next_id_before_adoption: u32,
) -> Result<Option<Worker>, RuntimeError> {
    let deadline = Instant::now() + WAIT;
    loop {
        let Some(stream) = connect(path)? else {
            return Ok(None);
        };
        if let Some(worker) = adopt(
            path.to_owned(),
            stream,
            shared,
            deadline,
            next_id_before_adoption,
        )? {
            return Ok(Some(worker));
        }
        // A holder normally unlinks the socket immediately before sending Goodbye.
        if Instant::now() >= deadline {
            return Err(RuntimeError::Disconnected);
        }
        thread::sleep(Duration::from_millis(10));
    }
}

pub(super) fn adopt(
    path: PathBuf,
    mut stream: Stream,
    shared: &Arc<Shared>,
    deadline: Instant,
    next_id_before_adoption: u32,
) -> Result<Option<Worker>, RuntimeError> {
    let hello = Msg::Hello(CoreHello {
        version: VERSION,
        build_id: shared.build.clone(),
        generation: shared.lock().saved.generation,
    });
    stream.set_write_timeout(Some(WAIT))?;
    stream.write_all(&encode(&hello)?)?;
    let mut input = SocketReader {
        stream,
        reader: Reader::new(),
    };
    let welcome = match input.recv(Some(deadline))? {
        Some(Msg::Welcome(welcome)) if welcome.version == VERSION => welcome,
        Some(Msg::Goodbye) | None => return Ok(None),
        _ => return Err(RuntimeError::Protocol("invalid holder welcome")),
    };
    let replay = Replay::read(welcome, &mut input, deadline)?;
    input.stream.set_read_timeout(None)?;
    let link = Arc::new(Link {
        path,
        pid: replay.welcome.pid,
        build: replay.welcome.build_id.clone(),
        draining: AtomicBool::new(replay.welcome.draining),
        writer: Mutex::new(input.stream.try_clone()?),
        closer: input.stream.try_clone()?,
    });
    if link.build != shared.build || link.draining() {
        link.drain()?;
    }
    let exited = shared.adopt(&link, replay, next_id_before_adoption)?;
    for id in exited {
        drop(link.send(&Msg::Release { term: id.0 }));
    }
    let reader_shared = Arc::clone(shared);
    let reader_link = Arc::clone(&link);
    let thread = thread::Builder::new()
        .name("core-holder-reader".into())
        .spawn(move || {
            input.read_live(&reader_shared, &reader_link);
        });
    match thread {
        Ok(thread) => Ok(Some(Worker { link, thread })),
        Err(error) => {
            link.close();
            shared.disconnected(&link);
            Err(error.into())
        }
    }
}
