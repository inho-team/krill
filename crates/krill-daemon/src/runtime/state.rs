use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError, Weak};
use std::time::{Duration, Instant};

use krill_core::platform::ExitInfo;
use krill_core::status::book::Book;
use krill_core::status::osc::parse_body;
use krill_core::status::{AgentState, ReportedState};
use krill_core::tail::TailSlice;
use krill_ide::terminal_archive::Archive;
use krill_protocol::holder::{HolderWelcome, Msg};
use krill_protocol::paths::SessionPaths;

use crate::platform::Wake;

use super::agent_session::PromptRead;
use super::connection::{Link, Replay, WAIT};
use super::controls::Control;
use super::persistence::{SaveQueue, Saved};
use super::spawn::SpawnOutcome;
use super::subscriptions::EventSender;
use super::terminals::{Output, Record, RpcStatus};
use super::{
    EventSub, HolderInfo, OutputSub, RuntimeError, RuntimeEvent, TermId, TermInfo, TermState,
    diagnostic,
};

pub(super) const UNKNOWN_EXIT: ExitInfo = ExitInfo {
    code: None,
    signal: None,
};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum ReportSource {
    Holder,
    Replay,
    Rpc,
}

pub(super) struct State {
    pub(super) saved: Saved,
    pub(super) links: BTreeMap<PathBuf, Arc<Link>>,
    pub(super) output: BTreeMap<TermId, Output>,
    pub(super) controls: BTreeMap<TermId, Control>,
    pub(super) prompt_due: BTreeMap<TermId, PromptRead>,
    /// Phone viewer that owns each terminal's size; not persisted.
    pub(super) phone_owners: BTreeMap<TermId, u64>,
    pub(super) power: super::power::Power,
    pub(super) book: Book,
    #[cfg(unix)]
    pub(super) push: Option<Arc<crate::push::Push>>,
    pub(super) pending: Option<PendingSpawn>,
    pub(super) closing: bool,
    reconnecting: BTreeSet<PathBuf>,
    events: Vec<EventSender>,
}

pub(super) struct PendingSpawn {
    pub(super) id: TermId,
    pub(super) reply: Option<Result<SpawnOutcome, RuntimeError>>,
}

impl State {
    pub(super) fn new(mut saved: Saved) -> Self {
        super::size::settle_after_restart(&mut saved, super::now_ms());
        let mut book = Book::default();
        let mut prompt_due = BTreeMap::new();
        for (&id, record) in &mut saved.terminals {
            if record.exited.is_some() {
                continue;
            }
            let Some(report) = record.report.as_deref().and_then(parse_body) else {
                continue;
            };
            record.status_seq = record.status_seq.max(1);
            if book
                .report(id.0, report)
                .is_some_and(|event| event.display == Some(AgentState::Blocked))
            {
                let _previous = prompt_due.insert(id, PromptRead::new());
            }
            let _event = book.ack(id.0, u64::from(record.seen_seq == record.status_seq));
        }
        let mut state = Self {
            saved,
            links: BTreeMap::new(),
            output: BTreeMap::new(),
            controls: BTreeMap::new(),
            prompt_due,
            phone_owners: BTreeMap::new(),
            power: super::power::Power::default(),
            book,
            #[cfg(unix)]
            push: None,
            pending: None,
            closing: false,
            reconnecting: BTreeSet::new(),
            events: Vec::new(),
        };
        let _deadline = state.refresh_power(Instant::now());
        state
    }

    pub(super) fn is_connected(&self, link: &Link) -> bool {
        self.links
            .get(&link.path)
            .is_some_and(|active| std::ptr::eq(active.as_ref(), link))
    }

    fn owns(&self, link: &Link, id: TermId) -> bool {
        self.saved
            .terminals
            .get(&id)
            .is_some_and(|term| term.on_holder(&link.path))
    }

    pub(super) fn notify(&mut self, event: RuntimeEvent) {
        self.events.retain(|tx| tx.send(event.clone()));
        #[cfg(unix)]
        if let (Some(push), RuntimeEvent::Status(status)) = (&self.push, event) {
            push.schedule(status);
        }
        #[cfg(not(unix))]
        drop(event);
    }

