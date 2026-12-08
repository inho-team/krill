use std::ops::Deref;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver, RecvError, RecvTimeoutError, SyncSender, TryRecvError};
use std::sync::{Arc, Weak};
use std::time::Duration;

use krill_core::platform::ExitInfo;
use krill_core::status::book::StatusEvent;
use krill_core::tail::TailSlice;

use super::TermId;

const MAX_PENDING: usize = 4 << 20;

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
    _life: Arc<()>,
}

impl Deref for EventSub {
    type Target = Receiver<RuntimeEvent>;

    fn deref(&self) -> &Self::Target {
        &self.rx
    }
}

pub(super) struct EventSender {
    tx: SyncSender<RuntimeEvent>,
    life: Weak<()>,
}

impl EventSub {
    pub(super) fn new() -> (EventSender, Self) {
        let (tx, rx) = mpsc::sync_channel(1000);
        let life = Arc::new(());
        (
            EventSender {
                tx,
                life: Arc::downgrade(&life),
            },
            Self { rx, _life: life },
        )
    }
}

impl EventSender {
    pub(super) fn send(&self, event: RuntimeEvent) -> bool {
        self.tx.try_send(event).is_ok()
    }

    pub(super) fn is_connected(&self) -> bool {
        self.life.strong_count() != 0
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
    pending: Arc<AtomicUsize>,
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
        let _old = self.pending.fetch_sub(chunk.bytes.len(), Ordering::Relaxed);
        chunk
    }
}

pub(super) struct OutputSender {
    tx: SyncSender<OutputChunk>,
    pending: Weak<AtomicUsize>,
}

impl OutputSub {
    pub(super) fn new(tail: TailSlice) -> (OutputSender, Self) {
        let (tx, rx) = mpsc::sync_channel(1024);
        let pending = Arc::new(AtomicUsize::new(0));
        (
            OutputSender {
                tx,
                pending: Arc::downgrade(&pending),
            },
            Self {
                tail,
                live: LiveOutput { rx, pending },
            },
        )
    }
}

impl OutputSender {
    pub(super) fn is_connected(&self) -> bool {
        self.pending.strong_count() != 0
    }

    pub(super) fn send(&self, start: u64, bytes: &[u8]) -> bool {
        let Some(pending) = self.pending.upgrade() else {
            return false;
        };
        if pending.load(Ordering::Relaxed).saturating_add(bytes.len()) > MAX_PENDING {
            return false;
        }
        let _old = pending.fetch_add(bytes.len(), Ordering::Relaxed);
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
            let _old = pending.fetch_sub(bytes.len(), Ordering::Relaxed);
            false
        }
    }
}
