// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.

use std::collections::VecDeque;
use std::io::{self, Read};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, MutexGuard};
use std::thread;
use std::time::Duration;

use krill_protocol::holder::{HeldTerm, Msg, SpawnReq};

use crate::platform::{Child, ExitInfo, KILL, PlatformError, Pty, PtyReader, SpawnSpec};
use crate::status::osc::{Scanner, parse_body};
use crate::tail::{TAIL_BYTES, Tail};

use super::connection::Batch;
use super::query::Queries;
use super::{Holder, Lifecycle, State};

const READ_BYTES: usize = 8192;
const INPUT_BYTES: usize = 16 << 20;
const WAIT_CHILD: Duration = Duration::from_millis(10);

enum Input {
    Bytes(Vec<u8>),
    Resize { cols: u16, rows: u16 },
}

impl Input {
    fn cost(&self) -> usize {
        // Charge small messages for their queue entries as well as payload bytes.
        match self {
            Self::Bytes(bytes) => bytes.len().max(32),
            Self::Resize { .. } => 32,
        }
    }
}

pub(super) struct Term {
    process: Option<Arc<Process>>,
    pid: u32,
    cols: u16,
    rows: u16,
    input: VecDeque<Input>,
    input_bytes: usize,
    pub(super) tail: Tail,
    pub(super) status: Option<Vec<u8>>,
    pub(super) viewers: u32,
}

impl Term {
    fn new(process: Arc<Process>, cols: u16, rows: u16) -> Self {
        Self {
            pid: process.child.pid,
            process: Some(process),
            cols,
            rows,
            input: VecDeque::new(),
            input_bytes: 0,
            tail: Tail::new(TAIL_BYTES),
            status: None,
            viewers: 0,
        }
    }

    pub(super) fn held(&self, term: u32, offset: u64) -> HeldTerm {
        HeldTerm {
            term,
            pid: self.pid,
            cols: self.cols,
            rows: self.rows,
            offset,
            exited: self.process.is_none(),
        }
    }

    fn push_input(&mut self, input: Input) -> bool {
        if self.process.is_none() {
            return true;
        }
        let cost = input.cost();
        if self.input_bytes + cost > INPUT_BYTES {
            return false;
        }
        self.input_bytes += cost;
        self.input.push_back(input);
        true
    }

    fn pop_input(&mut self) -> Option<Input> {
        let input = self.input.pop_front()?;
        self.input_bytes -= input.cost();
        Some(input)
    }

    fn owns(&self, process: &Arc<Process>) -> bool {
        self.process
            .as_ref()
            .is_some_and(|active| Arc::ptr_eq(active, process))
    }

    pub(super) fn stop(self) {
        if let Some(process) = self.process {
            process.stop();
        }
    }
}

struct Process {
    // The I/O threads own the master descriptors so release can close them while reaping.
    child: Child,
}

impl Process {
    fn start(req: SpawnReq) -> Result<(Arc<Self>, Pty, PtyReader), PlatformError> {
        let spec = SpawnSpec {
            argv: req.argv,
            cwd: req.cwd,
            env: req.env,
            cols: req.cols,
            rows: req.rows,
        };
        let (pty, child) = Pty::spawn(&spec)?;
        let process = Arc::new(Self { child });
        match pty.reader() {
            Ok(reader) => Ok((process, pty, reader)),
            Err(error) => {
                drop(pty);
                process.stop();
                Err(error)
            }
        }
    }

    fn wait(&self) -> ExitInfo {
        loop {
            match self.child.try_wait() {
                Ok(Some(exit)) => return exit,
                Ok(None) => thread::sleep(WAIT_CHILD),
                Err(_) => {
                    return ExitInfo {
                        code: None,
                        signal: None,
                    };
                }
            }
        }
    }

    fn stop(&self) {
        if self.child.signal_group(KILL).is_ok() {
            let _exit = self.wait();
        }
    }
}

struct Launch {
    term: Term,
    start: [Sender<()>; 2],
}

impl State {
    fn terminal(&mut self, id: u32, process: &Arc<Process>) -> Option<&mut Term> {
        self.terms.get_mut(&id).filter(|term| term.owns(process))
    }
}