    pub(super) fn subscribe(&mut self, wake: Option<Weak<Wake>>) -> EventSub {
        let (tx, sub) = EventSub::new(wake);
        self.events.retain(EventSender::is_connected);
        self.events.push(tx);
        sub
    }

    pub(super) fn list(&self) -> Vec<TermInfo> {
        self.saved
            .terminals
            .iter()
            .map(|(&id, record)| self.term_info(id, record))
            .collect()
    }

    pub(super) fn terminal(&self, id: TermId) -> Option<TermInfo> {
        self.saved
            .terminals
            .get(&id)
            .map(|record| self.term_info(id, record))
    }

    fn term_info(&self, id: TermId, record: &Record) -> TermInfo {
        let status = self.book.get(id.0);
        let mut info = record.info(id, status.and_then(|status| status.display));
        if record.exited.is_none()
            && let Some(path) = &record.holder_socket
            && !self.links.contains_key(path)
        {
            info.state = TermState::Unreachable;
        }
        info
    }

    pub(super) fn holders(&self) -> Vec<HolderInfo> {
        let mut counts = BTreeMap::new();
        for term in self
            .saved
            .terminals
            .values()
            .filter(|term| term.exited.is_none())
        {
            if let Some(path) = &term.holder_socket {
                *counts.entry(path).or_insert(0_u32) += 1;
            }
        }
        self.links
            .values()
            .map(|link| HolderInfo {
                pid: link.pid,
                build_id: link.build.clone(),
                draining: link.draining(),
                terms: counts.get(&link.path).copied().unwrap_or_default(),
            })
            .collect()
    }

    pub(super) fn output_live(&self, term: &Record) -> bool {
        term.exited.is_none()
            && term.holder_socket.as_ref().is_none_or(|path| {
                self.links.contains_key(path) || self.reconnecting.contains(path)
            })
    }

    pub(super) fn link_for(&self, id: TermId) -> Result<&Arc<Link>, RuntimeError> {
        let term = self
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        term.holder_socket
            .as_ref()
            .and_then(|path| self.links.get(path))
            .filter(|_| term.exited.is_none())
            .ok_or(RuntimeError::Disconnected)
    }

    fn awaiting_output(&self, id: TermId) -> bool {
        !self.closing
            && self
                .saved
                .terminals
                .get(&id)
                .is_some_and(|term| term.exited.is_none())
            && (self.link_for(id).is_err() || !self.output.contains_key(&id))
    }

