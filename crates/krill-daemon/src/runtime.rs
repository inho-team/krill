// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime.rs, Apache-2.0.
//! Core runtime for one session and its independently running terminal holders.

use std::collections::{BTreeMap, BTreeSet};
use std::env;
use std::ffi::OsStr;
use std::fmt;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Weak;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::JoinHandle;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use krill_core::store::Store;
use krill_core::tail::TailSlice;
use krill_protocol::holder::{InputResult, Msg};

use crate::lock::{CoreLock, LockError};
use crate::paths::{self, SessionPaths};
use crate::platform::Wake;

mod agent_session;
pub(crate) use agent_session::valid_agent_transcript;
mod connection;
mod controls;
mod error;
mod launch;
mod orchestration;
pub(crate) use orchestration::InputDisposition;
mod persistence;
mod power;
mod size;
pub(crate) use size::ViewerKey;
mod spawn;
mod state;
mod subscriptions;
mod terminal_wait;
mod terminals;

use connection::{InputCallback, Link, WAIT, Worker};
use state::{ReportSource, Shared, UNKNOWN_EXIT};

pub use error::RuntimeError;
pub use subscriptions::{DomainEvent, EventSub, LiveOutput, OutputChunk, OutputSub, RuntimeEvent};
pub(crate) use terminals::JOB_RUN_ENV;
pub use terminals::{HolderInfo, RunRequest, TermId, TermInfo, TermState};

/// Exclusive core generation for one session.
pub struct Runtime {
    shared: Arc<Shared>,
    pub(crate) store: Arc<crate::store_handle::StoreHandle>,
    executable: PathBuf,
    workers: Mutex<BTreeMap<PathBuf, Worker>>,
    removing_worktree: Mutex<Option<PathBuf>>,
    saver: Option<JoinHandle<()>>,
    controller: Option<JoinHandle<()>>,
    _lock: CoreLock,
}

pub(crate) struct WorktreeRemoval<'a>(&'a Runtime);

impl Drop for WorktreeRemoval<'_> {
    fn drop(&mut self) {
        let mut removing = self
            .0
            .removing_worktree
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        *removing = None;
    }
}

impl Runtime {
    /// Publishes a domain event to every event subscriber.
    ///
    /// Call it after the change has committed, never inside a transaction.
    pub(crate) fn publish_domain(&self, event: DomainEvent) {
        self.shared.lock().notify(RuntimeEvent::Domain(event));
    }

    #[cfg(unix)]
    pub(crate) fn push_on_status(&self, push: Arc<crate::push::Push>) {
        self.shared.lock().push = Some(push);
    }

    pub(crate) fn layout_changed(&self, rev: u64) {
        self.shared.lock().notify(RuntimeEvent::Layout { rev });
    }

    pub(crate) fn usage_indexed(&self) {
        self.shared.lock().notify(RuntimeEvent::UsageIndexed);
    }

    pub(crate) fn usage_changed(&self, provider: krill_protocol::usage::UsageProvider) {
        self.shared.lock().notify(RuntimeEvent::Usage { provider });
    }

    pub(crate) fn agent_update_changed(
        &self,
        agent: krill_protocol::agent_update::UpdateAgent,
        running: bool,
    ) {
        self.shared
            .lock()
            .notify(RuntimeEvent::AgentUpdate { agent, running });
    }

    /// Takes the core lock, starts a new generation, and adopts surviving holders.
    ///
    /// Waits indefinitely for the previous core. New holders use the current executable.
    ///
    /// # Errors
    ///
    /// Returns an error if the session directories, lock, or state cannot be accessed.
    pub fn start(paths: SessionPaths, build_id: String) -> Result<Self, RuntimeError> {
        Self::start_inner(paths, build_id, env::current_exe()?, None)
    }

    /// Starts a runtime with an explicit holder executable and a five-second lock timeout.
    ///
    /// # Errors
    ///
    /// Returns an error if the session directories, lock, or state cannot be accessed.
    pub fn start_with_holder(
        paths: SessionPaths,
        build_id: String,
        executable: PathBuf,
    ) -> Result<Self, RuntimeError> {
        Self::start_inner(paths, build_id, executable, Some(WAIT))
    }

