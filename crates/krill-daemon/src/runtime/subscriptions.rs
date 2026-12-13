use std::collections::VecDeque;
use std::ops::Deref;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvError, RecvTimeoutError, SyncSender, TryRecvError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError, Weak};
use std::time::Duration;

use krill_core::platform::ExitInfo;
use krill_core::status::book::StatusEvent;
use krill_core::tail::TailSlice;
use krill_protocol::power::PowerMode;
use krill_protocol::size::TermSize;
use krill_protocol::wire::MAX_PENDING;

use crate::platform::Wake;

use super::TermId;

/// A change to daemon-owned domain data that has no terminal behind it.
///
/// Handlers publish one after the change commits, through `Runtime::publish_domain`.
/// Events carry identifiers only; subscribers fetch the data over RPC.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DomainEvent {
    /// A bot was created, changed or archived.
    Bot {
        /// Bot that changed.
        name: String,
    },
    /// A ticket changed.
    Ticket {
        /// Ticket that changed.
        id: i64,
    },
    /// A user Inbox item changed.
    Inbox {
        /// Item that changed.
        id: i64,
    },
    /// A Git write changed a worktree.
    Git {
        /// Worktree root.
        root: String,
    },
    /// A git job finished.
    GitJob {
        /// Job number.
        job: u64,
        /// Worktree root.
        root: String,
    },
    /// A scheduled job run changed.
    Job {
        /// Job whose run changed.
        id: i64,
        /// Run that changed.
        run: i64,
        /// Run status name.
        status: String,
    },
    /// A wiki change batch became ready for review, was applied or was rejected.
    Wiki {
        /// Event kind: `batch_ready`, `applied` or `rejected`.
        kind: &'static str,
        /// Batch the event concerns.
        batch: i64,
    },
    /// The roster of daemon peers changed.
    #[cfg(unix)]
    HostsChanged,
    /// Shared refs moved locally in a synchronization session.
    #[cfg(unix)]
    WikiSynced {
        /// Names of the received refs.
        refs: Vec<String>,
    },
}

/// A change to the terminal registry or the visible agent state.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum RuntimeEvent {
    /// Daemon-owned domain data changed.
    Domain(DomainEvent),
    /// Agent session or response card changed.
    Agent {
        /// Terminal whose agent metadata changed.
        id: TermId,
    },
    /// The shared layout document changed.
    Layout {
        /// Newly committed revision.
        rev: u64,
    },
    /// A program was started for this terminal.
    Created(TermId),
    /// The terminal reached its final state.
    Exited(TermId, ExitInfo),
    /// The visible agent status changed.
    Status(StatusEvent),
    /// An index pass over session logs finished.
    UsageIndexed,
    /// A provider's known rate limits changed.
    Usage {
        /// Provider whose limits changed.
        provider: krill_protocol::usage::UsageProvider,
    },
    /// An agent CLI update started or finished.
    AgentUpdate {
        /// Agent being updated.
        agent: krill_protocol::agent_update::UpdateAgent,
        /// Whether the update is still running.
        running: bool,
    },
    /// Sleep prevention mode or state changed.
    Power {
        /// Selected mode.
        mode: PowerMode,
        /// Whether idle system sleep is prevented right now.
        active: bool,
    },
    /// Size ownership or geometry changed.
    Size {
        /// Terminal whose size changed.
        id: TermId,
        /// New size ownership.
        size: TermSize,
        /// Width in columns.
        cols: u16,
        /// Height in rows.
        rows: u16,
    },
}

/// A bounded stream of events, disconnected when 1,000 unread events accumulate.
pub struct EventSub {
    rx: Receiver<RuntimeEvent>,
    state: Arc<EventState>,
}

struct EventState {
    missed: AtomicBool,
    wake: Option<Weak<Wake>>,
}

impl Deref for EventSub {
    type Target = Receiver<RuntimeEvent>;

    fn deref(&self) -> &Self::Target {
        &self.rx
    }
}

pub(super) struct EventSender {
    tx: SyncSender<RuntimeEvent>,
    state: Weak<EventState>,
}

