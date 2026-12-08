// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.

use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::sync::Arc;
use std::thread;
use std::time::Instant;

use krill_protocol::holder::{self, HolderWelcome, Msg, Reader, VERSION};

use crate::platform::{Listener, PlatformError, Stream};

use super::{Holder, Lifecycle, State};

const BACKLOG_BYTES: usize = 8 << 20;
const TERMINAL_BYTES: usize = 1 << 20;
const CONTROL_RESERVE: usize = 64 << 10;

pub(super) struct Peer {
    pub(super) id: u64,
    pub(super) stream: Stream,
}

pub(super) struct Connection {
    pub(super) peer: Peer,
    frames: VecDeque<Batch>,
    bytes: usize,
    by_terminal: HashMap<u32, usize>,
}

pub(super) struct Batch {
    term: Option<u32>,
    frames: Vec<Vec<u8>>,
    bytes: usize,
}

impl Batch {
    pub(super) fn new(term: Option<u32>, messages: impl IntoIterator<Item = Msg>) -> Self {
        let frames: Vec<_> = messages
            .into_iter()
            .filter_map(|msg| holder::encode(&msg).ok())
            .collect();
        let bytes = frames.iter().map(Vec::len).sum();
        Self {
            term,
            frames,
            bytes,
        }
    }
}

impl Connection {
    fn new(peer: Peer) -> Self {
        Self {
            peer,
            frames: VecDeque::new(),
            bytes: 0,
            by_terminal: HashMap::new(),
        }
    }

    pub(super) fn can_queue(&self, batch: &Batch) -> bool {
        let Some(term) = batch.term else {
            return self.bytes + batch.bytes <= BACKLOG_BYTES;
        };
        // A flood from one terminal leaves space for other readers and control replies.
        let terminal_bytes = self.by_terminal.get(&term).copied().unwrap_or(0);
        terminal_bytes + batch.bytes <= TERMINAL_BYTES
            && self.bytes + batch.bytes <= BACKLOG_BYTES - CONTROL_RESERVE
    }

    pub(super) fn queue(&mut self, batch: Batch) {
        self.bytes += batch.bytes;
        if let Some(term) = batch.term {
            *self.by_terminal.entry(term).or_default() += batch.bytes;
        }
        self.frames.push_back(batch);
    }

    fn written(&mut self, batch: &Batch) {
        self.bytes -= batch.bytes;
        if let Some(term) = batch.term
            && let Some(bytes) = self.by_terminal.get_mut(&term)
        {
            *bytes -= batch.bytes;
            if *bytes == 0 {
                let _previous = self.by_terminal.remove(&term);
            }
        }
    }
}

struct Inbound {
    stream: Stream,
    reader: Reader,
}

impl Inbound {
    fn next(&mut self) -> Option<Msg> {
        let mut buf = [0; 8192];
        loop {
            if let Some(msg) = self.reader.next().ok()? {
                return Some(msg);
            }
            match self.stream.read(&mut buf) {
                Ok(0) => return None,
                Ok(count) => self.reader.push(buf.get(..count).unwrap_or_default()),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => return None,
            }
        }
    }
}

struct Replay {
    welcome: HolderWelcome,
    statuses: Vec<Msg>,
    tails: Vec<Msg>,
}

impl Replay {
    fn capture(state: &State, build_id: &str) -> Self {
        let mut replay = Self {
            welcome: HolderWelcome {
                version: VERSION,
                build_id: build_id.into(),
                pid: std::process::id(),
                draining: state.draining,
                terms: Vec::with_capacity(state.terms.len()),
            },
            statuses: Vec::new(),
            tails: Vec::with_capacity(state.terms.len()),
        };
        for (&id, term) in &state.terms {
            let tail = term.tail.since(0);
            replay.welcome.terms.push(term.held(id, tail.start));
            replay.tails.push(Msg::Tail {
                term: id,
                offset: tail.start,
                bytes: tail.bytes,
            });
            if let Some(report) = &term.status {
                replay.statuses.push(Msg::Status {
                    term: id,
                    report: report.clone(),
                });
            }
        }
        replay
    }

    fn write(self, stream: &mut Stream) -> bool {
        [Msg::Welcome(self.welcome)]
            .into_iter()
            .chain(self.statuses)
            .chain(self.tails)
            .all(|msg| holder::encode(&msg).is_ok_and(|frame| stream.write_all(&frame).is_ok()))
    }
}

impl Holder {
    pub(super) fn accept_connections(self: &Arc<Self>, listener: &Listener) {
        while self.lock().lifecycle == Lifecycle::Running {
            let stream = match listener.accept() {
                Ok(stream) => stream,
                Err(PlatformError::Io(error)) if error.kind() == io::ErrorKind::Interrupted => {
                    continue;
                }
                Err(error) => {
                    self.lock().accept_error = Some(error);
                    self.changed.notify_all();
                    return;
                }
            };
            self.accept_peer(stream);
        }
    }

