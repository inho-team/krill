// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.

use std::collections::{HashMap, VecDeque};
use std::io::{self, Read, Write};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::holder::{self, HolderWelcome, Msg, Reader, VERSION};

use krill_core::platform::{PlatformError, Stream, accept_retryable};

use super::{Holder, Lifecycle, State};

const BACKLOG_BYTES: usize = 8 << 20;
const TERMINAL_BYTES: usize = 1 << 20;
const CONTROL_BYTES: usize = 1 << 20;
const MAX_PENDING_PEERS: usize = 32;
const FIRST_ACCEPT_RETRY: Duration = Duration::from_millis(100);
const MAX_ACCEPT_RETRY: Duration = Duration::from_secs(1);
const CORE_READ_TIMEOUT: Duration = Duration::from_millis(40);

pub(super) struct Peer {
    pub(super) id: u64,
    pub(super) stream: Stream,
}

pub(super) struct Connection {
    pub(super) peer: Peer,
    input_closed: bool,
    frames: VecDeque<Batch>,
    bytes: usize,
    control_bytes: usize,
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
    pub(super) fn new(peer: Peer) -> Self {
        Self {
            peer,
            input_closed: false,
            frames: VecDeque::new(),
            bytes: 0,
            control_bytes: 0,
            by_terminal: HashMap::new(),
        }
    }

    pub(super) fn can_queue(&self, batch: &Batch) -> bool {
        let Some(term) = batch.term else {
            return self.control_bytes + batch.bytes <= CONTROL_BYTES;
        };
        // A flood from one terminal leaves space for other readers.
        let terminal_bytes = self.by_terminal.get(&term).copied().unwrap_or(0);
        terminal_bytes + batch.bytes <= TERMINAL_BYTES && self.bytes + batch.bytes <= BACKLOG_BYTES
    }

    pub(super) fn queue(&mut self, batch: Batch) {
        if let Some(term) = batch.term {
            self.bytes += batch.bytes;
            *self.by_terminal.entry(term).or_default() += batch.bytes;
        } else {
            self.control_bytes += batch.bytes;
        }
        self.frames.push_back(batch);
    }

