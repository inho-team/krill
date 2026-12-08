use std::collections::BTreeMap;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

use krill_core::platform::ExitInfo;
use krill_core::status::book::Book;
use krill_core::status::osc::parse_body;
use krill_protocol::holder::Msg;
use krill_protocol::paths::SessionPaths;

use super::connection::{Link, Replay};
use super::persistence::Saved;
use super::subscriptions::EventSender;
use super::terminals::{Output, Record};
use super::{EventSub, HolderInfo, RuntimeError, RuntimeEvent, TermId, TermInfo, diagnostic};

pub(super) const UNKNOWN_EXIT: ExitInfo = ExitInfo {
    code: None,
    signal: None,
};

pub(super) struct State {
    pub(super) saved: Saved,
    pub(super) links: BTreeMap<std::path::PathBuf, Arc<Link>>,
    pub(super) output: BTreeMap<TermId, Output>,
    pub(super) book: Book,
    pub(super) pending: Option<(TermId, Option<Result<(), String>>)>,
    events: Vec<EventSender>,
}

impl State {
    pub(super) fn new(mut saved: Saved) -> Self {
        let mut book = Book::default();
        for (&id, record) in &mut saved.terminals {
            if record.exited.is_some() {
                continue;
            }
            let Some(report) = record.report.as_deref().and_then(parse_body) else {
                continue;
            };
            record.status_seq = record.status_seq.max(1);
            let _event = book.report(id.0, report);
            let _event = book.ack(id.0, u64::from(record.seen_seq == record.status_seq));
        }
        Self {
            saved,
            links: BTreeMap::new(),
            output: BTreeMap::new(),
            book,
            pending: None,
            events: Vec::new(),
        }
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
        self.events.retain(|tx| tx.send(event));
    }

    pub(super) fn subscribe(&mut self) -> EventSub {
        let (tx, sub) = EventSub::new();
        self.events.retain(EventSender::is_connected);
        self.events.push(tx);
        sub
    }

    pub(super) fn list(&self) -> Vec<TermInfo> {
        self.saved
            .terminals
            .iter()
            .map(|(&id, record)| {
                let status = self.book.get(id.0);
                record.info(id, status.and_then(|status| status.display))
            })
            .collect()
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
        if record.exited.is_some() {
            return false;
        }
        record.exited = Some(exit.into());
        if let Some(output) = self.output.get_mut(&id) {
            output.finish();
        }
        let seq = record.status_seq;
        if let Some(mut event) = self.book.exited(id.0) {
            event.seq = seq;
            self.notify(RuntimeEvent::Status(event));
        }
        self.notify(RuntimeEvent::Exited(id, exit));
        true
    }