impl Holder {
    pub(super) fn spawn_term(self: &Arc<Self>, peer: u64, req: SpawnReq) {
        let id = req.term;
        let mut state = self.lock();
        if state.lifecycle != Lifecycle::Running || !state.owns_core(peer) {
            return;
        }
        if state.draining {
            drop(state);
            self.reply(
                peer,
                Msg::SpawnFailed {
                    term: id,
                    error: "draining".into(),
                },
            );
            return;
        }
        if let Some(term) = state.terms.get(&id) {
            let pid = term.pid;
            drop(state);
            self.reply(peer, Msg::Spawned { term: id, pid });
            return;
        }
        if !state.spawns.insert(id) {
            return;
        }
        state.startup = None;
        drop(state);

        let (cols, rows) = (req.cols, req.rows);
        let started = Process::start(req).and_then(|(process, pty, reader)| {
            match self.start_pumps(id, &process, pty, reader) {
                Ok(start) => Ok(Launch {
                    term: Term::new(process, cols, rows),
                    start,
                }),
                Err(error) => {
                    process.stop();
                    Err(error.into())
                }
            }
        });
        self.finish_spawn(id, started);
    }

    fn finish_spawn(&self, id: u32, started: Result<Launch, PlatformError>) {
        let (launch, msg) = match started {
            Ok(launch) => {
                let pid = launch.term.pid;
                (Some(launch), Msg::Spawned { term: id, pid })
            }
            Err(error) => (
                None,
                Msg::SpawnFailed {
                    term: id,
                    error: error.to_string(),
                },
            ),
        };
        let batch = Batch::new(None, [msg]);
        let mut state = self.wait_for_room(self.lock(), &batch, |_| true);
        let mut start = None;
        if state.lifecycle == Lifecycle::Running {
            if let Some(Launch { term, start: gates }) = launch {
                drop(state.terms.insert(id, term));
                start = Some(gates);
            }
            if let Some(core) = state.core.as_mut() {
                core.queue(batch);
            }
        } else if let Some(Launch { term, start }) = launch {
            drop(state);
            drop(start);
            term.stop();
            state = self.lock();
        }
        let _reserved = state.spawns.remove(&id);
        self.changed.notify_all();
        drop(state);
        if let Some(start) = start {
            for gate in start {
                let _started = gate.send(());
            }
        }
    }

    fn start_pumps(
        self: &Arc<Self>,
        id: u32,
        process: &Arc<Process>,
        pty: Pty,
        reader: PtyReader,
    ) -> io::Result<[Sender<()>; 2]> {
        let (start_writer, wait_writer) = mpsc::channel();
        let holder = Arc::clone(self);
        let writer = Arc::clone(process);
        let _writer = thread::Builder::new()
            .name("holder-pty-writer".into())
            .spawn(move || {
                if wait_writer.recv().is_ok() {
                    holder.write_to_pty(id, &writer, &pty);
                }
            })?;
        let (start_reader, wait_reader) = mpsc::channel();
        let holder = Arc::clone(self);
        let process = Arc::clone(process);
        let _reader = thread::Builder::new()
            .name("holder-pty-reader".into())
            .spawn(move || {
                if wait_reader.recv().is_ok() {
                    holder.read_from_pty(id, &process, reader);
                }
            })?;
        Ok([start_writer, start_reader])
    }

    pub(super) fn term_command(&self, peer: u64, msg: Msg) {
        let mut state = self.lock();
        if !state.owns_core(peer) || state.lifecycle != Lifecycle::Running {
            return;
        }
        match msg {
            Msg::Drain => state.draining = true,
            Msg::Viewers { term, count } => {
                if let Some(term) = state.terms.get_mut(&term) {
                    term.viewers = count;
                }
            }
            Msg::Release { term } => self.release(state, term),
            Msg::Signal { term, signal } => {
                let process = state.terms.get(&term).and_then(|term| term.process.clone());
                drop(state);
                if let Some(process) = process {
                    drop(process.child.signal_group(signal));
                }
            }
            Msg::Input { term, bytes } => {
                self.enqueue_input(state, peer, term, Input::Bytes(bytes));
            }
            Msg::Resize { term, cols, rows } => {
                self.enqueue_input(state, peer, term, Input::Resize { cols, rows });
            }
            _ => {}
        }
    }

    fn enqueue_input(&self, mut state: MutexGuard<'_, State>, peer: u64, id: u32, input: Input) {
        let queued = state
            .terms
            .get_mut(&id)
            .is_none_or(|term| term.push_input(input));
        drop(state);
        if queued {
            self.changed.notify_all();
        } else {
            // The protocol has no input acknowledgment or per-terminal flow control.
            self.disconnect(peer);
        }
    }

    fn release(&self, mut state: MutexGuard<'_, State>, id: u32) {
        let Some(term) = state.terms.remove(&id) else {
            return;
        };
        state.releases += 1;
        drop(state);
        self.changed.notify_all();
        term.stop();
        self.lock().releases -= 1;
        self.changed.notify_all();
    }