    fn written(&mut self, batch: &Batch) {
        let Some(term) = batch.term else {
            self.control_bytes -= batch.bytes;
            return;
        };
        self.bytes -= batch.bytes;
        if let Some(bytes) = self.by_terminal.get_mut(&term) {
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

enum Incoming {
    Message(Msg),
    Idle,
    Closed,
}

impl Inbound {
    fn next(&mut self) -> Incoming {
        let mut buf = [0; 8192];
        loop {
            match self.reader.next() {
                Ok(Some(msg)) => return Incoming::Message(msg),
                Ok(None) => {}
                Err(_) => return Incoming::Closed,
            }
            match self.stream.read(&mut buf) {
                Ok(0) => return Incoming::Closed,
                Ok(count) => self.reader.push(buf.get(..count).unwrap_or_default()),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error)
                    if matches!(
                        error.kind(),
                        io::ErrorKind::TimedOut | io::ErrorKind::WouldBlock
                    ) =>
                {
                    return Incoming::Idle;
                }
                Err(_) => return Incoming::Closed,
            }
        }
    }
}

struct Replay {
    welcome: HolderWelcome,
    exits: Vec<Msg>,
    statuses: Vec<Msg>,
    tails: Vec<Msg>,
}

impl Replay {
    fn capture(state: &State, cfg: &super::HolderConfig) -> Self {
        let mut replay = Self {
            welcome: HolderWelcome {
                version: VERSION,
                build_id: cfg.build_id.clone(),
                pid: std::process::id(),
                draining: state.draining,
                input_receipts: true,
                terms: Vec::with_capacity(state.terms.len()),
            },
            exits: Vec::new(),
            statuses: Vec::new(),
            tails: Vec::with_capacity(state.terms.len()),
        };
        for (&id, term) in &state.terms {
            let mut tail = term.tail.since(0);
            if !term.running()
                && tail.bytes.is_empty()
                && tail.start != 0
                && let Some(archive) = &cfg.archive
                && let Ok(Some(saved)) = archive.read(id)
            {
                tail = saved;
            }
            replay.welcome.terms.push(term.held(id, tail.start));
            if let Some(exit) = term.exit_message(id) {
                replay.exits.push(exit);
            }
            replay.tails.push(Msg::Tail {
                term: id,
                offset: tail.start,
                bytes: tail.bytes,
            });
            if let Some(report) = &term.root_status {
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
            .chain(self.exits)
            .chain(self.tails)
            .all(|msg| holder::encode(&msg).is_ok_and(|frame| stream.write_all(&frame).is_ok()))
    }
}

impl Holder {
    pub(super) fn accept_connections(
        self: &Arc<Self>,
        accept: impl Fn() -> Result<Stream, PlatformError>,
    ) {
        let mut backoff = FIRST_ACCEPT_RETRY;
        let mut rejected = 0;
        loop {
            match accept() {
                Ok(stream) => {
                    backoff = FIRST_ACCEPT_RETRY;
                    rejected += usize::from(!self.accept_peer(stream));
                }
                Err(_) if self.lock().lifecycle != Lifecycle::Running => return,
                Err(PlatformError::Io(error)) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) if accept_retryable(&error) => {
                    self.wait_to_retry_accept(backoff);
                    backoff = (backoff * 2).min(MAX_ACCEPT_RETRY);
                }
                Err(error) => return self.accept_failed(error),
            }
            // The path has already been unlinked unless endpoint removal itself failed.
            if rejected >= MAX_PENDING_PEERS {
                return;
            }
        }
    }

    fn accept_failed(&self, error: PlatformError) {
        self.lock().accept_error = Some(error);
        self.changed.notify_all();
    }

    fn wait_to_retry_accept(&self, backoff: Duration) {
        let mut state = self.lock();
        let deadline = Instant::now() + backoff;
        while state.lifecycle == Lifecycle::Running {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return;
            }
            state = self.wait_for(state, remaining);
        }
    }

    pub(super) fn accept_peer(self: &Arc<Self>, stream: Stream) -> bool {
        let retained = stream.try_clone();
        let mut state = self.lock();
        if state.lifecycle != Lifecycle::Running {
            drop(state);
            goodbye(stream);
            return false;
        }
        let Ok(retained) = retained else {
            drop(state);
            stream.shutdown();
            return true;
        };
        if state.pending.len() >= MAX_PENDING_PEERS {
            drop(state);
            goodbye(stream);
            return true;
        }
        state.next_peer += 1;
        let id = state.next_peer;
        let _previous = state.pending.insert(
            id,
            Peer {
                id,
                stream: retained,
            },
        );
        drop(state);
        let holder = Arc::clone(self);
        if thread::Builder::new()
            .name("holder-core-reader".into())
            .spawn(move || {
                if !holder.serve(id, stream) {
                    holder.disconnect(id);
                }
            })
            .is_err()
        {
            self.disconnect(id);
        }
        true
    }

    fn serve(self: &Arc<Self>, id: u64, stream: Stream) -> bool {
        let mut input = Inbound {
            stream,
            reader: Reader::new(),
        };
        let Incoming::Message(Msg::Hello(hello)) = input.next() else {
            return false;
        };
        if hello.version != VERSION || input.stream.set_read_timeout(CORE_READ_TIMEOUT).is_err() {
            self.reject_pending(id);
            return false;
        }
        let Ok(writer) = input.stream.try_clone() else {
            return false;
        };
        let Some(replay) = self.adopt(id, hello.generation) else {
            self.reject_pending(id);
            return false;
        };
        let holder = Arc::clone(self);
        if thread::Builder::new()
            .name("holder-core-writer".into())
            .spawn(move || {
                holder.write_to_core(id, writer, replay);
                holder.disconnect(id);
            })
            .is_err()
        {
            return false;
        }
        self.read_commands(id, &mut input)
    }

    fn reject_pending(&self, id: u64) {
        let peer = self.lock().pending.remove(&id);
        if let Some(peer) = peer {
            goodbye(peer.stream);
        }
    }

    fn read_commands(self: &Arc<Self>, id: u64, input: &mut Inbound) -> bool {
        let mut draining_input = false;
        loop {
            match input.next() {
                Incoming::Message(Msg::Goodbye | Msg::Hello(_)) => return false,
                Incoming::Message(Msg::Spawn(req)) => self.spawn_term(id, req),
                Incoming::Message(msg) => self.term_command(id, msg),
                Incoming::Idle if !draining_input => {
                    draining_input = self.lock().lifecycle == Lifecycle::Closing;
                }
                Incoming::Idle | Incoming::Closed => return self.seal_input(id),
            }
        }
    }

    fn seal_input(&self, id: u64) -> bool {
        let mut state = self.lock();
        if state.lifecycle == Lifecycle::Closing
            && let Some(core) = state.core.as_mut().filter(|core| core.peer.id == id)
        {
            core.input_closed = true;
            self.changed.notify_all();
            return true;
        }
        false
    }

    fn adopt(&self, id: u64, generation: u64) -> Option<Replay> {
        let mut state = self.lock();
        if state.lifecycle != Lifecycle::Running || generation < state.highest_core_generation {
            return None;
        }
        let peer = state.pending.remove(&id)?;
        let replay = Replay::capture(&state, &self.cfg);
        state.highest_core_generation = generation;
        let previous = state.core.replace(Connection::new(peer));
        state.reset_viewers();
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
            self.take_core(&mut state)
        } else {
            state.pending.remove(&id)
        };
        drop(state);
        if let Some(peer) = peer {
            peer.stream.shutdown();
        }
        self.changed.notify_all();
    }

    fn take_core(&self, state: &mut State) -> Option<Peer> {
        state.reset_viewers();
        state.core_left = Instant::now();
        state.restart_delay = self.cfg.grace;
        state.backoff = super::FIRST_BACKOFF;
        state.core.take().map(|core| core.peer)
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
        if owns_core {
            goodbye(stream);
        }
    }

    fn next_batch(&self, id: u64) -> Option<Batch> {
        let mut state = self.lock();
        loop {
            let core = state.core.as_mut().filter(|core| core.peer.id == id)?;
            if let Some(batch) = core.frames.pop_front() {
                return Some(batch);
            }
            if core.input_closed {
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

    pub(super) fn reply(&self, mut state: std::sync::MutexGuard<'_, State>, msg: Msg) {
        let peer = self.queue_control(&mut state, msg);
        drop(state);
        if let Some(peer) = peer {
            peer.stream.shutdown();
        }
    }

    pub(super) fn queue_control(&self, state: &mut State, msg: Msg) -> Option<Peer> {
        let batch = Batch::new(None, [msg]);
        let core = state.core.as_mut().filter(|core| !core.input_closed)?;
        if !core.can_queue(&batch) {
            self.changed.notify_all();
            return self.take_core(state);
        }
        core.queue(batch);
        self.changed.notify_all();
        None
    }
}

pub(super) fn goodbye(mut stream: Stream) {
    if let Ok(frame) = holder::encode(&Msg::Goodbye) {
        drop(stream.write_all(&frame));
    }
    stream.shutdown();
}

#[cfg(test)]
mod tests {
    use krill_protocol::holder::Msg;

    use crate::holder::tests::{TestDir, test_holder};
    use krill_core::platform::Stream;

    use super::{BACKLOG_BYTES, Batch, CONTROL_BYTES, Connection, Peer};

    #[test]
    fn control_budget_is_independent_and_bounded() {
        let dir = TestDir::new("control");
        let Some((holder, listener)) = test_holder(&dir) else {
            return;
        };
        let _core = Stream::connect(&holder.cfg.socket_path).unwrap();
        let stream = listener.accept().unwrap();
        let mut connection = Connection::new(Peer { id: 1, stream });
        connection.bytes = BACKLOG_BYTES;
        let msg = Msg::SpawnFailed {
            term: 1,
            error: "draining".into(),
        };
        let frame = Batch::new(None, [msg]);
        assert!(connection.can_queue(&frame));
        connection.queue(frame);
        assert_eq!(connection.bytes, BACKLOG_BYTES);
        connection.control_bytes = CONTROL_BYTES;

        let mut state = holder.lock();
        state.core = Some(connection);
        let kicked = holder.queue_control(&mut state, Msg::Spawned { term: 1, pid: 1 });
        assert!(state.core.is_none());
        drop(state);
        kicked.unwrap().stream.shutdown();
    }
}
