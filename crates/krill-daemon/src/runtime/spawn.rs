use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, PoisonError};
use std::time::Instant;

use krill_protocol::holder::{Msg, encode};

use super::connection::{Link, WAIT, Worker};
use super::state::{PendingSpawn, UNKNOWN_EXIT};
use super::terminals::Record;
use super::{RunRequest, Runtime, RuntimeError, TermId, launch, now_ms};

impl Runtime {
    /// Starts a terminal on a compatible holder, launching one if necessary.
    ///
    /// An explicit holder-exiting response allows one retry. An unconfirmed
    /// result retains the terminal record for a later response or replay.
    ///
    /// # Errors
    ///
    /// Returns an error if allocation, holder startup, or the spawn fails, or its outcome remains unknown.
    pub fn spawn(&self, request: RunRequest) -> Result<TermId, RuntimeError> {
        let mut workers = self.workers();
        workers.retain(|_, worker| !worker.finished());
        let link = self
            .available_holder()
            .map_or_else(|| self.launch_holder(&mut workers), Ok)?;
        let id = self.allocate(&request)?;
        let frame = match encode(&Msg::Spawn(request.for_holder(id))) {
            Ok(frame) => frame,
            Err(error) => {
                let _record = self.shared.lock().saved.terminals.remove(&id);
                self.shared.saver.dirty();
                return Err(error.into());
            }
        };
        match self.attempt(&link, id, &frame, true) {
            Err(RuntimeError::Spawn(reason)) if reason == "holder_exiting" => {}
            result => return result.map(|()| id),
        }
        drop(link.drain());
        let result = self
            .launch_holder(&mut workers)
            .and_then(|replacement| self.attempt(&replacement, id, &frame, false));
        if matches!(&result, Err(error) if !matches!(error, RuntimeError::SpawnUnconfirmed(_))) {
            self.close_starting(id);
        }
        result.map(|()| id)
    }

    fn available_holder(&self) -> Option<Arc<Link>> {
        self.shared
            .lock()
            .links
            .values()
            .find(|link| !link.draining() && link.build == self.shared.build)
            .cloned()
    }

    fn launch_holder(
        &self,
        workers: &mut BTreeMap<PathBuf, Worker>,
    ) -> Result<Arc<Link>, RuntimeError> {
        let (worker, link) = launch::launch(&self.shared, &self.executable)?;
        let _previous = workers.insert(link.path.clone(), worker);
        Ok(link)
    }

    fn allocate(&self, request: &RunRequest) -> Result<TermId, RuntimeError> {
        let mut state = self.shared.lock();
        let id = TermId(state.saved.next_id);
        state.saved.next_id = id.0.checked_add(1).ok_or(RuntimeError::Exhausted)?;
        let _old = state
            .saved
            .terminals
            .insert(id, Record::new(request, now_ms()));
        Ok(id)
    }

    fn attempt(
        &self,
        link: &Link,
        id: TermId,
        frame: &[u8],
        retry_exiting: bool,
    ) -> Result<(), RuntimeError> {
        {
            let mut state = self.shared.lock();
            if !state.is_connected(link) {
                drop(state);
                self.close_starting(id);
                return Err(RuntimeError::Disconnected);
            }
            let record = state
                .saved
                .terminals
                .get_mut(&id)
                .ok_or(RuntimeError::UnknownTerminal(id))?;
            record.holder_socket = Some(link.path.clone());
            record.holder_pid = link.pid;
            record.holder_build.clone_from(&link.build);
            state.pending = Some(PendingSpawn {
                id,
                retry_exiting,
                reply: None,
            });
        }
        if let Err(error) = self.shared.saver.flush() {
            self.close_starting(id);
            return Err(error.into());
        }
        let current = self.shared.lock().links.get(&link.path).cloned();
        let Some(current) = current else {
            self.close_starting(id);
            return Err(RuntimeError::Disconnected);
        };
        // A write can fail after sending part of the frame. The reconnect worker
        // reconciles the outcome without issuing another Spawn.
        drop(current.write(frame));
        self.wait_for_spawn(id)
    }

    fn wait_for_spawn(&self, id: TermId) -> Result<(), RuntimeError> {
        let deadline = Instant::now() + WAIT;
        let mut state = self.shared.lock();
        loop {
            if let Some(reply) = state
                .pending
                .as_mut()
                .and_then(|pending| pending.reply.take())
            {
                state.pending = None;
                return reply.map_err(RuntimeError::Spawn);
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                state.pending = None;
                return Err(RuntimeError::SpawnUnconfirmed(id));
            }
            state = self
                .shared
                .changed
                .wait_timeout(state, remaining)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }

    fn close_starting(&self, id: TermId) {
        let mut state = self.shared.lock();
        state.pending = None;
        if state.exit(id, UNKNOWN_EXIT) {
            self.shared.saver.dirty();
            self.shared.changed.notify_all();
        }
    }
}