    fn report(&mut self, id: TermId, raw: Vec<u8>, replay: bool) -> bool {
        let Some(record) = self.saved.terminals.get_mut(&id) else {
            return false;
        };
        if record.exited.is_some() || (replay && record.report.as_deref() == Some(raw.as_slice())) {
            return false;
        }
        let Some(report) = parse_body(&raw).filter(|report| report.id.is_none()) else {
            return false;
        };
        record.report = Some(raw);
        record.status_seq = record.status_seq.saturating_add(1);
        if let Some(mut event) = self.book.report(id.0, report) {
            event.seq = record.status_seq;
            self.notify(RuntimeEvent::Status(event));
        }
        true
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

pub(super) struct Shared {
    pub(super) paths: SessionPaths,
    pub(super) build: String,
    pub(super) changed: Condvar,
    state: Mutex<State>,
}

impl Shared {
    pub(super) fn new(paths: SessionPaths, build: String, saved: Saved) -> Self {
        Self {
            paths,
            build,
            changed: Condvar::new(),
            state: Mutex::new(State::new(saved)),
        }
    }

    pub(super) fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn reconcile_startup(&self) -> Result<(), RuntimeError> {
        let mut state = self.lock();
        let missing: Vec<_> = state
            .saved
            .terminals
            .iter()
            .filter_map(|(&id, term)| {
                let holding = term
                    .holder_socket
                    .as_ref()
                    .is_some_and(|path| state.links.contains_key(path));
                let replayed = holding && state.output.contains_key(&id);
                // A pending spawn can finish after Welcome snapshots the holder inventory.
                (term.exited.is_none() && !replayed && !(holding && term.pid == 0)).then_some(id)
            })
            .collect();
        for id in missing {
            diagnostic(format_args!("terminal {} has no surviving holder", id.0));
            let _changed = state.exit(id, UNKNOWN_EXIT);
        }
        state.saved.save(&self.paths.state_file)?;
        Ok(())
    }

    pub(super) fn adopt(
        &self,
        link: &Arc<Link>,
        replay: Replay,
        next_id_before_adoption: u32,
    ) -> Result<Vec<TermId>, RuntimeError> {
        let mut state = self.lock();
        for term in &replay.welcome.terms {
            let id = TermId(term.term);
            if state
                .saved
                .terminals
                .get(&id)
                .and_then(|record| record.holder_socket.as_ref())
                .is_some_and(|other| other != &link.path && state.links.contains_key(other))
            {
                return Err(RuntimeError::Protocol(
                    "terminal retained by multiple holders",
                ));
            }
            if term.exited && !replay.exits.contains_key(&id) {
                return Err(RuntimeError::Protocol("missing exit replay"));
            }
        }
        let mut release = Vec::new();
        for term in &replay.welcome.terms {
            let id = TermId(term.term);
            // Every allocated ID is saved before Spawn. An old, absent ID was removed.
            if id.0 < next_id_before_adoption && !state.saved.terminals.contains_key(&id) {
                release.push(id);
                continue;
            }
            let record = state
                .saved
                .terminals
                .entry(id)
                .or_insert_with(|| Record::adopted(term));
            record.holder_socket = Some(link.path.clone());
            record.holder_pid = link.pid;
            record.holder_build.clone_from(&link.build);
            (record.cols, record.rows) = (term.cols, term.rows);
            state.started(id, term.pid);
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
        for (id, raw) in replay.statuses {
            let _changed = state.report(id, raw, true);
        }
        for (id, exit) in replay.exits {
            let _changed = state.exit(id, exit);
        }
        release.extend(replay.welcome.terms.iter().filter_map(|term| {
            let id = TermId(term.term);
            state
                .saved
                .terminals
                .get(&id)
                .is_some_and(|record| record.exited.is_some())
                .then_some(id)
        }));
        state.saved.save(&self.paths.state_file)?;
        let _previous = state.links.insert(link.path.clone(), Arc::clone(link));
        Ok(release)
    }

    pub(super) fn disconnected(&self, link: &Link) {
        let mut state = self.lock();
        if state.is_connected(link) {
            let _removed = state.links.remove(&link.path);
            self.changed.notify_all();
        }
    }

    pub(super) fn receive(&self, link: &Link, msg: Msg) {
        let mut state = self.lock();
        if !state.is_connected(link) {
            return;
        }
        match msg {
            Msg::Spawned { term, pid } if state.owns(link, TermId(term)) => {
                state.started(TermId(term), pid);
                let _saved = self.save_logged(&state);
                self.reply(&mut state, TermId(term), Ok(()));
            }
            Msg::SpawnFailed { term, error } if state.owns(link, TermId(term)) => {
                self.reply(&mut state, TermId(term), Err(error));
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
                if state.report(TermId(term), report, false) {
                    let _saved = self.save_logged(&state);
                }
            }
            Msg::Exited { term, code, signal }
                if state.owns(link, TermId(term))
                    && state.exit(TermId(term), ExitInfo { code, signal })
                    && self.save_logged(&state) =>
            {
                drop(state);
                drop(link.send(&Msg::Release { term }));
            }
            _ => {}
        }
    }

    fn reply(&self, state: &mut State, id: TermId, result: Result<(), String>) {
        if let Some((pending, reply)) = &mut state.pending
            && *pending == id
            && reply.is_none()
        {
            *reply = Some(result);
            self.changed.notify_all();
        }
    }

    pub(super) fn save_logged(&self, state: &State) -> bool {
        if let Err(error) = state.saved.save(&self.paths.state_file) {
            diagnostic(format_args!("cannot save session state: {error}"));
            return false;
        }
        true
    }
}
