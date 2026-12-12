// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.

use std::collections::VecDeque;
use std::io::{self, Read};
use std::sync::mpsc::{self, Sender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::holder::{HeldTerm, InputResult, Msg, SpawnReq};

use krill_core::platform::{Child, ExitInfo, KILL, PlatformError, Pty, PtyReader, SpawnSpec};
use krill_core::status::ReportedState;
use krill_core::status::osc::{Scanner, parse_body};
use krill_core::tail::{TAIL_BYTES, Tail};

use super::connection::Batch;
use super::query::Queries;
use super::{Holder, Lifecycle, State};

const READ_BYTES: usize = 8192;
const BURST_BYTES: usize = 1024;
const BURST_WAIT: Duration = Duration::from_millis(2);
const READ_WAIT: Duration = Duration::from_millis(100);
const INPUT_BYTES: usize = 16 << 20;
const CONTROL_RESERVE: usize = 32 << 10;
const INPUT_STALL: Duration = Duration::from_secs(2);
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

    fn control(&self) -> bool {
        match self {
            Self::Resize { .. } => true,
            Self::Bytes(bytes) => matches!(bytes.as_slice(), [1..=31 | 127]),
        }
    }
}

struct QueuedInput {
    input: Input,
    receipt: Option<(u64, u64)>,
}

pub(super) struct Term {
    process: Option<Arc<Process>>,
    pid: u32,
    cols: u16,
    rows: u16,
    input: VecDeque<QueuedInput>,
    input_bytes: usize,
    pub(super) tail: Tail,
    pub(super) root_status: Option<Vec<u8>>,
    pub(super) viewers: u32,
    exit: Option<ExitInfo>,
    archive_failed: bool,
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
            root_status: None,
            viewers: 0,
            exit: None,
            archive_failed: false,
        }
    }

    pub(super) fn held(&self, term: u32, offset: u64) -> HeldTerm {
        HeldTerm {
            term,
            pid: self.pid,
            cols: self.cols,
            rows: self.rows,
            offset,
            exited: self.exit.is_some(),
        }
    }

    pub(super) fn running(&self) -> bool {
        self.process.is_some()
    }

    pub(super) fn exit_message(&self, term: u32) -> Option<Msg> {
        let exit = self.exit?;
        Some(Msg::Exited {
            term,
            code: exit.code,
            signal: exit.signal,
        })
    }

    fn push_input(&mut self, input: Input, receipt: Option<(u64, u64)>) -> InputResult {
        if self.process.is_none() {
            return InputResult::Closed;
        }
        let cost = input.cost();
        let limit = if input.control() {
            INPUT_BYTES
        } else {
            INPUT_BYTES - CONTROL_RESERVE
        };
        if self.input_bytes.saturating_add(cost) > limit {
            return InputResult::QueueFull;
        }
        self.input_bytes += cost;
        self.input.push_back(QueuedInput { input, receipt });
        InputResult::Accepted
    }

    fn pop_input(&mut self) -> Option<QueuedInput> {
        let input = self.input.pop_front()?;
        self.input_bytes -= input.input.cost();
        Some(input)
    }

    fn owns(&self, process: &Arc<Process>) -> bool {
        self.process
            .as_ref()
            .is_some_and(|active| Arc::ptr_eq(active, process))
    }

    fn stop(self) {
        if let Some(process) = self.process {
            process.stop();
        }
    }
}

struct Process {
    child: Child,
    // Keep the master available to sample its foreground group during shutdown.
    pty: Mutex<Option<Pty>>,
}

