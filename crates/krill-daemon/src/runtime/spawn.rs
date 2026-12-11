use std::collections::BTreeMap;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Arc, PoisonError};
use std::time::Instant;

use krill_core::bots::jobs;
use krill_protocol::holder::{Msg, encode};

use super::connection::{Link, WAIT, Worker};
use super::state::{PendingSpawn, UNKNOWN_EXIT};
use super::terminals::Record;
use super::{RunRequest, Runtime, RuntimeError, TermId, TermState, launch, now_ms};

pub(super) enum SpawnOutcome {
    Started,
    Retry(RuntimeError),
}

impl Runtime {
    /// Starts a terminal on a compatible holder, launching one if necessary.
    ///
    /// A request the retiring holder could not accept is retried once with the
    /// same ID. An unconfirmed result retains the record for a later response or replay.
    ///
    /// # Errors
    ///
    /// Returns an error if allocation, holder startup, or the spawn fails, or its outcome remains unknown.
    pub fn spawn(&self, request: RunRequest) -> Result<TermId, RuntimeError> {
        self.spawn_with_id(request, |_| Ok(()))
    }

    pub(crate) fn spawn_with_id(
        &self,
        request: RunRequest,
        before_send: impl FnOnce(TermId) -> Result<(), RuntimeError>,
    ) -> Result<TermId, RuntimeError> {
        let removing = self
            .removing_worktree
            .lock()
            .unwrap_or_else(PoisonError::into_inner);
        if let Some(path) = removing.as_ref()
            && (request.cwd.starts_with(path)
                || request
                    .cwd
                    .canonicalize()
                    .is_ok_and(|cwd| cwd.starts_with(path)))
        {
            return Err(RuntimeError::Spawn("worktree removal in progress".into()));
        }
        let mut workers = self.workers();
        drop(removing);
        let worktree = self.worktree_at(&request.cwd)?;
        if let Some(id) = self.existing_job_terminal(&request)? {
            return Ok(id);
        }
        workers.retain(|_, worker| !worker.finished());
        let link = self
            .available_holder()
            .map_or_else(|| self.launch_holder(&mut workers), Ok)?;
        let id = self.allocate(&request, worktree)?;
        let mut spawn = request.for_holder(id);
        spawn
            .env
            .retain(|(name, _)| !name.eq_ignore_ascii_case("KRILL_WORKTREE"));
        if let Some(worktree) = worktree {
            spawn
                .env
                .push(("KRILL_WORKTREE".into(), worktree.to_string()));
        }
        spawn
            .env
            .push(("KRILL_TERMINAL_ID".into(), id.0.to_string()));
        let frame = match encode(&Msg::Spawn(spawn)) {
            Ok(frame) => frame,
            Err(error) => {
                let _record = self.shared.lock().saved.terminals.remove(&id);
                self.shared.saver.dirty();
                return Err(error.into());
            }
        };
        let result = before_send(id)
            .and_then(|()| self.attempt(&link, id, &frame))
            .and_then(|outcome| match outcome {
                SpawnOutcome::Started => Ok(()),
                SpawnOutcome::Retry(_) => self.retry(&link, &mut workers, id, &frame),
            });
        if matches!(&result, Err(error) if !matches!(error, RuntimeError::SpawnUnconfirmed(_))) {
            self.close_starting(id);
        }
        result.map(|()| id)
    }

    fn existing_job_terminal(&self, request: &RunRequest) -> Result<Option<TermId>, RuntimeError> {
        let Some(run) = request.job_run() else {
            return Ok(None);
        };
        if let Some(info) = self.job_terminal(run.get()) {
            return match info.state {
                TermState::Running | TermState::Exited(_) if info.pid != 0 => Ok(Some(info.id)),
                _ => Err(RuntimeError::SpawnUnconfirmed(info.id)),
            };
        }
        let launching = self
            .store
            .with(|store| store.tx(|tx| jobs::launching(tx, run.get())))
            .map_err(io::Error::other)?;
        if !launching {
            return Err(io::Error::other("the scheduled run is no longer launching").into());
        }
        Ok(None)
    }

    fn retry(
        &self,
        link: &Link,
        workers: &mut BTreeMap<PathBuf, Worker>,
        id: TermId,
        frame: &[u8],
    ) -> Result<(), RuntimeError> {
        drop(link.drain());
        let replacement = self.launch_holder(workers)?;
        match self.attempt(&replacement, id, frame)? {
            SpawnOutcome::Started => Ok(()),
            SpawnOutcome::Retry(error) => Err(error),
        }
    }

    fn available_holder(&self) -> Option<Arc<Link>> {
        self.shared
            .lock()
            .links
            .values()
            .find(|link| !link.closed() && !link.draining() && link.build == self.shared.build)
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

    fn worktree_at(&self, cwd: &Path) -> Result<Option<i64>, RuntimeError> {
        if !self.shared.paths.db().try_exists()? {
            return Ok(None);
        }
        let canonical = cwd.canonicalize();
        let cwd = canonical.as_deref().unwrap_or(cwd);
        self.store
            .with(|store| store.containing_worktree(cwd))
            .map_err(|error| io::Error::other(error).into())
    }

    fn allocate(
        &self,
        request: &RunRequest,
        worktree: Option<i64>,
    ) -> Result<TermId, RuntimeError> {
        let mut state = self.shared.lock();
        let id = TermId(state.saved.next_id);
        state.saved.next_id = id.0.checked_add(1).ok_or(RuntimeError::Exhausted)?;
        let _old = state
            .saved
            .terminals
            .insert(id, Record::new(request, now_ms(), worktree));
        Ok(id)
    }

    fn attempt(&self, link: &Link, id: TermId, frame: &[u8]) -> Result<SpawnOutcome, RuntimeError> {
        {
            let mut state = self.shared.lock();
            if state.closing {
                return Err(RuntimeError::Disconnected);
            }
            if link.closed() || !state.is_connected(link) {
                return Ok(SpawnOutcome::Retry(RuntimeError::Disconnected));
            }
            let record = state
                .saved
                .terminals
                .get_mut(&id)
                .ok_or(RuntimeError::UnknownTerminal(id))?;
            record.holder_socket = Some(link.path.clone());
            record.holder_pid = link.pid;
            record.holder_build.clone_from(&link.build);
            state.pending = Some(PendingSpawn { id, reply: None });
        }
        self.shared.saver.flush()?;
        if let Err(error) = link.write(frame) {
            // An incomplete frame cannot be decoded as a Spawn by the holder.
            self.shared.retry_unsent_spawn(id, error);
        }
        self.wait_for_spawn(id)
    }

    fn wait_for_spawn(&self, id: TermId) -> Result<SpawnOutcome, RuntimeError> {
        let deadline = Instant::now() + WAIT;
        let mut state = self.shared.lock();
        loop {
            if let Some(reply) = state
                .pending
                .as_mut()
                .and_then(|pending| pending.reply.take())
            {
                state.pending = None;
                return reply;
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