    fn write_to_pty(&self, id: u32, process: &Arc<Process>, pty: &Pty) {
        while let Some(input) = self.next_input(id, process) {
            match input {
                Input::Bytes(bytes) => {
                    drop(pty.write_all(&bytes));
                }
                Input::Resize { cols, rows } => self.resize(id, process, pty, cols, rows),
            }
        }
    }

    fn resize(&self, id: u32, process: &Arc<Process>, pty: &Pty, cols: u16, rows: u16) {
        if pty.resize(cols, rows).is_ok()
            && let Some(term) = self.lock().terminal(id, process)
        {
            (term.cols, term.rows) = (cols, rows);
        }
    }

    fn next_input(&self, id: u32, process: &Arc<Process>) -> Option<Input> {
        let mut state = self.lock();
        while state.lifecycle == Lifecycle::Running {
            let term = state.terminal(id, process)?;
            if let Some(input) = term.pop_input() {
                return Some(input);
            }
            state = self.wait(state);
        }
        None
    }

    fn read_from_pty(&self, id: u32, process: &Arc<Process>, mut reader: PtyReader) {
        let mut scanner = Scanner::new();
        let mut queries = Queries::default();
        let mut buf = [0; READ_BYTES];
        let mut exit_seen = None;
        while self.lock().terminal(id, process).is_some() {
            match read_available(&mut reader, &mut buf) {
                Ok(Some(0)) => {
                    drop(reader);
                    return self.record_exit(id, process, process.wait());
                }
                Ok(Some(count)) => {
                    let bytes = buf.get(..count).unwrap_or_default();
                    let reports = scanner
                        .feed_raw(bytes)
                        .into_iter()
                        .filter(|body| parse_body(body).is_some());
                    self.publish(id, process, bytes, reports, queries.feed(bytes));
                }
                Ok(None) => match exit_seen {
                    Some(exit) => return self.record_exit(id, process, exit),
                    // Output can arrive between a quiet poll and the child wait. Poll again
                    // after observing exit before publishing its final status.
                    None => exit_seen = process.child.try_wait().ok().flatten(),
                },
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => {
                    drop(reader);
                    process.stop();
                    return self.record_exit(id, process, process.wait());
                }
            }
        }
    }

    fn publish(
        &self,
        id: u32,
        process: &Arc<Process>,
        bytes: &[u8],
        reports: impl Iterator<Item = Vec<u8>>,
        replies: Vec<u8>,
    ) {
        let mut state = self.lock();
        let Some(term) = state.terminal(id, process) else {
            return;
        };
        if term.viewers == 0 && !replies.is_empty() && term.push_input(Input::Bytes(replies)) {
            self.changed.notify_all();
        }
        let offset = term.tail.end_offset();
        let mut latest = None;
        let statuses = reports.map(|report| {
            latest = Some(report.clone());
            Msg::Status { term: id, report }
        });
        let output = Msg::Output {
            term: id,
            offset,
            bytes: bytes.to_vec(),
        };
        let batch = Batch::new(Some(id), [output].into_iter().chain(statuses));
        let mut state = self.wait_for_room(state, &batch, |state| {
            state.terms.get(&id).is_some_and(|term| term.owns(process))
        });
        let Some(term) = state.terminal(id, process) else {
            return;
        };
        term.tail.append(bytes);
        if let Some(latest) = latest {
            term.status = Some(latest);
        }
        if let Some(core) = state.core.as_mut() {
            core.queue(batch);
        }
        self.changed.notify_all();
    }

    fn record_exit(&self, id: u32, process: &Arc<Process>, exit: ExitInfo) {
        let msg = Msg::Exited {
            term: id,
            code: exit.code,
            signal: exit.signal,
        };
        let batch = Batch::new(None, [msg]);
        let mut state = self.wait_for_room(self.lock(), &batch, |state| {
            state.terms.get(&id).is_some_and(|term| term.owns(process))
        });
        let Some(term) = state.terminal(id, process) else {
            return;
        };
        term.process = None;
        term.input = VecDeque::new();
        term.input_bytes = 0;
        if let Some(core) = state.core.as_mut() {
            core.queue(batch);
        }
        self.changed.notify_all();
    }
}

fn read_available(reader: &mut PtyReader, bytes: &mut [u8]) -> io::Result<Option<usize>> {
    if reader.wait_readable()? {
        return reader.read(bytes).map(Some);
    }
    Ok(None)
}