    fn live_on<'a>(&'a self, path: &'a Path) -> impl Iterator<Item = (TermId, &'a Record)> {
        self.saved
            .terminals
            .iter()
            .filter_map(move |(&id, record)| {
                (record.exited.is_none() && record.on_holder(path)).then_some((id, record))
            })
    }

    fn starting(&self, id: TermId) -> bool {
        self.saved
            .terminals
            .get(&id)
            .is_some_and(|record| record.pid == 0 && record.exited.is_none())
    }

    pub(super) fn started(&mut self, id: TermId, pid: u32) {
        let Some(record) = self.saved.terminals.get_mut(&id) else {
            return;
        };
        if record.pid != 0 || record.exited.is_some() {
            return;
        }
        record.pid = pid;
        let _output = self.output.entry(id).or_insert_with(|| Output::new(0));
        self.notify(RuntimeEvent::Created(id));
    }

    pub(super) fn exit(&mut self, id: TermId, exit: ExitInfo) -> bool {
        let Some(record) = self.saved.terminals.get_mut(&id) else {
            return false;
        };
        if let Some(prior) = record.exited {
            if ExitInfo::from(prior) != UNKNOWN_EXIT || exit == UNKNOWN_EXIT {
                return false;
            }
            record.exited = Some(exit.into());
            self.notify(RuntimeEvent::Exited(id, exit));
            return true;
        }
        record.exited = Some(exit.into());
        let _control = self.controls.remove(&id);
        if let Some(output) = self.output.get_mut(&id) {
            output.finish();
        }
        let seq = record.status_seq;
        if let Some(mut event) = self.book.exited(id.0) {
            event.seq = seq;
            self.notify(RuntimeEvent::Status(event));
        }
        self.observe_power(id, false);
        self.prompt_status(id, None);
        self.notify(RuntimeEvent::Exited(id, exit));
        true
    }

    pub(super) fn report(&mut self, id: TermId, raw: Vec<u8>, source: ReportSource) -> bool {
        let Some(record) = self.saved.terminals.get_mut(&id) else {
            return false;
        };
        let duplicate = source == ReportSource::Replay
            && record.rpc_status.is_none()
            && record.report.as_deref() == Some(raw.as_slice());
        if record.exited.is_some() || duplicate {
            return false;
        }
        let Some(report) = parse_body(&raw).filter(|report| report.id.is_none()) else {
            return false;
        };
        match source {
            ReportSource::Rpc if record.rpc_status.is_none() => {
                let holder_report = record.report.take().filter(|body| {
                    parse_body(body).is_some_and(|report| report.state != ReportedState::Clear)
                });
                record.rpc_status = Some(RpcStatus { holder_report });
            }
            ReportSource::Rpc => {}
            ReportSource::Holder | ReportSource::Replay => record.rpc_status = None,
        }
        record.report = Some(raw);
        record.status_seq = record.status_seq.saturating_add(1);
        let working = report.state == ReportedState::Working;
        if let Some(mut event) = self.book.report(id.0, report) {
            event.seq = record.status_seq;
            self.notify(RuntimeEvent::Status(event));
        }
        // Replay is a holder snapshot without a live receipt time.
        if !working || source != ReportSource::Replay {
            self.observe_power(id, working);
        }
        self.prompt_status(id, self.book.get(id.0).and_then(|status| status.display));
        true
    }

    fn replay_status(&mut self, welcome: &HolderWelcome, mut reports: BTreeMap<TermId, Vec<u8>>) {
        for term in &welcome.terms {
            let id = TermId(term.term);
            let replayed = reports.remove(&id);
            if self
                .saved
                .terminals
                .get(&id)
                .and_then(|term| term.rpc_status.as_ref())
                .is_some_and(|rpc| rpc.holder_report == replayed)
            {
                continue;
            }
            if let Some(raw) = replayed {
                let _changed = self.report(id, raw, ReportSource::Replay);
            } else if !term.exited
                && self
                    .book
                    .get(id.0)
                    .is_some_and(|status| status.display.is_some())
            {
                // An absent replay report can mean the root status was cleared while offline.
                let _changed = self.report(id, b"state=clear".to_vec(), ReportSource::Replay);
            }
        }
    }

    pub(super) fn ack(&mut self, id: TermId, seq: u64) -> bool {
        let Some(record) = self.saved.terminals.get_mut(&id) else {
            return false;
        };
        let Some(status) = self.book.get(id.0) else {
            return false;
        };
        let seen = seq.min(record.status_seq);
        if seen <= record.seen_seq {
            return false;
        }
        record.seen_seq = seen;
        // Book starts at one when restoring the latest report. Clients keep the persisted sequence.
        let local = status.seq.saturating_sub(record.status_seq - seen);
        if let Some(mut event) = self.book.ack(id.0, local) {
            event.seq = record.status_seq;
            self.notify(RuntimeEvent::Status(event));
        }
        true
    }
}

type ExitObserver = Box<dyn Fn(TermId) + Send + Sync>;

pub(super) struct Shared {
    pub(super) archive: Archive,
    pub(super) paths: SessionPaths,
    pub(super) build: String,
    pub(super) changed: Condvar,
    pub(super) controls_changed: Condvar,
    pub(super) saver: SaveQueue,
    state: Mutex<State>,
    pub(super) exit_observer: OnceLock<ExitObserver>,
}

impl Shared {
    pub(super) fn new(paths: SessionPaths, build: String, saved: Saved) -> Self {
        Self {
            archive: Archive::new(&paths),
            paths,
            build,
            changed: Condvar::new(),
            controls_changed: Condvar::new(),
            saver: SaveQueue::default(),
            state: Mutex::new(State::new(saved)),
            exit_observer: OnceLock::new(),
        }
    }

