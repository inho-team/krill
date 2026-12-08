use std::ops::Deref;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvError, RecvTimeoutError, SyncSender, TryRecvError};
use std::sync::{Arc, Weak};
use std::time::Duration;

use krill_core::platform::ExitInfo;
use krill_core::status::book::StatusEvent;
use krill_core::tail::TailSlice;
use krill_protocol::wire::MAX_PENDING;

use super::TermId;

/// A change to the terminal registry or the visible agent state.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum RuntimeEvent {
    /// A program was started for this terminal.
    Created(TermId),
    /// The terminal reached its final state.
    Exited(TermId, ExitInfo),
    /// The visible agent status changed.
    Status(StatusEvent),
}

/// A bounded stream of events, disconnected when 1,000 unread events accumulate.
pub struct EventSub {
    rx: Receiver<RuntimeEvent>,
    missed: Arc<AtomicBool>,
}

impl Deref for EventSub {
    type Target = Receiver<RuntimeEvent>;

    fn deref(&self) -> &Self::Target {
        &self.rx
    }
}

pub(super) struct EventSender {
    tx: SyncSender<RuntimeEvent>,
    missed: Weak<AtomicBool>,
}

impl EventSub {
    pub(super) fn new() -> (EventSender, Self) {
        let (tx, rx) = mpsc::sync_channel(1000);
        let missed = Arc::new(AtomicBool::new(false));
        (
            EventSender {
                tx,
                missed: Arc::downgrade(&missed),
            },
            Self { rx, missed },
        )
    }

    pub(crate) fn missed(&self) -> bool {
        self.missed.load(Ordering::Acquire)
    }
}

impl EventSender {
    pub(super) fn send(&self, event: RuntimeEvent) -> bool {
        match self.tx.try_send(event) {
            Ok(()) => true,
            Err(mpsc::TrySendError::Full(_)) => {
                if let Some(missed) = self.missed.upgrade() {
                    missed.store(true, Ordering::Release);
                }
                false
            }
            Err(mpsc::TrySendError::Disconnected(_)) => false,
        }
    }

    pub(super) fn is_connected(&self) -> bool {
        self.missed.strong_count() != 0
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
    rx: Receiver<OutputChunk>,
    queue: Arc<OutputQueue>,
}

struct OutputQueue {
    pending: AtomicUsize,
    lagged: AtomicBool,
}

impl LiveOutput {
    /// Waits for the next output chunk.
    ///
    /// # Errors
    ///
    /// Returns a receive error after remaining chunks have been drained from a closed subscription.
    pub fn recv(&self) -> Result<OutputChunk, RecvError> {
        self.rx.recv().map(|chunk| self.consumed(chunk))
    }

    /// Waits for the next output chunk for up to the supplied duration.
    ///
    /// # Errors
    ///
    /// Returns a receive error when the queue closes or the wait times out.
    pub fn recv_timeout(&self, timeout: Duration) -> Result<OutputChunk, RecvTimeoutError> {
        self.rx
            .recv_timeout(timeout)
            .map(|chunk| self.consumed(chunk))
    }

    /// Receives a queued chunk without waiting.
    ///
    /// # Errors
    ///
    /// Returns a receive error when the queue is empty or disconnected.
    pub fn try_recv(&self) -> Result<OutputChunk, TryRecvError> {
        self.rx.try_recv().map(|chunk| self.consumed(chunk))
    }

    fn consumed(&self, chunk: OutputChunk) -> OutputChunk {
        self.consume(chunk.bytes.len());
        chunk
    }

    /// Retains the chunk's charge until the framed writer actually sends it.
    pub(crate) fn try_recv_pending(&self) -> Result<OutputChunk, TryRecvError> {
        self.rx.try_recv()
    }

    pub(crate) fn consume(&self, bytes: usize) {
        let _old = self.queue.pending.fetch_sub(bytes, Ordering::Relaxed);
    }

    pub(crate) fn lagged(&self) -> bool {
        self.queue.lagged.load(Ordering::Acquire)
    }
}

pub(super) struct OutputSender {
    tx: SyncSender<OutputChunk>,
    queue: Weak<OutputQueue>,
}

impl OutputSub {
    pub(super) fn new(tail: TailSlice, track_replay: bool) -> (OutputSender, Self) {
        let (tx, rx) = mpsc::sync_channel(1024);
        let replay_bytes = if track_replay { tail.bytes.len() } else { 0 };
        let queue = Arc::new(OutputQueue {
            pending: AtomicUsize::new(replay_bytes),
            lagged: AtomicBool::new(false),
        });
        (
            OutputSender {
                tx,
                queue: Arc::downgrade(&queue),
            },
            Self {
                tail,
                live: LiveOutput { rx, queue },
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
            queue.lagged.store(true, Ordering::Release);
        }
    }

    pub(super) fn send(&self, start: u64, bytes: &[u8]) -> bool {
        let Some(queue) = self.queue.upgrade() else {
            return false;
        };
        if queue
            .pending
            .load(Ordering::Relaxed)
            .saturating_add(bytes.len())
            > MAX_PENDING
        {
            queue.lagged.store(true, Ordering::Release);
            return false;
        }
        let _old = queue.pending.fetch_add(bytes.len(), Ordering::Relaxed);
        if self
            .tx
            .try_send(OutputChunk {
                start,
                bytes: bytes.to_vec(),
            })
            .is_ok()
        {
            true
        } else {
            let _old = queue.pending.fetch_sub(bytes.len(), Ordering::Relaxed);
            queue.lagged.store(true, Ordering::Release);
            false
        }
    }
}
