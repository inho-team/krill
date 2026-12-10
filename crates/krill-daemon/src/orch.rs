//! Storage-independent mailbox wake-ups for terminal agents.

use std::collections::BTreeMap;
use std::io;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use crate::platform::Wake;
use crate::runtime::{Runtime, TermId, diagnostic};

mod scheduler;
pub mod verify;
mod waiter;

pub use waiter::Waiter;

/// The unread state of one terminal mailbox.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub struct MailboxState {
    /// Number of unread messages.
    pub unread: u64,
    /// At least one unread message already has a delivered pointer.
    pub pointer_outstanding: bool,
    /// Highest unread sequence in this snapshot, or zero for an empty mailbox.
    pub through: u64,
}

/// Storage adapter for the wake engine.
///
/// Implementations must release their storage transaction before calling the engine.
pub trait Mailbox: Send + Sync {
    /// Returns an atomic snapshot of the unread messages and their pointer state.
    ///
    /// # Errors
    /// Returns an error if the mailbox could not be read.
    fn state(&self, terminal: TermId) -> io::Result<MailboxState>;

    /// Records the pointer for unread messages through the given sequence.
    ///
    /// Repeated calls for the same sequence must be harmless. Messages arriving
    /// after the snapshot must remain eligible for a later pointer.
    ///
    /// # Errors
    /// Returns an error if the delivery could not be recorded.
    fn mark_pointer_delivered(&self, terminal: TermId, through: u64) -> io::Result<()>;

    /// Returns the text to type instead of a pointer, for terminals that take mail directly.
    ///
    /// `Some` covers the unread messages through the given sequence; the following
    /// [`Mailbox::mark_pointer_delivered`] call for the same sequence must consume them.
    /// `None` keeps the pointer. The default never replaces the pointer.
    ///
    /// # Errors
    /// Returns an error if the mailbox could not be read.
    fn compose(&self, _terminal: TermId, _through: u64) -> io::Result<Option<String>> {
        Ok(None)
    }
}

/// Delivers PTY pointers or wakes registered check callers.
///
/// One worker thread exists only while there are pending attempts or Enter writes.
pub struct WakeEngine {
    inner: Arc<Inner>,
}

struct Inner {
    runtime: Weak<Runtime>,
    mailbox: Arc<dyn Mailbox>,
    state: Mutex<State>,
    available: Condvar,
}

#[derive(Default)]
struct State {
    pending: BTreeMap<TermId, Pending>,
    closing: BTreeMap<TermId, (Instant, u32)>,
    waiters: BTreeMap<TermId, usize>,
    signal: Option<Arc<Wake>>,
    stopping: bool,
}

#[derive(Clone, Copy)]
enum Pending {
    Retry(Instant),
    Enter {
        at: Instant,
        through: u64,
        deferred: bool,
    },
    Record {
        at: Instant,
        through: u64,
    },
}

impl Pending {
    fn at(self) -> Instant {
        match self {
            Self::Retry(at) | Self::Enter { at, .. } | Self::Record { at, .. } => at,
        }
    }

    fn expedite(&mut self, now: Instant) {
        match self {
            Self::Retry(at)
            | Self::Enter {
                at, deferred: true, ..
            } => *at = now,
            Self::Enter { .. } | Self::Record { .. } => {}
        }
    }
}

impl WakeEngine {
    /// Creates an idle engine. The caller retains ownership of the runtime.
    pub fn new(runtime: &Arc<Runtime>, mailbox: Arc<dyn Mailbox>) -> Self {
        Self {
            inner: Arc::new(Inner {
                runtime: Arc::downgrade(runtime),
                mailbox,
                state: Mutex::default(),
                available: Condvar::new(),
            }),
        }
    }

    /// Schedules delivery after the mailbox change has committed.
    ///
    /// # Errors
    /// Returns an error if the delivery worker could not be started.
    pub fn notify(&self, terminal: TermId) -> io::Result<()> {
        self.inner.notify(terminal)
    }

    /// Registers a caller that will consume unread mail directly.
    ///
    /// Hold the returned lease through the read transaction. Drop it when the
    /// caller leaves so unattended messages can receive a pointer.
    pub fn register_waiter(&self, terminal: TermId) -> Waiter<'_> {
        self.inner.register_waiter(terminal)
    }

    /// Schedules termination of a completed worker with its recorded holder identity.
    ///
    /// # Errors
    ///
    /// Returns an error if the scheduler cannot be started.
    pub(crate) fn close_worker_later(
        &self,
        terminal: TermId,
        holder_pid: u32,
        delay: Duration,
    ) -> io::Result<()> {
        let mut state = self.inner.lock();
        if !state.stopping {
            let _prior = state
                .closing
                .insert(terminal, (Instant::now() + delay, holder_pid));
            self.inner.start_worker(&mut state)?;
        }
        Ok(())
    }

    /// Stops scheduling and releases waiting check callers during daemon shutdown.
    pub fn shutdown(&self) {
        let mut state = self.inner.lock();
        state.stopping = true;
        state.pending.clear();
        state.closing.clear();
        self.inner.available.notify_all();
        if let Some(signal) = &state.signal {
            signal.notify();
        }
    }
}

impl Drop for WakeEngine {
    fn drop(&mut self) {
        self.shutdown();
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn notify(self: &Arc<Self>, terminal: TermId) -> io::Result<()> {
        let mut state = self.lock();
        self.available.notify_all();
        if state.stopping || state.waiters.contains_key(&terminal) {
            return Ok(());
        }
        let pending = state
            .pending
            .entry(terminal)
            .or_insert_with(|| Pending::Retry(Instant::now()));
        pending.expedite(Instant::now());
        self.start_worker(&mut state)
    }

    fn report(terminal: TermId, error: &impl std::fmt::Display) {
        diagnostic(format_args!(
            "orchestration wake-up for terminal {}: {error}",
            terminal.0
        ));
    }
}