    fn start_inner(
        paths: SessionPaths,
        build_id: String,
        executable: PathBuf,
        lock_wait: Option<Duration>,
    ) -> Result<Self, RuntimeError> {
        paths::ensure(&paths)?;
        let lock = CoreLock::acquire(&paths.core_lock, lock_wait)?;
        Self::start_locked(paths, build_id, executable, lock)
    }

    pub(crate) fn start_serving(
        paths: SessionPaths,
        build_id: String,
        stopping: &AtomicBool,
    ) -> Result<Option<Self>, RuntimeError> {
        let executable = env::current_exe()?;
        while !stopping.load(Ordering::Acquire) {
            // The serve process has no lock deadline, but still honors shutdown while waiting.
            match CoreLock::acquire(&paths.core_lock, Some(Duration::from_millis(50))) {
                Ok(lock) if !stopping.load(Ordering::Acquire) => {
                    return Self::start_locked(paths, build_id, executable, lock).map(Some);
                }
                Ok(_) => break,
                Err(LockError::Busy) => {}
                Err(error) => return Err(error.into()),
            }
        }
        Ok(None)
    }

    fn start_locked(
        paths: SessionPaths,
        build_id: String,
        executable: PathBuf,
        lock: CoreLock,
    ) -> Result<Self, RuntimeError> {
        let (mut saved, restored) = persistence::load(&paths.state_file)?;
        let floor = persistence::generation_floor(&paths.state_file)?;
        saved.generation = saved
            .generation
            .max(floor)
            .checked_add(1)
            .ok_or(RuntimeError::Exhausted)?;
        let db = paths.db();
        if Store::recover_profile(&db).map_err(io::Error::other)? {
            diagnostic(format_args!(
                "restored the session database from a verified backup"
            ));
        }
        persistence::record_generation(&paths.state_file, saved.generation)?;
        let store = Arc::new(crate::store_handle::StoreHandle::new(&paths));
        let shared = Arc::new(Shared::new(paths, build_id, saved));
        let writer = persistence::start(&shared)?;
        let runtime = Self {
            shared,
            store,
            executable,
            workers: Mutex::new(BTreeMap::new()),
            removing_worktree: Mutex::new(None),
            saver: Some(writer),
            controller: None,
            _lock: lock,
        };
        runtime.shared.saver.flush()?;
        runtime.adopt_existing(restored)?;
        if restored {
            runtime.shared.saver.flush()?;
            persistence::finish_recovery(&runtime.shared.paths.state_file)?;
        }
        let mut runtime = runtime;
        runtime.controller = Some(controls::start(&runtime.shared)?);
        Ok(runtime)
    }

    fn adopt_existing(&self, restored: bool) -> Result<(), RuntimeError> {
        let mut workers = self.workers();
        let mut seen = BTreeSet::new();
        // A backup cannot prove that an ID absent from its registry was explicitly removed.
        let next_id_before_adoption = if restored {
            1
        } else {
            self.shared.lock().saved.next_id
        };
        for entry in fs::read_dir(&self.shared.paths.holders_dir)? {
            let path = entry?.path();
            if path.extension() != Some(OsStr::new("sock")) {
                continue;
            }
            match connection::scan(&path, &self.shared, next_id_before_adoption) {
                Ok(Some(worker)) => {
                    let _seen = seen.insert(path.clone());
                    let _previous = workers.insert(path, worker);
                }
                Ok(None) => {}
                Err(error) => {
                    diagnostic(format_args!("skipping holder {}: {error}", path.display()));
                    let _seen = seen.insert(path);
                }
            }
        }
        self.shared.reconcile_startup(&seen);
        Ok(())
    }

    fn workers(&self) -> MutexGuard<'_, BTreeMap<PathBuf, Worker>> {
        self.workers.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn persist_terminal_registration(&self) -> Result<(), RuntimeError> {
        self.shared.saver.flush().map_err(RuntimeError::from)
    }