impl EventSub {
    pub(super) fn new(wake: Option<Weak<Wake>>) -> (EventSender, Self) {
        let (tx, rx) = mpsc::sync_channel(1000);
        let state = Arc::new(EventState {
            missed: AtomicBool::new(false),
            wake,
        });
        (
            EventSender {
                tx,
                state: Arc::downgrade(&state),
            },
            Self { rx, state },
        )
    }

    pub(crate) fn missed(&self) -> bool {
        self.state.missed.load(Ordering::Acquire)
    }
}

impl EventSender {
    pub(super) fn send(&self, event: RuntimeEvent) -> bool {
        let Some(state) = self.state.upgrade() else {
            return false;
        };
        match self.tx.try_send(event) {
            Ok(()) => {
                notify(state.wake.as_ref());
                true
            }
            Err(mpsc::TrySendError::Full(_)) => {
                state.missed.store(true, Ordering::Release);
                notify(state.wake.as_ref());
                false
            }
            Err(mpsc::TrySendError::Disconnected(_)) => false,
        }
    }

    pub(super) fn is_connected(&self) -> bool {
        self.state.strong_count() != 0
    }
}

/// A snapshot and the subsequent terminal output from the same subscription point.
pub struct OutputSub {
    /// Buffered output at subscription time.
    pub tail: TailSlice,
    /// Live output immediately following the snapshot.
    pub live: LiveOutput,
}

/// A contiguous chunk of new terminal output at its absolute byte offset.
#[derive(Debug, Eq, PartialEq)]
pub struct OutputChunk {
    /// Offset of the first byte in this chunk.
    pub start: u64,
    /// Raw terminal output bytes.
    pub bytes: Vec<u8>,
}

/// A receiver disconnected if it falls behind the bounded output queue.
pub struct LiveOutput {
    queue: Arc<OutputQueue>,
}

struct OutputQueue {
    state: Mutex<PendingOutput>,
    ready: Condvar,
    wake: Option<Weak<Wake>>,
}

#[derive(Default)]
struct PendingOutput {
    chunks: VecDeque<OutputChunk>,
    bytes: usize,
    closed: bool,
    lagged: bool,
}

impl PendingOutput {
    fn waiting(&self) -> bool {
        self.chunks.is_empty() && !self.closed
    }

    fn push(&mut self, start: u64, bytes: &[u8]) {
        const CHUNK_BYTES: usize = 16 * 1024;
        if let Some(chunk) = self.chunks.back_mut()
            && chunk.bytes.len().saturating_add(bytes.len()) <= CHUNK_BYTES
            && chunk.start.checked_add(chunk.bytes.len() as u64) == Some(start)
        {
            chunk.bytes.extend_from_slice(bytes);
        } else {
            self.chunks.push_back(OutputChunk {
                start,
                bytes: bytes.to_vec(),
            });
        }
        self.bytes += bytes.len();
    }
}

impl OutputQueue {
    fn lock(&self) -> MutexGuard<'_, PendingOutput> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn notify(&self) {
        self.ready.notify_all();
        notify(self.wake.as_ref());
    }
}

impl LiveOutput {
    /// Waits for the next output chunk.
    ///
    /// # Errors
    ///
    /// Returns a receive error after remaining chunks have been drained from a closed subscription.
    pub fn recv(&self) -> Result<OutputChunk, RecvError> {
        let mut state = self
            .queue
            .ready
            .wait_while(self.queue.lock(), |state| state.waiting())
            .unwrap_or_else(PoisonError::into_inner);
        take_consumed(&mut state).ok_or(RecvError)
    }

    /// Waits for the next output chunk for up to the supplied duration.
    ///
    /// # Errors
    ///
    /// Returns a receive error when the queue closes or the wait times out.
    pub fn recv_timeout(&self, timeout: Duration) -> Result<OutputChunk, RecvTimeoutError> {
        let (mut state, _) = self
            .queue
            .ready
            .wait_timeout_while(self.queue.lock(), timeout, |state| state.waiting())
            .unwrap_or_else(PoisonError::into_inner);
        take_consumed(&mut state).ok_or(if state.closed {
            RecvTimeoutError::Disconnected
        } else {
            RecvTimeoutError::Timeout
        })
    }

