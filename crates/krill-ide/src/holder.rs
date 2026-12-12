// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder.rs, Apache-2.0.
//! PTY ownership and replay across core connections.

mod connection;
mod query;
mod term;
#[cfg(test)]
mod tests;

use std::collections::BTreeMap;
use std::error::Error;
use std::fmt;
use std::io;
use std::path::PathBuf;
use std::process;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use crate::terminal_archive::Archive;
use krill_core::platform::{self, Listener, PlatformError, Stream};

use connection::{Connection, Peer};
use term::{PendingSpawn, Term};

const FIRST_BACKOFF: Duration = Duration::from_secs(1);
const MAX_BACKOFF: Duration = Duration::from_secs(5);
const GOODBYE_TIMEOUT: Duration = Duration::from_millis(200);

/// Configuration of a holder and its core recovery policy.
pub struct HolderConfig {
    /// Build identifier included in the handshake.
    pub build_id: String,
    /// Path of the bound listener to remove when the holder stops.
    pub socket_path: PathBuf,
    /// Time allowed for initial startup and for reconnecting after a disconnect.
    pub grace: Duration,
    /// Executable to run with `serve` when a disconnected holder still has terminals.
    pub restart_core: Option<PathBuf>,
    /// Disk history for terminals owned by this session.
    pub archive: Option<Archive>,
}

/// The reason a holder stopped normally.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HolderExit {
    /// No terminals or pending spawns remain.
    Empty,
    /// Reserved for an explicit shutdown of the holder.
    Released,
}

/// The holder could not start, accept connections, or clean up its endpoint.
#[derive(Debug)]
pub enum HolderError {
    /// The listener failed while accepting a new connection.
    Accept(PlatformError),
    /// The listener thread could not be started.
    Thread(io::Error),
    /// The socket path could not be removed.
    RemoveSocket(io::Error),
}

impl fmt::Display for HolderError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Accept(error) => write!(formatter, "holder accept failed: {error}"),
            Self::Thread(error) => write!(formatter, "holder listener thread failed: {error}"),
            Self::RemoveSocket(error) => write!(formatter, "holder socket removal failed: {error}"),
        }
    }
}

impl Error for HolderError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Accept(error) => Some(error),
            Self::Thread(error) | Self::RemoveSocket(error) => Some(error),
        }
    }
}

/// Serves the bound listener until the holder has no retained terminals or pending spawns.
///
/// The listener must be bound at `cfg.socket_path`. A compatible `Hello` can
/// take over if its generation is at least as high as every previously
/// accepted generation. The first spawn must arrive within the startup grace
/// period.
///
/// # Errors
///
/// Returns an error if the listener thread cannot start, the listener fails,
/// or the socket path cannot be removed on exit. If the listener fails while
/// terminal programs are running, waits for them to exit before returning.
pub fn run(listener: Listener, cfg: HolderConfig) -> Result<HolderExit, HolderError> {
    run_with_accept(listener, cfg, Listener::accept)
}

fn run_with_accept(
    listener: Listener,
    cfg: HolderConfig,
    accept: impl Fn(&Listener) -> Result<Stream, PlatformError> + Send + 'static,
) -> Result<HolderExit, HolderError> {
    let holder = Arc::new(Holder {
        state: Mutex::new(State::new(cfg.grace)),
        changed: Condvar::new(),
        cfg,
    });
    let acceptor = Arc::clone(&holder);
    let listener = Arc::new(listener);
    let incoming = Arc::clone(&listener);
    let acceptor = thread::Builder::new()
        .name("holder-accept".into())
        .spawn(move || {
            acceptor.accept_connections(|| accept(&incoming));
        });
    let acceptor = acceptor.map_err(HolderError::Thread).inspect_err(|_| {
        drop(std::fs::remove_file(&holder.cfg.socket_path));
    })?;
    let result = holder.supervise();
    let removed = std::fs::remove_file(&holder.cfg.socket_path);
    listener.wake();
    holder.changed.notify_all();
    drop(acceptor.join());
    drop(listener);
    holder.finish();
    if result.is_err() {
        holder.wait_for_programs();
    }
    result?;
    match removed {
        Ok(()) => Ok(HolderExit::Empty),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(HolderExit::Empty),
        Err(error) => Err(HolderError::RemoveSocket(error)),
    }
}

struct State {
    terms: BTreeMap<u32, Term>,
    spawns: BTreeMap<u32, PendingSpawn>,
    releases: usize,
    core: Option<Connection>,
    highest_core_generation: u64,
    pending: BTreeMap<u64, Peer>,
    next_peer: u64,
    accept_error: Option<PlatformError>,
    startup: Option<Instant>,
    draining: bool,
    lifecycle: Lifecycle,
    core_left: Instant,
    restart_delay: Duration,
    backoff: Duration,
}

#[derive(PartialEq, Eq)]
enum Lifecycle {
    Running,
    Stopping,
    Closing,
}