    fn accept_peer(self: &Arc<Self>, stream: Stream) {
        let retained = stream.try_clone();
        let mut state = self.lock();
        if state.lifecycle != Lifecycle::Running {
            return;
        }
        let Ok(retained) = retained else { return };
        state.next_peer += 1;
        let id = state.next_peer;
        let previous = state.pending.replace(Peer {
            id,
            stream: retained,
        });
        drop(state);
        if let Some(previous) = previous {
            previous.stream.shutdown();
        }
        let holder = Arc::clone(self);
        if thread::Builder::new()
            .name("holder-core-reader".into())
            .spawn(move || {
                holder.serve(id, stream);
                holder.disconnect(id);
            })
            .is_err()
        {
            self.disconnect(id);
        }
    }

    fn serve(self: &Arc<Self>, id: u64, stream: Stream) {
        let mut input = Inbound {
            stream,
            reader: Reader::new(),
        };
        let Some(Msg::Hello(hello)) = input.next() else {
            return;
        };
        if hello.version != VERSION {
            return;
        }
        let Ok(writer) = input.stream.try_clone() else {
            return;
        };
        let Some(replay) = self.adopt(id) else { return };
        let holder = Arc::clone(self);
        if thread::Builder::new()
            .name("holder-core-writer".into())
            .spawn(move || {
                holder.write_to_core(id, writer, replay);
                holder.disconnect(id);
            })
            .is_err()
        {
            return;
        }

        while let Some(msg) = input.next() {
            match msg {
                Msg::Goodbye | Msg::Hello(_) => return,
                Msg::Spawn(req) => self.spawn_term(id, req),
                _ => self.term_command(id, msg),
            }
        }
    }

    fn adopt(&self, id: u64) -> Option<Replay> {
        let mut state = self.lock();
        if state.lifecycle != Lifecycle::Running || state.pending.as_ref()?.id != id {
            return None;
        }
        let peer = state.pending.take()?;
        let replay = Replay::capture(&state, &self.cfg.build_id);
        let previous = state.core.replace(Connection::new(peer));
        state.reset_viewers();
        if !state.core_seen {
            state.core_seen = true;
            state.startup = Some(Instant::now());
        }
        drop(state);
        if let Some(previous) = previous {
            previous.peer.stream.shutdown();
        }
        self.changed.notify_all();
        Some(replay)
    }

    pub(super) fn disconnect(&self, id: u64) {
        let mut state = self.lock();
        let peer = if state.owns_core(id) {
            state.reset_viewers();
            state.core_left = Instant::now();
            state.restart_delay = self.cfg.grace;
            state.backoff = super::FIRST_BACKOFF;
            state.core.take().map(|core| core.peer)
        } else if state.pending.as_ref().is_some_and(|peer| peer.id == id) {
            state.pending.take()
        } else {
            None
        };
        drop(state);
        if let Some(peer) = peer {
            peer.stream.shutdown();
        }
        self.changed.notify_all();
    }

    fn write_to_core(&self, id: u64, mut stream: Stream, replay: Replay) {
        if !replay.write(&mut stream) {
            return;
        }
        while let Some(batch) = self.next_batch(id) {
            if batch
                .frames
                .iter()
                .any(|frame| stream.write_all(frame).is_err())
            {
                return;
            }
            if let Some(core) = self.lock().core.as_mut().filter(|core| core.peer.id == id) {
                core.written(&batch);
            }
            self.changed.notify_all();
        }
        let owns_core = self.lock().owns_core(id);
        if owns_core && let Ok(frame) = holder::encode(&Msg::Goodbye) {
            drop(stream.write_all(&frame));
        }
    }

    fn next_batch(&self, id: u64) -> Option<Batch> {
        let mut state = self.lock();
        loop {
            let core = state.core.as_mut().filter(|core| core.peer.id == id)?;
            if let Some(batch) = core.frames.pop_front() {
                return Some(batch);
            }
            if state.lifecycle == Lifecycle::Closing {
                return None;
            }
            state = self.wait(state);
        }
    }

    pub(super) fn wait_for_room<'a>(
        &self,
        mut state: std::sync::MutexGuard<'a, State>,
        batch: &Batch,
        relevant: impl Fn(&State) -> bool,
    ) -> std::sync::MutexGuard<'a, State> {
        while state.lifecycle == Lifecycle::Running
            && relevant(&state)
            && state
                .core
                .as_ref()
                .is_some_and(|core| !core.can_queue(batch))
        {
            state = self.wait(state);
        }
        state
    }

    pub(super) fn reply(&self, peer: u64, msg: Msg) {
        let batch = Batch::new(None, [msg]);
        let mut state = self.wait_for_room(self.lock(), &batch, |state| state.owns_core(peer));
        if state.lifecycle == Lifecycle::Running
            && let Some(core) = state.core.as_mut().filter(|core| core.peer.id == peer)
        {
            core.queue(batch);
            self.changed.notify_all();
        }
    }
}