    pub(super) fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn output_subscription(
        &self,
        id: TermId,
        wake: Option<Weak<Wake>>,
    ) -> Result<OutputSub, RuntimeError> {
        let mut state = self.lock();
        let waiting = wake.is_some() && state.awaiting_output(id);
        if waiting {
            (state, _) = self
                .changed
                .wait_timeout_while(state, WAIT, |state| state.awaiting_output(id))
                .unwrap_or_else(PoisonError::into_inner);
        }
        let term = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if state.closing || (wake.is_some() && state.awaiting_output(id)) {
            return Err(RuntimeError::TerminalUnavailable);
        }
        let live = state.output_live(term);
        let exited = term.exited.is_some();
        if exited && let Some(tail) = self.archived_tail(&state, id)? {
            let (_sender, output) = OutputSub::new(tail, wake.is_some(), wake);
            return Ok(output);
        }
        if let Some(output) = state.output.get_mut(&id) {
            return Ok(output.subscribe(live, wake));
        }
        if !waiting && !live && exited {
            let (_sender, output) = OutputSub::new(
                TailSlice {
                    start: 0,
                    bytes: Vec::new(),
                    lost: false,
                },
                false,
                wake,
            );
            return Ok(output);
        }
        Err(RuntimeError::TerminalUnavailable)
    }

    pub(super) fn archived_tail(
        &self,
        state: &State,
        id: TermId,
    ) -> std::io::Result<Option<TailSlice>> {
        let memory_end = state
            .output
            .get(&id)
            .and_then(Output::end_offset)
            .unwrap_or(0);
        Ok(self
            .archive
            .read(id.0)?
            .filter(|tail| tail.start + tail.bytes.len() as u64 >= memory_end))
    }

    fn free_archived_tail(&self, state: &mut State, id: TermId) {
        if let Some(output) = state.output.get_mut(&id)
            && let Ok(Some(disk_end)) = self.archive.end(id.0)
            && output.end_offset().is_some_and(|end| disk_end >= end)
        {
            output.discard_tail();
        }
    }

    pub(super) fn reconcile_startup(&self, seen: &BTreeSet<PathBuf>) {
        let mut state = self.lock();
        let missing: Vec<_> = state
            .saved
            .terminals
            .iter()
            .filter_map(|(&id, term)| {
                let found = term
                    .holder_socket
                    .as_ref()
                    .is_some_and(|path| seen.contains(path));
                (term.exited.is_none() && !found).then_some(id)
            })
            .collect();
        self.exit_missing(&mut state, missing);
    }

    fn exit_missing(&self, state: &mut State, ids: Vec<TermId>) {
        if ids.is_empty() {
            return;
        }
        for id in ids {
            let _changed = state.exit(id, UNKNOWN_EXIT);
            self.free_archived_tail(state, id);
            self.reply(
                state,
                id,
                Err(RuntimeError::Spawn(
                    "holder no longer retains terminal".into(),
                )),
            );
        }
        self.changed.notify_all();
        self.saver.dirty();
    }