    pub(crate) fn block_worktree_spawns(&self, path: &Path) -> WorktreeRemoval<'_> {
        let mut removing = self
            .removing_worktree
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        // Project mutations serialize removals. The workers lock fences a spawn already in flight.
        let _workers = self.workers();
        *removing = Some(path.to_path_buf());
        WorktreeRemoval(self)
    }

    /// Lists known terminals in identifier order, including exited records.
    pub fn list(&self) -> Vec<TermInfo> {
        self.shared.lock().list()
    }

    /// Lists the holders that are currently connected.
    pub fn holders(&self) -> Vec<HolderInfo> {
        self.shared.lock().holders()
    }

    pub(crate) fn observe_exits(&self, observer: impl Fn(TermId) + Send + Sync + 'static) {
        drop(self.shared.exit_observer.set(Box::new(observer)));
    }

    pub(crate) fn generation(&self) -> u64 {
        self.shared.lock().saved.generation
    }

    pub(crate) fn job_terminal(&self, run: i64) -> Option<TermInfo> {
        let state = self.shared.lock();
        let id = *state
            .saved
            .terminals
            .iter()
            .find(|(_, record)| record.job_run.is_some_and(|id| id.get() == run))?
            .0;
        state.terminal(id)
    }

    pub(crate) fn terminal(&self, id: TermId) -> Result<TermInfo, RuntimeError> {
        self.shared
            .lock()
            .terminal(id)
            .ok_or(RuntimeError::UnknownTerminal(id))
    }

    /// Returns the absolute offset just past the terminal's latest output, without copying it.
    pub(crate) fn output_end(&self, id: TermId) -> Option<u64> {
        self.shared
            .lock()
            .output
            .get(&id)
            .and_then(terminals::Output::end_offset)
    }

    pub(crate) fn output_snapshot(
        &self,
        id: TermId,
    ) -> Result<(TermInfo, TailSlice), RuntimeError> {
        let state = self.shared.lock();
        let info = state
            .terminal(id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if matches!(info.state, TermState::Exited(_))
            && let Some(tail) = self.shared.archived_tail(&state, id)?
        {
            return Ok((info, tail));
        }
        let tail = state.output.get(&id).map_or_else(
            || TailSlice {
                start: 0,
                bytes: Vec::new(),
                lost: false,
            },
            terminals::Output::snapshot,
        );
        Ok((info, tail))
    }

    /// Writes input bytes to a terminal.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or the holder cannot accept the frame.
    pub fn input(&self, id: TermId, bytes: &[u8]) -> Result<(), RuntimeError> {
        self.shared.flush_controls(
            self.link_for(id)?.as_ref(),
            id,
            Some(Msg::Input {
                term: id.0,
                bytes: bytes.to_vec(),
            }),
        )
    }

    /// Forwards human input and records the time of the latest nonempty input.
    ///
    /// # Errors
    ///
    /// Returns an error if forwarding the input to the holder fails.
    pub fn input_human(&self, id: TermId, bytes: &[u8]) -> Result<(), RuntimeError> {
        self.ordered_input(id, bytes, true, |_| InputDisposition::Written, |_| {})
            .map(|_| ())
    }

    pub(crate) fn input_confirmed(&self, id: TermId, bytes: Vec<u8>, complete: InputCallback) {
        self.confirm_input(id, bytes, false, complete);
    }

    pub(crate) fn chat_input_confirmed(&self, id: TermId, bytes: Vec<u8>, complete: InputCallback) {
        self.confirm_input(id, bytes, true, complete);
    }

    fn confirm_input(&self, id: TermId, bytes: Vec<u8>, chat: bool, complete: InputCallback) {
        let preflight = {
            let state = self.shared.lock();
            if state
                .terminal(id)
                .is_some_and(|term| matches!(term.state, TermState::Exited(_)))
            {
                Some(Ok(InputResult::Closed))
            } else if chat && orchestration::chat_pending(&state, id) {
                Some(Err(RuntimeError::PromptPending))
            } else {
                None
            }
        };
        if let Some(result) = preflight {
            complete(result);
            return;
        }
        let link = match self.link_for(id) {
            Ok(link) => link,
            Err(error) => return complete(Err(error)),
        };
        let mut callback = Some(complete);
        let result = link.with_writer(|send| {
            let mut state = self.shared.lock();
            if state.closing || !Arc::ptr_eq(state.link_for(id)?, &link) {
                return Err(RuntimeError::Disconnected);
            }
            if chat && orchestration::chat_pending(&state, id) {
                return Err(RuntimeError::PromptPending);
            }
            let control = matches!(bytes.as_slice(), [1..=31 | 127]);
            let Some(request) = link.track_input(&mut callback, control)? else {
                return Ok(InputResult::QueueFull);
            };
            let mut messages = state.take_controls(id);
            let nonempty = !bytes.is_empty();
            messages.push(Msg::ConfirmInput {
                term: id.0,
                request,
                bytes,
            });
            if send(messages).is_err() {
                link.finish_input(request, Err(RuntimeError::InputUnconfirmed));
            } else if nonempty && let Some(term) = state.saved.terminals.get_mut(&id) {
                term.last_human_input = Some(Instant::now());
            }
            Ok(InputResult::Accepted)
        });
        if let Some(callback) = callback {
            callback(result);
        }
    }

    /// Returns the last human input time in this daemon generation, if known.
    #[must_use]
    pub fn last_human_input(&self, id: TermId) -> Option<Instant> {
        self.shared
            .lock()
            .saved
            .terminals
            .get(&id)?
            .last_human_input
    }

    pub(crate) fn cancel_terminal_waits(&self) {
        self.shared.cancel_waits();
    }

    /// Sets a terminal's geometry and saves the new size.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or its holder is unavailable.
    pub fn resize(&self, id: TermId, cols: u16, rows: u16) -> Result<(), RuntimeError> {
        self.resize_viewer(id, cols, rows)?;
        self.shared
            .flush_controls(self.link_for(id)?.as_ref(), id, None)
    }

    /// Forwards a signal to the terminal's program group.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or the holder cannot accept the frame.
    pub fn signal(&self, id: TermId, signal: i32) -> Result<(), RuntimeError> {
        self.link_for(id)?.send(&Msg::Signal { term: id.0, signal })
    }

    /// Releases a terminal from its holder and retains the exited record.
    ///
    /// The holder terminates any program still running for the terminal.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or its holder is unavailable.
    pub fn release(&self, id: TermId) -> Result<(), RuntimeError> {
        let _command = self.workers();
        if self
            .shared
            .lock()
            .saved
            .terminals
            .get(&id)
            .is_some_and(|term| term.exited.is_some())
        {
            return Ok(());
        }
        self.link_for(id)?.send(&Msg::Release { term: id.0 })?;
        let mut state = self.shared.lock();
        let _changed = state.exit(id, UNKNOWN_EXIT);
        self.shared.saver.dirty();
        self.shared.changed.notify_all();
        Ok(())
    }

    /// Removes a terminal's exited record and its retained output.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or still active.
    pub fn remove_exited(&self, id: TermId) -> Result<(), RuntimeError> {
        let _command = self.workers();
        let mut state = self.shared.lock();
        let term = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if term.exited.is_none() {
            return Err(RuntimeError::TerminalActive(id));
        }
        self.shared.archive.remove(id.0)?;
        let _record = state.saved.terminals.remove(&id);
        let _output = state.output.remove(&id);
        self.shared.saver.dirty();
        Ok(())
    }

    /// Subscribes to an atomic snapshot followed by contiguous live output.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown.
    pub fn subscribe_output(&self, id: TermId) -> Result<OutputSub, RuntimeError> {
        self.shared.output_subscription(id, None)
    }

    pub(crate) fn subscribe_viewer(
        &self,
        id: TermId,
        wake: Option<Weak<Wake>>,
    ) -> Result<OutputSub, RuntimeError> {
        self.shared.output_subscription(id, wake)
    }

    /// Subscribes to subsequent terminal lifecycle and agent display events.
    pub fn subscribe_events(&self) -> EventSub {
        self.shared.lock().subscribe(None)
    }

    pub(crate) fn snapshot_and_subscribe(&self, wake: Weak<Wake>) -> (Vec<TermInfo>, EventSub) {
        let mut state = self.shared.lock();
        (state.list(), state.subscribe(Some(wake)))
    }

    /// Applies an OSC 7501 root status body through the same book as holder reports.
    ///
    /// # Errors
    ///
    /// Returns an error for unknown or exited terminals and invalid bodies.
    pub fn report_status(&self, id: TermId, body: &[u8]) -> Result<(), RuntimeError> {
        let mut state = self.shared.lock();
        let term = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if term.exited.is_some() {
            return Err(RuntimeError::Disconnected);
        }
        if !state.report(id, body.to_vec(), ReportSource::Rpc) {
            return Err(RuntimeError::Protocol("invalid root status report"));
        }
        self.shared.persist_status(&state);
        Ok(())
    }

    /// Updates the number of attached viewers at the terminal's holder.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or the holder cannot accept the frame.
    pub fn set_viewers(&self, id: TermId, count: u32) -> Result<(), RuntimeError> {
        self.shared.change_viewers(id, |_| Ok(count))?;
        self.shared
            .flush_controls(self.link_for(id)?.as_ref(), id, None)
    }

    pub(crate) fn add_viewer(&self, id: TermId) -> Result<(), RuntimeError> {
        self.shared.change_viewers(id, |count| {
            count.checked_add(1).ok_or(RuntimeError::Exhausted)
        })
    }

    pub(crate) fn remove_viewer(&self, id: TermId) {
        drop(
            self.shared
                .change_viewers(id, |count| Ok(count.saturating_sub(1))),
        );
    }

    pub(crate) fn resize_viewer(
        &self,
        id: TermId,
        cols: u16,
        rows: u16,
    ) -> Result<(), RuntimeError> {
        self.shared.resize_viewer(id, cols, rows)
    }

    pub(crate) fn redraw_viewer(&self, id: TermId) {
        self.shared.redraw_viewer(id);
    }

    /// Acknowledges status reports up through the supplied sequence.
    pub fn ack(&self, id: TermId, seq: u64) {
        let mut state = self.shared.lock();
        if state.ack(id, seq) {
            self.shared.saver.dirty();
        }
    }

    fn link_for(&self, id: TermId) -> Result<Arc<Link>, RuntimeError> {
        self.shared.lock().link_for(id).map(Arc::clone)
    }

    /// Announces core shutdown, closes holder connections, and flushes session state.
    pub fn shutdown(mut self) {
        self.close(true);
    }

    /// Closes connections without Goodbye to simulate an abrupt core replacement.
    pub fn abort(mut self) {
        self.close(false);
    }

    fn close(&mut self, goodbye: bool) {
        let Some(saver) = self.saver.take() else {
            return;
        };
        for link in self.shared.begin_close() {
            if goodbye {
                drop(link.send(&Msg::Goodbye));
            }
            link.close();
        }
        if let Some(controller) = self.controller.take() {
            drop(controller.join());
        }
        let workers = std::mem::take(&mut *self.workers());
        for worker in workers.into_values() {
            worker.join();
        }
        if goodbye && let Err(error) = self.shared.saver.flush() {
            diagnostic(format_args!(
                "cannot flush session state at shutdown: {error}"
            ));
        }
        self.shared.saver.stop();
        drop(saver.join());
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.close(false);
    }
}

pub(crate) fn diagnostic(message: fmt::Arguments<'_>) {
    drop(writeln!(io::stderr().lock(), "krill-daemon: {message}"));
}

pub(crate) fn now_ms() -> u64 {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
}
