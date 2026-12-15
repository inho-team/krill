//! Writer thread that sends terminal input without blocking the UI thread.

use std::io;
use std::sync::mpsc::{self, SyncSender, TrySendError};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use futures::channel::mpsc::UnboundedSender;
use krill_client::attach::Stream;

use crate::text;

/// Input batches that may wait for the daemon before typing is refused.
const QUEUE: usize = 256;

/// Handle to the input writer thread; the thread ends when this is dropped.
pub struct Writer {
    queue: SyncSender<Vec<u8>>,
    error: Arc<Mutex<Option<String>>>,
}

/// Starts the writer thread for `stream`, sending `()` on `notify` when its error state changes.
///
/// # Errors
/// Returns an error when the thread cannot be spawned.
pub fn start(stream: Arc<Stream>, notify: UnboundedSender<()>) -> io::Result<Writer> {
    let (queue, pending) = mpsc::sync_channel::<Vec<u8>>(QUEUE);
    let error = Arc::new(Mutex::new(None));
    let shared = Arc::clone(&error);
    // The thread ends on its own once the writer handle is dropped.
    let _thread = thread::Builder::new()
        .name("krill-desktop-input".into())
        .spawn(move || {
            for bytes in pending {
                let result = stream
                    .write_input(&bytes)
                    .err()
                    .map(text::shell::input_not_sent);
                let mut current = shared.lock().unwrap_or_else(PoisonError::into_inner);
                if *current != result {
                    *current = result;
                    drop(notify.unbounded_send(()));
                }
            }
        })?;
    Ok(Writer { queue, error })
}

impl Writer {
    /// Queues `bytes` for the terminal.
    ///
    /// # Errors
    /// Returns a message to show when the queue is full or the writer has stopped.
    pub fn send(&self, bytes: Vec<u8>) -> Result<(), String> {
        self.queue.try_send(bytes).map_err(|error| match error {
            TrySendError::Full(_) => text::shell::INPUT_BACKED_UP.get().to_owned(),
            TrySendError::Disconnected(_) => text::shell::INPUT_DISCONNECTED.get().to_owned(),
        })
    }

    /// Returns the last delivery failure, cleared by the next successful write.
    #[must_use]
    pub fn error(&self) -> Option<String> {
        self.error
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .clone()
    }
}