impl Process {
    fn start(req: SpawnReq) -> Result<(Arc<Self>, PtyReader), PlatformError> {
        let spec = SpawnSpec {
            argv: req.argv,
            cwd: req.cwd,
            env: req.env,
            cols: req.cols,
            rows: req.rows,
        };
        let (pty, child) = Pty::spawn(&spec)?;
        let reader = pty.enable_nonblocking().and_then(|()| pty.reader());
        let process = Self {
            child,
            pty: Mutex::new(Some(pty)),
        };
        match reader {
            Ok(reader) => Ok((Arc::new(process), reader)),
            Err(error) => {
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
        let signaled = {
            let mut pty = self.lock_pty();
            let signaled = self.signal_with_pty(pty.as_ref(), KILL).is_ok();
            // A process blocked writing to the terminal can need hangup before it exits.
            drop(pty.take());
            signaled
        };
        if signaled {
            let _exit = self.wait();
        }
    }

    fn signal(&self, signal: i32) -> Result<(), PlatformError> {
        self.signal_with_pty(self.lock_pty().as_ref(), signal)
    }

    fn signal_with_pty(&self, pty: Option<&Pty>, signal: i32) -> Result<(), PlatformError> {
        #[cfg(unix)]
        if let Some(pty) = pty {
            return self.child.signal_terminal(pty, signal);
        }
        #[cfg(not(unix))]
        let _ = pty;
        self.child.signal_group(signal)
    }

    fn lock_pty(&self) -> MutexGuard<'_, Option<Pty>> {
        self.pty.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn write_available(&self, bytes: &[u8]) -> io::Result<usize> {
        self.lock_pty()
            .as_ref()
            .ok_or(io::ErrorKind::BrokenPipe)?
            .write_available(bytes)
    }
}

struct Launch {
    term: Term,
    start: [Sender<()>; 2],
}

#[derive(Default)]
pub(super) struct PendingSpawn {
    pub(super) viewers: u32,
    release: bool,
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
        if !state.owns_core(peer) {
            return;
        }
        if state.lifecycle != Lifecycle::Running {
            self.reply(
                state,
                Msg::SpawnFailed {
                    term: id,
                    error: "holder_exiting".into(),
                },
            );
            return;
        }
        if state.draining {
            self.reply(
                state,
                Msg::SpawnFailed {
                    term: id,
                    error: "draining".into(),
                },
            );
            return;
        }
        if let Some(term) = state.terms.get(&id) {
            let pid = term.pid;
            self.reply(state, Msg::Spawned { term: id, pid });
            return;
        }
        let std::collections::btree_map::Entry::Vacant(slot) = state.spawns.entry(id) else {
            return;
        };
        let _reserved = slot.insert(PendingSpawn::default());
        state.startup = None;
        drop(state);
        self.finish_spawn(id, self.launch(req));
    }

    fn launch(self: &Arc<Self>, req: SpawnReq) -> Result<Launch, PlatformError> {
        let id = req.term;
        let (cols, rows) = (req.cols, req.rows);
        Process::start(req).and_then(|(process, reader)| {
            match self.start_pumps(id, &process, reader) {
                Ok(start) => Ok(Launch {
                    term: Term::new(process, cols, rows),
                    start,
                }),
                Err(error) => {
                    process.stop();
                    Err(error.into())
                }
            }
        })
    }

    fn finish_spawn(&self, id: u32, started: Result<Launch, PlatformError>) {
        let mut state = self.lock();
        let pending = state.spawns.remove(&id).unwrap_or_default();
        self.changed.notify_all();
        let Launch { mut term, start } = match started {
            Ok(launch) => launch,
            Err(error) => {
                self.reply(
                    state,
                    Msg::SpawnFailed {
                        term: id,
                        error: error.to_string(),
                    },
                );
                return;
            }
        };
        let msg = Msg::Spawned {
            term: id,
            pid: term.pid,
        };
        if pending.release {
            state.releases += 1;
            self.reply(state, msg);
            self.stop_released(term);
            drop(start);
            return;
        }
        term.viewers = pending.viewers;
        drop(state.terms.insert(id, term));
        self.reply(state, msg);
        for gate in start {
            let _started = gate.send(());
        }
    }

    fn start_pumps(
        self: &Arc<Self>,
        id: u32,
        process: &Arc<Process>,
        reader: PtyReader,
    ) -> io::Result<[Sender<()>; 2]> {
        let (start_writer, wait_writer) = mpsc::channel();
        let holder = Arc::clone(self);
        let writer = Arc::clone(process);
        let _writer = thread::Builder::new()
            .name("holder-pty-writer".into())
            .spawn(move || {
                if wait_writer.recv().is_ok() {
                    holder.write_to_pty(id, &writer);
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
                if let Some(active) = state.terms.get_mut(&term) {
                    active.viewers = count;
                } else if let Some(spawn) = state.spawns.get_mut(&term) {
                    spawn.viewers = count;
                }
            }
            Msg::Release { term } => self.release(state, term),
            Msg::Signal { term, signal } => {
                let process = state.terms.get(&term).and_then(|term| term.process.clone());
                drop(state);
                if let Some(process) = process {
                    drop(process.signal(signal));
                }
            }
            Msg::Input { term, bytes } => {
                self.enqueue_input(state, term, Input::Bytes(bytes), None);
            }
            Msg::ConfirmInput {
                term,
                request,
                bytes,
            } => {
                self.enqueue_input(state, term, Input::Bytes(bytes), Some((peer, request)));
            }
            Msg::Resize { term, cols, rows } => {
                self.enqueue_input(state, term, Input::Resize { cols, rows }, None);
            }
            _ => {}
        }
    }

    fn enqueue_input(
        &self,
        mut state: MutexGuard<'_, State>,
        id: u32,
        input: Input,
        receipt: Option<(u64, u64)>,
    ) {
        let result = state
            .terms
            .get_mut(&id)
            .map_or(InputResult::Closed, |term| term.push_input(input, receipt));
        if result == InputResult::Accepted {
            self.changed.notify_all();
        } else {
            self.input_receipt(state, receipt, result);
        }
    }

    fn input_receipt(
        &self,
        state: MutexGuard<'_, State>,
        receipt: Option<(u64, u64)>,
        result: InputResult,
    ) {
        if let Some((peer, request)) = receipt
            && state.owns_core(peer)
        {
            self.reply(state, Msg::InputReceipt { request, result });
        }
    }

    fn release(&self, mut state: MutexGuard<'_, State>, id: u32) {
        let Some(term) = state.terms.remove(&id) else {
            if let Some(spawn) = state.spawns.get_mut(&id) {
                spawn.release = true;
            }
            return;
        };
        state.releases += 1;
        drop(state);
        self.changed.notify_all();
        self.stop_released(term);
    }

    fn stop_released(&self, mut term: Term) {
        self.close_pending(std::mem::take(&mut term.input));
        term.stop();
        self.lock().releases -= 1;
        self.changed.notify_all();
    }

    fn write_to_pty(&self, id: u32, process: &Arc<Process>) {
        while let Some(QueuedInput { input, receipt }) = self.next_input(id, process) {
            match input {
                Input::Bytes(bytes) => {
                    let result = write_input(
                        &bytes,
                        receipt.map(|_| INPUT_STALL),
                        || self.can_write(id, process),
                        |bytes| process.write_available(bytes),
                    );
                    self.input_receipt(self.lock(), receipt, result);
                }
                Input::Resize { cols, rows } => self.resize(id, process, cols, rows),
            }
        }
    }

    fn can_write(&self, id: u32, process: &Arc<Process>) -> bool {
        self.lock()
            .terms
            .get(&id)
            .is_some_and(|term| term.owns(process))
    }

    fn resize(&self, id: u32, process: &Arc<Process>, cols: u16, rows: u16) {
        let resized = process
            .lock_pty()
            .as_ref()
            .is_some_and(|pty| pty.resize(cols, rows).is_ok());
        if resized && let Some(term) = self.lock().terminal(id, process) {
            (term.cols, term.rows) = (cols, rows);
        }
    }

    fn next_input(&self, id: u32, process: &Arc<Process>) -> Option<QueuedInput> {
        let mut state = self.lock();
        loop {
            let term = state.terminal(id, process)?;
            if let Some(input) = term.pop_input() {
                return Some(input);
            }
            state = self.wait(state);
        }
    }

    fn read_from_pty(&self, id: u32, process: &Arc<Process>, reader: PtyReader) {
        let mut scanner = Scanner::new();
        let mut queries = Queries::default();
        let mut buf = [0; READ_BYTES];
        let mut exit_seen = None;
        let read_failed = 'read: {
            let mut reader = reader;
            while self.lock().terminal(id, process).is_some() {
                match read_available(&mut reader, &mut buf) {
                    Ok(Some(0)) => break 'read false,
                    Ok(Some(count)) => {
                        let bytes = buf.get(..count).unwrap_or_default();
                        let reports = scanner.feed_raw(bytes);
                        self.publish(id, process, bytes, reports, queries.feed(bytes));
                    }
                    Ok(None) => match exit_seen {
                        Some(exit) => return self.record_exit(id, process, exit),
                        // Output can arrive between a quiet poll and the child wait. Poll again
                        // after observing exit before publishing its final status.
                        None => exit_seen = process.child.try_wait().ok().flatten(),
                    },
                    Err(error) if retry_pty_io(&error) => {}
                    Err(_) => break 'read true,
                }
            }
            return;
        };
        if read_failed {
            process.stop();
        }
        self.record_exit(id, process, process.wait());
    }

    fn publish(
        &self,
        id: u32,
        process: &Arc<Process>,
        bytes: &[u8],
        reports: Vec<Vec<u8>>,
        replies: Vec<u8>,
    ) {
        let mut state = self.lock();
        let Some(term) = state.terminal(id, process) else {
            return;
        };
        if term.viewers == 0
            && !replies.is_empty()
            && term.push_input(Input::Bytes(replies), None) == InputResult::Accepted
        {
            self.changed.notify_all();
        }
        let offset = term.tail.end_offset();
        let mut root_update = None;
        let statuses = reports.into_iter().filter_map(|report| {
            let parsed = parse_body(&report)?;
            if parsed.id.is_none() {
                root_update = Some((parsed.state != ReportedState::Clear).then(|| report.clone()));
            }
            Some(Msg::Status { term: id, report })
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
        if let Some(archive) = &self.cfg.archive {
            let result = archive.append(id, &term.tail, bytes);
            if let Err(error) = &result
                && !term.archive_failed
            {
                use std::io::Write as _;
                drop(writeln!(
                    io::stderr().lock(),
                    "terminal {id} archive: {error}"
                ));
            }
            term.archive_failed = result.is_err();
        }
        term.tail.append(bytes);
        if let Some(root_status) = root_update {
            term.root_status = root_status;
        }
        if state.lifecycle == Lifecycle::Running
            && let Some(core) = state.core.as_mut()
        {
            core.queue(batch);
        }
        self.changed.notify_all();
    }

    fn record_exit(&self, id: u32, process: &Arc<Process>, exit: ExitInfo) {
        let mut state = self.lock();
        let Some(term) = state.terminal(id, process) else {
            return;
        };
        term.process = None;
        term.exit = Some(exit);
        let pending = std::mem::take(&mut term.input);
        term.input_bytes = 0;
        if let Some(archive) = &self.cfg.archive
            && !term.archive_failed
            && archive
                .end(id)
                .is_ok_and(|end| end == Some(term.tail.end_offset()))
        {
            term.tail.discard();
        }
        let msg = term.exit_message(id);
        self.changed.notify_all();
        if let Some(msg) = msg
            && state.lifecycle == Lifecycle::Running
        {
            self.reply(state, msg);
        } else {
            drop(state);
        }
        self.close_pending(pending);
    }

    fn close_pending(&self, input: VecDeque<QueuedInput>) {
        for item in input.into_iter().filter(|item| item.receipt.is_some()) {
            self.input_receipt(self.lock(), item.receipt, InputResult::Closed);
        }
    }
}

fn write_input(
    bytes: &[u8],
    stall: Option<Duration>,
    open: impl Fn() -> bool,
    mut write: impl FnMut(&[u8]) -> io::Result<usize>,
) -> InputResult {
    let mut written = 0;
    let mut last_progress = Instant::now();
    while let Some(rest) = bytes.get(written..).filter(|rest| !rest.is_empty()) {
        if !open() {
            return if written == 0 {
                InputResult::Closed
            } else {
                InputResult::WriteFailed { written }
            };
        }
        match write(rest) {
            Ok(0) => {}
            Ok(count) => {
                written += count;
                last_progress = Instant::now();
            }
            Err(error) if retry_pty_io(&error) => {}
            Err(_) => return InputResult::WriteFailed { written },
        }
        if stall.is_some_and(|limit| last_progress.elapsed() >= limit) {
            return InputResult::WriteFailed { written };
        }
    }
    InputResult::Accepted
}

fn retry_pty_io(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::Interrupted | io::ErrorKind::WouldBlock
    )
}

fn read_available(reader: &mut PtyReader, bytes: &mut [u8]) -> io::Result<Option<usize>> {
    read_batch(bytes, BURST_WAIT, |bytes, timeout| {
        if reader.wait_readable(timeout)? {
            return reader.read(bytes).map(Some);
        }
        Ok(None)
    })
}

fn read_batch(
    bytes: &mut [u8],
    burst_wait: Duration,
    mut read: impl FnMut(&mut [u8], Duration) -> io::Result<Option<usize>>,
) -> io::Result<Option<usize>> {
    let Some(mut count) = read(bytes, READ_WAIT)? else {
        return Ok(None);
    };
    if count < BURST_BYTES {
        return Ok(Some(count));
    }
    // A busy PTY can yield many small reads. Combine them before taking the holder
    // lock and appending to disk, with a short budget for the entire batch.
    let deadline = Instant::now() + burst_wait;
    while let Some(rest) = bytes.get_mut(count..).filter(|rest| !rest.is_empty()) {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        // Publish any bytes already read before the outer loop checks for EOF or an error.
        match read(rest, remaining) {
            Ok(Some(next)) if next > 0 => count += next,
            _ => break,
        }
    }
    Ok(Some(count))
}

#[cfg(test)]
mod tests {
    use std::io::Read;
    use std::time::Duration;

    use krill_protocol::holder::{InputResult, Msg, SpawnReq};

    use crate::holder::connection::{Connection, Peer};
    use crate::holder::tests::{TestDir, test_holder};
    use krill_core::platform::{KILL, Stream};

    use super::PendingSpawn;
    #[cfg(unix)]
    use super::{INPUT_BYTES, Input, Process, Term};

    #[test]
    #[cfg(unix)]
    fn bulk_input_cannot_exhaust_control_reserve() {
        let dir = TestDir::new("input");
        let request = SpawnReq {
            term: 1,
            argv: vec!["/bin/sleep".into(), "5".into()],
            cwd: dir.0.clone(),
            env: Vec::new(),
            cols: 80,
            rows: 24,
        };
        let (process, _reader) = Process::start(request).unwrap();
        let mut term = Term::new(process, 80, 24);
        let bulk = term.push_input(Input::Bytes(vec![b'x'; INPUT_BYTES]), None);
        let filled = term.push_input(
            Input::Bytes(vec![b'x'; INPUT_BYTES - super::CONTROL_RESERVE]),
            None,
        );
        let interrupt = term.push_input(Input::Bytes(vec![3]), None);
        let resize = term.push_input(Input::Resize { cols: 42, rows: 20 }, None);
        term.stop();
        assert_eq!(bulk, InputResult::QueueFull);
        for accepted in [filled, interrupt, resize] {
            assert_eq!(accepted, InputResult::Accepted);
        }
    }

    #[test]
    fn combines_fragmented_flood_output_without_waiting_on_small_output() {
        let bulk = [b'x'; 1024];
        let suffix = b"ending";
        let mut chunks = [bulk.as_slice(), suffix.as_slice()].into_iter();
        let mut buffer = [0; 2048];
        let budget = Duration::from_secs(5);
        let count = super::read_batch(&mut buffer, budget, |bytes, _| {
            chunks.next().map(|mut chunk| chunk.read(bytes)).transpose()
        })
        .unwrap()
        .unwrap();
        assert_eq!(count, bulk.len() + suffix.len());
        assert_eq!(&buffer[..count], [bulk.as_slice(), suffix].concat());

        let mut one = Some(suffix.as_slice());
        let count = super::read_batch(&mut buffer, budget, |bytes, _| {
            one.take().expect("single short read").read(bytes).map(Some)
        })
        .unwrap()
        .unwrap();
        assert_eq!(&buffer[..count], suffix);
    }

    #[test]
    fn failed_write_does_not_replay_the_written_prefix() {
        let mut attempts = Vec::new();
        let result = super::write_input(
            b"paste",
            Some(super::INPUT_STALL),
            || true,
            |bytes| {
                attempts.push(bytes.to_vec());
                if attempts.len() == 1 {
                    Ok(2)
                } else {
                    Err(std::io::ErrorKind::BrokenPipe.into())
                }
            },
        );
        assert_eq!(result, InputResult::WriteFailed { written: 2 });
        assert_eq!(attempts, [b"paste".as_slice(), b"ste".as_slice()]);
    }

    #[test]
    #[cfg(unix)]
    fn output_remains_on_disk_after_holder_state_is_dropped() {
        let dir = TestDir::new("archive");
        let Some((holder, listener)) = test_holder(&dir) else {
            return;
        };
        let _core = Stream::connect(&holder.cfg.socket_path).unwrap();
        holder.lock().core = Some(Connection::new(Peer {
            id: 1,
            stream: listener.accept().unwrap(),
        }));
        holder.spawn_term(
            1,
            SpawnReq {
                term: 1,
                argv: vec![
                    "/bin/sh".into(),
                    "-c".into(),
                    "printf archive-marker".into(),
                ],
                cwd: dir.0.clone(),
                env: Vec::new(),
                cols: 80,
                rows: 24,
            },
        );
        let state = holder.lock();
        let (state, _) = holder
            .changed
            .wait_timeout_while(state, Duration::from_secs(3), |state| {
                state.terms.get(&1).is_some_and(Term::running)
            })
            .unwrap();
        assert!(state.terms.get(&1).is_some_and(|term| !term.running()));
        drop(state);
        drop(holder);
        let files = std::fs::read_dir(dir.0.join("terminal-output"))
            .into_iter()
            .flatten()
            .flatten();
        assert!(
            files.into_iter().any(|entry| {
                std::fs::read(entry.path())
                    .is_ok_and(|bytes| bytes.windows(14).any(|part| part == b"archive-marker"))
            }),
            "holder output was never written to the archive"
        );
    }

    #[test]
    fn pending_spawn_applies_viewers_and_release() {
        let dir = TestDir::new("pending");
        let Some((holder, listener)) = test_holder(&dir) else {
            return;
        };
        let _core = Stream::connect(&holder.cfg.socket_path).unwrap();
        let stream = listener.accept().unwrap();
        let request = |term| SpawnReq {
            term,
            argv: vec!["/bin/sleep".into(), "5".into()],
            cwd: dir.0.clone(),
            env: Vec::new(),
            cols: 80,
            rows: 24,
        };
        let mut state = holder.lock();
        state.core = Some(Connection::new(Peer { id: 1, stream }));
        let _first = state.spawns.insert(1, PendingSpawn::default());
        let _second = state.spawns.insert(2, PendingSpawn::default());
        drop(state);

        holder.term_command(1, Msg::Viewers { term: 1, count: 3 });
        holder.finish_spawn(1, holder.launch(request(1)));
        let viewers = holder.lock().terms.get(&1).map(|term| term.viewers);
        holder.term_command(1, Msg::Release { term: 1 });
        assert_eq!(viewers, Some(3));

        holder.term_command(1, Msg::Release { term: 2 });
        let launch = holder.launch(request(2)).unwrap();
        let process = launch.term.process.as_ref().unwrap().clone();
        holder.finish_spawn(2, Ok(launch));
        let retained = holder.lock().terms.contains_key(&2);
        let exit = process.child.try_wait().unwrap();
        holder.term_command(1, Msg::Release { term: 2 });
        assert!(!retained);
        assert_eq!(exit.unwrap().signal, Some(KILL));
    }
}
