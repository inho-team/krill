use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::{Arc, PoisonError};
use std::time::Instant;

use krill_protocol::holder::{Msg, encode};

use super::connection::{self, Link, WAIT, Worker};
use super::terminals::Record;
use super::{RunRequest, Runtime, RuntimeError, TermId, launch, now_ms};

enum Attempt {
    Started,
    Rejected(String),
    Unconfirmed,
    Gone,
}

impl Attempt {
    fn can_replace(&self) -> bool {
        matches!(self, Self::Gone)
            || matches!(self, Self::Rejected(reason) if matches!(reason.as_str(), "holder_exiting" | "draining"))
    }

    fn result(self, id: TermId) -> Result<TermId, RuntimeError> {
        match self {
            Self::Started => Ok(id),
            Self::Rejected(error) => Err(RuntimeError::Spawn(error)),
            Self::Unconfirmed => Err(RuntimeError::SpawnUnconfirmed(id)),
            Self::Gone => Err(RuntimeError::Spawn(
                "holder stopped before acknowledging spawn".into(),
            )),
        }
    }
}

impl Runtime {
    /// Starts a terminal on a compatible holder, launching a holder if necessary.
    ///
    /// A lost response is reconciled against the old holder before another
    /// holder may be asked to spawn the same terminal ID.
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
        let result = encode(&Msg::Spawn(request.for_holder(id)))
            .map_err(RuntimeError::from)
            .and_then(|frame| self.spawn_with_retry(&mut workers, &link, id, &frame));
        let mut state = self.shared.lock();
        state.pending = None;
        if matches!(result, Err(ref error) if !matches!(error, RuntimeError::SpawnUnconfirmed(_))) {
            let _record = state.saved.terminals.remove(&id);
            let _saved = self.shared.save_logged(&state);
        }
        result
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
        let worker = launch::launch(&self.shared, &self.executable)?;
        let link = Arc::clone(&worker.link);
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
        if let Err(error) = state.saved.save(&self.shared.paths.state_file) {
            let _removed = state.saved.terminals.remove(&id);
            return Err(error.into());
        }
        Ok(id)
    }

    fn attempt(&self, link: &Link, id: TermId, frame: &[u8]) -> Result<Attempt, RuntimeError> {
        {
            let mut state = self.shared.lock();
            if state
                .saved
                .terminals
                .get(&id)
                .is_some_and(|record| record.pid != 0)
            {
                return Ok(Attempt::Started);
            }
            if !state.is_connected(link) {
                return Ok(Attempt::Unconfirmed);
            }
            let record = state
                .saved
                .terminals
                .get_mut(&id)
                .ok_or(RuntimeError::UnknownTerminal(id))?;
            record.holder_socket = Some(link.path.clone());
            record.holder_pid = link.pid;
            record.holder_build.clone_from(&link.build);
            state.saved.save(&self.shared.paths.state_file)?;
            state.pending = Some((id, None));
        }
        let written = link.write(frame).is_ok();
        let deadline = Instant::now() + WAIT;
        let mut state = self.shared.lock();
        loop {
            if let Some(reply) = state.pending.as_mut().and_then(|(_, reply)| reply.take()) {
                return Ok(reply.map_or_else(Attempt::Rejected, |()| Attempt::Started));
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() || !written || !state.is_connected(link) {
                return Ok(Attempt::Unconfirmed);
            }
            let (next, _) = self
                .shared
                .changed
                .wait_timeout(state, remaining)
                .unwrap_or_else(PoisonError::into_inner);
            state = next;
        }
    }

    fn spawn_with_retry(
        &self,
        workers: &mut BTreeMap<PathBuf, Worker>,
        link: &Link,
        id: TermId,
        frame: &[u8],
    ) -> Result<TermId, RuntimeError> {
        let attempt = self.confirm_spawn(workers, link, id, frame)?;
        if !attempt.can_replace() {
            return attempt.result(id);
        }
        let replacement = self.launch_holder(workers)?;
        self.confirm_spawn(workers, &replacement, id, frame)?
            .result(id)
    }

    fn confirm_spawn(
        &self,
        workers: &mut BTreeMap<PathBuf, Worker>,
        link: &Link,
        id: TermId,
        frame: &[u8],
    ) -> Result<Attempt, RuntimeError> {
        let attempt = self.attempt(link, id, frame)?;
        if !matches!(attempt, Attempt::Unconfirmed) {
            if attempt.can_replace() {
                drop(link.drain());
            }
            return Ok(attempt);
        }

        let Some(reconnected) = self.reconnect(workers, link, id)? else {
            return Ok(Attempt::Gone);
        };
        // Welcome omits pending spawns. Reissue the same ID to that holder so
        // its existing reservation handles the overlap if launch is in progress.
        let attempt = self.attempt(&reconnected, id, frame)?;
        if attempt.can_replace() {
            drop(reconnected.drain());
        }
        Ok(attempt)
    }

    fn reconnect(
        &self,
        workers: &mut BTreeMap<PathBuf, Worker>,
        link: &Link,
        id: TermId,
    ) -> Result<Option<Arc<Link>>, RuntimeError> {
        if let Some(worker) = workers.remove(&link.path) {
            worker.stop(false);
        }
        let next_id_before_adoption = self.shared.lock().saved.next_id;
        match connection::reattach(&link.path, &self.shared, next_id_before_adoption) {
            Ok(Some(worker)) => {
                let link = Arc::clone(&worker.link);
                let _previous = workers.insert(link.path.clone(), worker);
                Ok(Some(link))
            }
            Ok(None) => Ok(None),
            Err(error) => {
                super::diagnostic(format_args!("cannot reconcile spawn {}: {error}", id.0));
                Err(RuntimeError::SpawnUnconfirmed(id))
            }
        }
    }
}