impl State {
    fn new(grace: Duration) -> Self {
        let now = Instant::now();
        Self {
            terms: BTreeMap::new(),
            spawns: BTreeMap::new(),
            releases: 0,
            core: None,
            highest_core_generation: 0,
            pending: BTreeMap::new(),
            next_peer: 0,
            accept_error: None,
            startup: Some(now),
            draining: false,
            lifecycle: Lifecycle::Running,
            core_left: now,
            restart_delay: grace,
            backoff: FIRST_BACKOFF,
        }
    }

    fn owns_core(&self, peer: u64) -> bool {
        self.core.as_ref().is_some_and(|core| core.peer.id == peer)
    }

    fn empty_delay(&self, grace: Duration) -> Option<Duration> {
        if self.terms.is_empty() && self.spawns.is_empty() && self.releases == 0 {
            return Some(self.startup.map_or(Duration::ZERO, |since| {
                grace.saturating_sub(since.elapsed())
            }));
        }
        None
    }

    fn reset_viewers(&mut self) {
        for term in self.terms.values_mut() {
            term.viewers = 0;
        }
        for spawn in self.spawns.values_mut() {
            spawn.viewers = 0;
        }
    }
}

struct Holder {
    state: Mutex<State>,
    changed: Condvar,
    cfg: HolderConfig,
}

#[derive(Default)]
struct Restarted(Option<process::Child>);

impl Restarted {
    fn reap(&mut self) {
        if self
            .0
            .as_mut()
            .is_some_and(|child| !matches!(child.try_wait(), Ok(None)))
        {
            self.0 = None;
        }
    }
}

impl Drop for Restarted {
    fn drop(&mut self) {
        self.reap();
        if let Some(mut child) = self.0.take() {
            drop(
                thread::Builder::new()
                    .name("holder-reap-core".into())
                    .spawn(move || {
                        drop(child.wait());
                    }),
            );
        }
    }
}

impl Holder {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait<'a>(&self, state: MutexGuard<'a, State>) -> MutexGuard<'a, State> {
        self.changed
            .wait(state)
            .unwrap_or_else(PoisonError::into_inner)
    }

    fn wait_for<'a>(&self, state: MutexGuard<'a, State>, delay: Duration) -> MutexGuard<'a, State> {
        self.changed
            .wait_timeout(state, delay)
            .unwrap_or_else(PoisonError::into_inner)
            .0
    }

    fn supervise(&self) -> Result<(), HolderError> {
        let mut restarted = Restarted::default();
        let mut state = self.lock();
        loop {
            if let Some(error) = state.accept_error.take() {
                state.lifecycle = Lifecycle::Stopping;
                return Err(HolderError::Accept(error));
            }
            let remaining = state.empty_delay(self.cfg.grace);
            if remaining == Some(Duration::ZERO) {
                state.lifecycle = Lifecycle::Stopping;
                return Ok(());
            }
            if let Some(remaining) = remaining {
                state = self.wait_for(state, remaining);
            } else if !state.terms.is_empty()
                && state.core.is_none()
                && self.cfg.restart_core.is_some()
            {
                state = self.recover_core(state, &mut restarted);
            } else if restarted.0.is_some() {
                state = self.wait_for(state, FIRST_BACKOFF);
                drop(state);
                restarted.reap();
                state = self.lock();
            } else {
                state = self.wait(state);
            }
        }
    }

    fn recover_core<'a>(
        &'a self,
        mut state: MutexGuard<'a, State>,
        child: &mut Restarted,
    ) -> MutexGuard<'a, State> {
        let delay = state
            .restart_delay
            .saturating_sub(state.core_left.elapsed());
        if !delay.is_zero() {
            return self.wait_for(state, delay);
        }
        state.core_left = Instant::now();
        state.restart_delay = state.backoff;
        state.backoff = (state.backoff * 2).min(MAX_BACKOFF);
        drop(state);

        child.reap();
        if child.0.is_none() {
            child.0 = self
                .cfg
                .restart_core
                .as_deref()
                .and_then(|exe| platform::start_detached(exe).ok());
        }
        self.lock()
    }

    fn finish(&self) {
        let mut state = self.lock();
        state.lifecycle = Lifecycle::Closing;
        // The writer gives a responsive core the final frame; a stalled peer cannot keep us alive.
        self.changed.notify_all();
        let started = Instant::now();
        let pending = std::mem::take(&mut state.pending);
        drop(state);
        for peer in pending.into_values() {
            connection::goodbye(peer.stream);
        }
        let mut state = self.lock();
        while state.core.is_some() {
            let delay = GOODBYE_TIMEOUT.saturating_sub(started.elapsed());
            if delay.is_zero() {
                break;
            }
            state = self.wait_for(state, delay);
        }
        let core = state.core.take();
        drop(state);
        if let Some(core) = core {
            core.peer.stream.shutdown();
        }
        self.changed.notify_all();
    }

    fn wait_for_programs(&self) {
        let mut state = self.lock();
        // Closing the last master descriptor would hang up the terminal even without a signal.
        while !state.spawns.is_empty()
            || state.releases != 0
            || state.terms.values().any(Term::running)
        {
            state = self.wait(state);
        }
    }
}
