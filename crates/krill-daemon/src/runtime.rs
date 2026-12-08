// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/runtime.rs, Apache-2.0.
//! Core runtime for one session and its independently running terminal holders.

use std::collections::BTreeMap;
use std::env;
use std::ffi::OsStr;
use std::fmt;
use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::{SystemTime, UNIX_EPOCH};

use krill_protocol::holder::Msg;

use crate::lock::CoreLock;
use crate::paths::{self, SessionPaths};

mod connection;
mod error;
mod launch;
mod persistence;
mod spawn;
mod state;
mod subscriptions;
mod terminals;

use connection::{Link, WAIT, Worker};
use persistence::Saved;
use state::{Shared, UNKNOWN_EXIT};
use terminals::Output;

pub use error::RuntimeError;
pub use subscriptions::{EventSub, LiveOutput, OutputChunk, OutputSub, RuntimeEvent};
pub use terminals::{HolderInfo, RunRequest, TermId, TermInfo, TermState};

/// Exclusive core generation for one session.
pub struct Runtime {
    shared: Arc<Shared>,
    executable: PathBuf,
    workers: Mutex<BTreeMap<PathBuf, Worker>>,
    _lock: CoreLock,
}

impl Runtime {
    /// Takes the core lock, starts a new generation, and adopts surviving holders.
    ///
    /// New holders use the current executable.
    ///
    /// # Errors
    ///
    /// Returns an error if the lock, state, or a live holder cannot be accessed.
    pub fn start(paths: SessionPaths, build_id: String) -> Result<Self, RuntimeError> {
        Self::start_with_holder(paths, build_id, env::current_exe()?)
    }

    /// Starts a runtime using the specified executable for the holder subcommand.
    ///
    /// # Errors
    ///
    /// Returns an error if the lock, state, or a live holder cannot be accessed.
    pub fn start_with_holder(
        paths: SessionPaths,
        build_id: String,
        executable: PathBuf,
    ) -> Result<Self, RuntimeError> {
        paths::ensure(&paths)?;
        let lock = CoreLock::acquire(&paths.core_lock, WAIT)?;
        let mut saved = Saved::load(&paths.state_file)?;
        saved.generation = saved
            .generation
            .checked_add(1)
            .ok_or(RuntimeError::Exhausted)?;
        saved.save(&paths.state_file)?;
        let runtime = Self {
            shared: Arc::new(Shared::new(paths, build_id, saved)),
            executable,
            workers: Mutex::new(BTreeMap::new()),
            _lock: lock,
        };
        runtime.adopt_existing()?;
        runtime.shared.reconcile_startup()?;
        Ok(runtime)
    }

    fn adopt_existing(&self) -> Result<(), RuntimeError> {
        let mut workers = self.workers();
        let next_id_before_adoption = self.shared.lock().saved.next_id;
        for entry in fs::read_dir(&self.shared.paths.holders_dir)? {
            let path = entry?.path();
            if path.extension() != Some(OsStr::new("sock")) {
                continue;
            }
            if let Some(worker) =
                connection::reattach(&path, &self.shared, next_id_before_adoption)?
            {
                let _previous = workers.insert(path, worker);
            }
        }
        Ok(())
    }

    fn workers(&self) -> MutexGuard<'_, BTreeMap<PathBuf, Worker>> {
        self.workers.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Lists known terminals in identifier order, including exited records.
    pub fn list(&self) -> Vec<TermInfo> {
        self.shared.lock().list()
    }

    /// Lists the holders that are currently connected.
    pub fn holders(&self) -> Vec<HolderInfo> {
        self.shared.lock().holders()
    }

    /// Writes input bytes to a terminal.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or the holder cannot accept the frame.
    pub fn input(&self, id: TermId, bytes: &[u8]) -> Result<(), RuntimeError> {
        self.link_for(id)?.send(&Msg::Input {
            term: id.0,
            bytes: bytes.to_vec(),
        })
    }

    /// Sets a terminal's geometry and saves the new size.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown, its holder is unavailable, or saving fails.
    pub fn resize(&self, id: TermId, cols: u16, rows: u16) -> Result<(), RuntimeError> {
        let _command = self.workers();
        self.link_for(id)?.send(&Msg::Resize {
            term: id.0,
            cols,
            rows,
        })?;
        let mut state = self.shared.lock();
        if let Some(term) = state.saved.terminals.get_mut(&id) {
            (term.cols, term.rows) = (cols, rows);
        }
        Ok(state.saved.save(&self.shared.paths.state_file)?)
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
    /// Returns an error if the terminal is unknown, its holder is unavailable, or saving fails.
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
        Ok(state.saved.save(&self.shared.paths.state_file)?)
    }

    /// Removes a terminal's exited record and its retained output.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown, still active, or the new state cannot be saved.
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
        let record = state.saved.terminals.remove(&id);
        if let Err(error) = state.saved.save(&self.shared.paths.state_file) {
            if let Some(record) = record {
                let _old = state.saved.terminals.insert(id, record);
            }
            return Err(error.into());
        }
        let _output = state.output.remove(&id);
        Ok(())
    }

    /// Subscribes to an atomic snapshot followed by contiguous live output.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown.
    pub fn subscribe_output(&self, id: TermId) -> Result<OutputSub, RuntimeError> {
        let mut state = self.shared.lock();
        let term = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        let live = term.exited.is_none();
        Ok(state
            .output
            .entry(id)
            .or_insert_with(|| Output::new(0))
            .subscribe(live))
    }

    /// Subscribes to subsequent terminal lifecycle and agent display events.
    pub fn subscribe_events(&self) -> EventSub {
        self.shared.lock().subscribe()
    }

    /// Updates the number of attached viewers at the terminal's holder.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or the holder cannot accept the frame.
    pub fn set_viewers(&self, id: TermId, count: u32) -> Result<(), RuntimeError> {
        self.link_for(id)?.send(&Msg::Viewers { term: id.0, count })
    }

    /// Acknowledges status reports up through the supplied sequence.
    pub fn ack(&self, id: TermId, seq: u64) {
        let mut state = self.shared.lock();
        if state.ack(id, seq) {
            let _saved = self.shared.save_logged(&state);
        }
    }

    fn link_for(&self, id: TermId) -> Result<Arc<Link>, RuntimeError> {
        let state = self.shared.lock();
        let record = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        record
            .holder_socket
            .as_ref()
            .and_then(|path| state.links.get(path))
            .filter(|_| record.exited.is_none())
            .cloned()
            .ok_or(RuntimeError::Disconnected)
    }

    /// Announces core shutdown and closes its holder connections.
    pub fn shutdown(self) {
        self.close(true);
        let _saved = self.shared.save_logged(&self.shared.lock());
    }

    /// Closes connections without Goodbye to simulate an abrupt core replacement.
    pub fn abort(self) {
        self.close(false);
    }

    fn close(&self, goodbye: bool) {
        let workers = std::mem::take(&mut *self.workers());
        for worker in workers.into_values() {
            worker.stop(goodbye);
        }
    }
}

impl Drop for Runtime {
    fn drop(&mut self) {
        self.close(false);
    }
}

fn diagnostic(message: fmt::Arguments<'_>) {
    drop(writeln!(io::stderr().lock(), "krill-daemon: {message}"));
}

fn now_ms() -> u64 {
    let elapsed = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    u64::try_from(elapsed.as_millis()).unwrap_or(u64::MAX)
}