    pub(super) fn adopt(
        &self,
        link: &Arc<Link>,
        replay: Replay,
        next_id_before_adoption: u32,
    ) -> Result<Vec<TermId>, RuntimeError> {
        let mut state = self.lock();
        if state.closing {
            return Err(RuntimeError::Disconnected);
        }
        Self::validate(&state, link, &replay)?;
        let pending = state.pending.as_ref().map(|pending| pending.id);
        let missing = state
            .live_on(&link.path)
            .filter_map(|(id, record)| {
                let starting_here = pending == Some(id) && record.pid == 0;
                (!starting_here && !replay.tails.contains_key(&id)).then_some(id)
            })
            .collect();
        self.exit_missing(&mut state, missing);

        let mut release = Vec::new();
        for term in &replay.welcome.terms {
            let id = TermId(term.term);
            // Every allocated ID is saved before Spawn. An old, absent ID was removed.
            if id.0 < next_id_before_adoption && !state.saved.terminals.contains_key(&id) {
                release.push(id);
                continue;
            }
            let size = state
                .controls
                .get(&id)
                .and_then(|control| control.size)
                .unwrap_or((term.cols, term.rows));
            let record = state
                .saved
                .terminals
                .entry(id)
                .or_insert_with(|| Record::adopted(term));
            record.holder_socket = Some(link.path.clone());
            record.holder_pid = link.pid;
            record.holder_build.clone_from(&link.build);
            (record.cols, record.rows) = size;
            state.started(id, term.pid);
            self.reply(&mut state, id, Ok(SpawnOutcome::Started));
            state.saved.next_id = state.saved.next_id.max(id.0.saturating_add(1));
        }
        for (id, (offset, bytes)) in replay.tails {
            if state.saved.terminals.contains_key(&id) {
                state
                    .output
                    .entry(id)
                    .or_insert_with(|| Output::new(offset))
                    .append(id, offset, &bytes, true);
            }
        }
        state.replay_status(&replay.welcome, replay.statuses);
        let mut confirmed_exits = replay.exits;
        confirmed_exits.retain(|&id, exit| {
            let changed = state.exit(id, *exit);
            self.free_archived_tail(&mut state, id);
            changed && *exit != UNKNOWN_EXIT
        });
        release.extend(replay.welcome.terms.iter().filter_map(|term| {
            let id = TermId(term.term);
            state
                .saved
                .terminals
                .get(&id)
                .is_some_and(|record| record.exited.is_some())
                .then_some(id)
        }));
        let _reconnecting = state.reconnecting.remove(&link.path);
        let _previous = state.links.insert(link.path.clone(), Arc::clone(link));
        self.saver.dirty();
        self.changed.notify_all();
        if !state.prompt_due.is_empty() || state.power.has_leases() {
            self.controls_changed.notify_one();
        }
        drop(state);
        for id in confirmed_exits.into_keys() {
            self.observe_exit(id);
        }
        Ok(release)
    }

    fn observe_exit(&self, id: TermId) {
        if let Some(observer) = self.exit_observer.get() {
            observer(id);
        }
    }

    fn validate(state: &State, link: &Link, replay: &Replay) -> Result<(), RuntimeError> {
        for term in &replay.welcome.terms {
            let id = TermId(term.term);
            if state
                .saved
                .terminals
                .get(&id)
                .and_then(|record| record.holder_socket.as_ref())
                .is_some_and(|other| other != &link.path)
            {
                return Err(RuntimeError::Protocol(
                    "terminal retained by multiple holders",
                ));
            }
            if term.exited && !replay.exits.contains_key(&id) {
                return Err(RuntimeError::Protocol("missing exit replay"));
            }
        }
        Ok(())
    }

    pub(super) fn cancel_waits(&self) {
        self.mark_closing(&mut self.lock());
    }

    pub(super) fn begin_close(&self) -> Vec<Arc<Link>> {
        let mut state = self.lock();
        self.mark_closing(&mut state);
        state.links.values().cloned().collect()
    }

    fn mark_closing(&self, state: &mut State) {
        state.closing = true;
        state.events.clear();
        self.changed.notify_all();
        self.controls_changed.notify_all();
    }

    pub(super) fn disconnected(&self, link: &Link) -> bool {
        let mut state = self.lock();
        if !state.is_connected(link) {
            return false;
        }
        let _removed = state.links.remove(&link.path);
        let reconnect = !state.closing && state.live_on(&link.path).next().is_some();
        if reconnect {
            let _added = state.reconnecting.insert(link.path.clone());
        }
        reconnect
    }

    pub(super) fn wait_for_reconnect(&self, path: &Path, delay: Duration) -> bool {
        let (state, _) = self
            .changed
            .wait_timeout_while(self.lock(), delay, |state| !state.closing)
            .unwrap_or_else(PoisonError::into_inner);
        !state.closing && state.live_on(path).next().is_some()
    }