    /// Receives a queued chunk without waiting.
    ///
    /// # Errors
    ///
    /// Returns a receive error when the queue is empty or disconnected.
    pub fn try_recv(&self) -> Result<OutputChunk, TryRecvError> {
        let mut state = self.queue.lock();
        take_consumed(&mut state).ok_or(recv_error(&state))
    }

    /// Retains the chunk's charge until the framed writer actually sends it.
    pub(crate) fn try_recv_pending(&self) -> Result<OutputChunk, TryRecvError> {
        let mut state = self.queue.lock();
        state.chunks.pop_front().ok_or(recv_error(&state))
    }

    pub(crate) fn consume(&self, bytes: usize) {
        self.queue.lock().bytes -= bytes;
    }

    pub(crate) fn lagged(&self) -> bool {
        self.queue.lock().lagged
    }

    pub(crate) fn wake(&self) -> Option<Weak<Wake>> {
        self.queue.wake.clone()
    }
}

pub(super) struct OutputSender {
    queue: Weak<OutputQueue>,
}

impl OutputSub {
    pub(super) fn new(
        tail: TailSlice,
        track_replay: bool,
        wake: Option<Weak<Wake>>,
    ) -> (OutputSender, Self) {
        let replay_bytes = if track_replay { tail.bytes.len() } else { 0 };
        let queue = Arc::new(OutputQueue {
            state: Mutex::new(PendingOutput {
                bytes: replay_bytes,
                ..PendingOutput::default()
            }),
            ready: Condvar::new(),
            wake,
        });
        (
            OutputSender {
                queue: Arc::downgrade(&queue),
            },
            Self {
                tail,
                live: LiveOutput { queue },
            },
        )
    }
}

impl OutputSender {
    pub(super) fn is_connected(&self) -> bool {
        self.queue.strong_count() != 0
    }

    pub(super) fn mark_lagged(&self) {
        if let Some(queue) = self.queue.upgrade() {
            queue.lock().lagged = true;
            queue.notify();
        }
    }

    pub(super) fn send(&self, start: u64, bytes: &[u8]) -> bool {
        let Some(queue) = self.queue.upgrade() else {
            return false;
        };
        let mut state = queue.lock();
        let fits = state.bytes.saturating_add(bytes.len()) <= MAX_PENDING;
        if fits {
            state.push(start, bytes);
        } else {
            state.lagged = true;
        }
        drop(state);
        queue.notify();
        fits
    }
}

impl Drop for OutputSender {
    fn drop(&mut self) {
        if let Some(queue) = self.queue.upgrade() {
            queue.lock().closed = true;
            queue.notify();
        }
    }
}

fn take_consumed(state: &mut PendingOutput) -> Option<OutputChunk> {
    let chunk = state.chunks.pop_front()?;
    state.bytes -= chunk.bytes.len();
    Some(chunk)
}

fn recv_error(state: &PendingOutput) -> TryRecvError {
    if state.closed {
        TryRecvError::Disconnected
    } else {
        TryRecvError::Empty
    }
}

fn notify(wake: Option<&Weak<Wake>>) {
    if let Some(wake) = wake.and_then(Weak::upgrade) {
        wake.notify();
    }
}

#[cfg(test)]
mod tests {
    use krill_core::tail::TailSlice;

    use super::OutputSub;

    #[test]
    fn many_small_chunks_do_not_lag_viewer() {
        let (sender, output) = OutputSub::new(
            TailSlice {
                start: 0,
                bytes: Vec::new(),
                lost: false,
            },
            true,
            None,
        );
        for offset in 0..5000 {
            assert!(sender.send(offset, b"x"));
        }
        let mut total = 0;
        while let Ok(chunk) = output.live.try_recv_pending() {
            assert_eq!(chunk.start, total);
            output.live.consume(chunk.bytes.len());
            total += chunk.bytes.len() as u64;
        }
        assert_eq!(total, 5000);
        assert!(!output.live.lagged());
        assert!(sender.send(total, b"live"));
    }
}