    pub(super) fn lost(&self, path: &Path) {
        let mut state = self.lock();
        let _reconnecting = state.reconnecting.remove(path);
        if state.closing || state.links.contains_key(path) {
            return;
        }
        let missing: Vec<_> = state.live_on(path).map(|(id, _)| id).collect();
        if !missing.is_empty() {
            diagnostic(format_args!("holder {} did not reconnect", path.display()));
        }
        self.exit_missing(&mut state, missing);
    }

    pub(super) fn retry_missing_spawn(&self, path: &Path) -> bool {
        let mut state = self.lock();
        let Some(pending) = &state.pending else {
            return false;
        };
        let id = pending.id;
        // A retiring holder removes its socket after releasing all known terminals.
        let only_pending = {
            let mut live = state.live_on(path);
            live.next().is_some_and(|(term, _)| term == id) && live.next().is_none()
        };
        only_pending && self.retry_spawn(&mut state, id, RuntimeError::Disconnected)
    }

    pub(super) fn retry_unsent_spawn(&self, id: TermId, error: RuntimeError) {
        let _retry = self.retry_spawn(&mut self.lock(), id, error);
    }

    pub(super) fn receive(&self, link: &Link, msg: Msg) {
        let mut state = self.lock();
        if !state.is_connected(link) {
            return;
        }
        match msg {
            Msg::Spawned { term, pid } if state.owns(link, TermId(term)) => {
                state.started(TermId(term), pid);
                self.saver.dirty();
                self.reply(&mut state, TermId(term), Ok(SpawnOutcome::Started));
            }
            Msg::SpawnFailed { term, error } if state.owns(link, TermId(term)) => {
                self.spawn_failed(&mut state, TermId(term), error);
            }
            Msg::Output {
                term,
                offset,
                bytes,
            } if state.owns(link, TermId(term)) => {
                if let Some(output) = state.output.get_mut(&TermId(term)) {
                    output.append(TermId(term), offset, &bytes, false);
                }
            }
            Msg::Status { term, report } if state.owns(link, TermId(term)) => {
                if state.report(TermId(term), report, ReportSource::Holder) {
                    self.persist_status(&state);
                }
            }
            Msg::Exited { term, code, signal } => {
                let id = TermId(term);
                let changed = state.owns(link, id) && state.exit(id, ExitInfo { code, signal });
                if changed {
                    self.free_archived_tail(&mut state, id);
                    self.saver.dirty();
                    self.changed.notify_all();
                }
                drop(state);
                if changed && (code.is_some() || signal.is_some()) {
                    self.observe_exit(id);
                }
                drop(link.send(&Msg::Release { term }));
            }
            _ => {}
        }
    }

    fn spawn_failed(&self, state: &mut State, id: TermId, error: String) {
        if !state.starting(id) {
            return;
        }
        if error == "holder_exiting"
            && self.retry_spawn(state, id, RuntimeError::Spawn("holder_exiting".into()))
        {
            return;
        }
        if state.exit(id, UNKNOWN_EXIT) {
            self.saver.dirty();
        }
        self.reply(state, id, Err(RuntimeError::Spawn(error)));
    }

    fn retry_spawn(&self, state: &mut State, id: TermId, error: RuntimeError) -> bool {
        if state.closing
            || !state.starting(id)
            || !state
                .pending
                .as_ref()
                .is_some_and(|pending| pending.id == id && pending.reply.is_none())
        {
            return false;
        }
        // Detach the record before the old holder's reconnect worker can resolve it.
        if let Some(record) = state.saved.terminals.get_mut(&id) {
            record.holder_socket = None;
            record.holder_pid = 0;
            record.holder_build.clear();
        }
        self.saver.dirty();
        self.reply(state, id, Ok(SpawnOutcome::Retry(error)));
        true
    }

    fn reply(&self, state: &mut State, id: TermId, result: Result<SpawnOutcome, RuntimeError>) {
        if let Some(pending) = &mut state.pending
            && pending.id == id
            && pending.reply.is_none()
        {
            pending.reply = Some(result);
            self.changed.notify_all();
        }
    }
}
