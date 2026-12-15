//! Live chat transcript subscriptions exported to Flutter.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};

use anyhow::{Result, anyhow, bail};
use flutter_rust_bridge::frb;
use krill_client::events::EventLines;
use krill_protocol::agent::CHAT_SUBSCRIBE;
use serde_json::Value;

use super::{ChatRowView, WireRow};
use crate::api::rpc::convert::unsigned;
use crate::api::session::{RPC_TIMEOUT, Session, rpc_error};
use crate::frb_generated::StreamSink;

/// One update on a chat subscription.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ChatUpdateView {
    /// A transcript row, read like a `chat.history` row.
    Entry(ChatRowView),
    /// The transcript was replaced or truncated; cursors restart at zero.
    Reset,
    /// Every entry available so far has been sent.
    CaughtUp,
    /// One line could not be read and was skipped; later updates follow.
    ///
    /// Sent as data rather than a stream error, because a Flutter stream
    /// ends at its first error.
    Skipped {
        /// Why the line was unreadable (`decode:` or `range:` text).
        reason: String,
    },
}

/// Receives each update; returns false once nobody is listening.
type ChatEmit = Box<dyn FnMut(Result<ChatUpdateView>) -> bool + Send>;

/// An open chat subscription whose reader starts with [`ChatChannel::updates`].
///
/// Closing or dropping it closes the daemon channel, which ends the reader
/// even while the agent is idle.
#[frb(opaque)]
pub struct ChatChannel {
    lines: Arc<EventLines>,
    closed: Arc<AtomicBool>,
    reader: Mutex<Option<JoinHandle<()>>>,
    started: AtomicBool,
}

impl Session {
    /// Opens a chat subscription for terminal `id`, resuming after `cursor`.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request
    /// (for example `no_transcript`), `range:cursor:<value>` for a negative
    /// cursor, or a transport error.
    pub fn chat_subscribe(&self, id: u32, cursor: Option<i64>) -> Result<ChatChannel> {
        let cursor = cursor.map(|value| unsigned(value, "cursor")).transpose()?;
        let lines = EventLines::chat(self.client(), id, cursor, RPC_TIMEOUT).map_err(rpc_error)?;
        Ok(ChatChannel {
            lines: Arc::new(lines),
            closed: Arc::new(AtomicBool::new(false)),
            reader: Mutex::new(None),
            started: AtomicBool::new(false),
        })
    }
}

impl ChatChannel {
    /// Delivers updates to the sink until the channel closes.
    ///
    /// A malformed entry arrives as [`ChatUpdateView::Skipped`] and reading
    /// continues; an unexpected end of the channel arrives as a final
    /// `closed:` error, which ends the stream.
    ///
    /// # Errors
    /// Returns an error if updates were already started or the reader thread
    /// cannot start.
    pub fn updates(&self, sink: StreamSink<ChatUpdateView>) -> Result<()> {
        self.relay_with(Box::new(move |update| match update {
            Ok(update) => sink.add(update).is_ok(),
            Err(error) => sink.add_error(error).is_ok(),
        }))
    }

    /// Starts the reader thread with a custom receiver, which returns false
    /// once nobody is listening; [`Self::updates`] uses it with a Flutter sink.
    ///
    /// # Errors
    /// Returns an error if updates were already started or the reader thread
    /// cannot start.
    #[frb(ignore)]
    pub fn relay_with(&self, mut emit: ChatEmit) -> Result<()> {
        if self.started.swap(true, Ordering::AcqRel) {
            bail!("chat updates already started");
        }
        let lines = Arc::clone(&self.lines);
        let closed = Arc::clone(&self.closed);
        let handle = thread::Builder::new()
            .name("krill-bridge-chat".into())
            .spawn(move || relay(&lines, &closed, &mut emit))?;
        *lock(&self.reader) = Some(handle);
        Ok(())
    }

    /// Closes the channel and ends its reader; later calls do nothing.
    ///
    /// Returns without waiting: closing the daemon channel writes to the
    /// socket, so it and the reader join run on a one-shot thread.
    #[frb(sync)]
    pub fn close(&self) {
        drop(self.shut());
    }

    fn shut(&self) -> Option<JoinHandle<()>> {
        // Set before the background close so the reader treats the coming
        // channel error as an intended shutdown.
        if self.closed.swap(true, Ordering::AcqRel) {
            return None;
        }
        let lines = Arc::clone(&self.lines);
        let reader = lock(&self.reader).take();
        in_background(move || {
            lines.close();
            if let Some(reader) = reader {
                drop(reader.join());
            }
        })
    }
}

/// Runs `task` on a one-shot thread so the caller never waits on the socket.
///
/// Falls back to running it inline when the thread cannot be spawned.
fn in_background(task: impl FnOnce() + Send + 'static) -> Option<JoinHandle<()>> {
    let slot = Arc::new(Mutex::new(Some(task)));
    let shared = Arc::clone(&slot);
    let spawned = thread::Builder::new()
        .name("krill-bridge-chat-close".into())
        .spawn(move || {
            if let Some(task) = lock(&shared).take() {
                task();
            }
        });
    if let Ok(handle) = spawned {
        return Some(handle);
    }
    if let Some(task) = lock(&slot).take() {
        task();
    }
    None
}

impl Drop for ChatChannel {
    fn drop(&mut self) {
        drop(self.shut());
    }
}

/// Reads lines until the channel closes or the receiver goes away.
fn relay(lines: &EventLines, closed: &AtomicBool, emit: &mut ChatEmit) {
    loop {
        let line = match lines.next_line() {
            Ok(line) => line,
            Err(error) => {
                if !closed.load(Ordering::Acquire) {
                    // The reader ends either way, so the receiver's answer does not matter.
                    let _listening = emit(Err(anyhow!("closed:{error}")));
                }
                return;
            }
        };
        let Some(update) = relay_update(&line) else {
            continue;
        };
        if !emit(Ok(update)) {
            // Flutter stopped listening; release the daemon channel now.
            closed.store(true, Ordering::Release);
            lines.close();
            return;
        }
    }
}

/// Turns one chat line into the update to relay, reporting an unreadable
/// line as [`ChatUpdateView::Skipped`] so the stream keeps going.
fn relay_update(line: &str) -> Option<ChatUpdateView> {
    chat_update(line).unwrap_or_else(|error| {
        Some(ChatUpdateView::Skipped {
            reason: error.to_string(),
        })
    })
}

/// Decodes one chat line; event types this app does not know are skipped,
/// as the Dart reader skipped them.
///
/// # Errors
/// Returns `decode:chat.subscribe:<error>` for malformed JSON or entries, or
/// `range:cursor:<value>` for a cursor that does not fit an integer.
fn chat_update(line: &str) -> Result<Option<ChatUpdateView>> {
    let decode = |error: serde_json::Error| anyhow!("decode:{CHAT_SUBSCRIBE}:{error}");
    let event: Value = serde_json::from_str(line).map_err(decode)?;
    Ok(match event.get("type").and_then(Value::as_str) {
        Some("entry") => {
            let row: WireRow = serde_json::from_value(event).map_err(decode)?;
            Some(ChatUpdateView::Entry(row.into_view(CHAT_SUBSCRIBE)?))
        }
        Some("reset") => Some(ChatUpdateView::Reset),
        Some("caught_up") => Some(ChatUpdateView::CaughtUp),
        _ => None,
    })
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc;
    use std::thread;
    use std::time::{Duration, Instant};

    use super::{ChatUpdateView, chat_update, in_background, relay_update};
    use crate::api::chat::{ChatItemView, ChatRoleView, ChatRowView};

    #[test]
    fn chat_update_reads_entries_like_history_rows() {
        assert_eq!(
            chat_update(
                r#"{"type":"entry","cursor":12,"at":"t","truncated":true,
                "item":{"type":"message","role":"system","text":"hi"}}"#
            )
            .unwrap(),
            Some(ChatUpdateView::Entry(ChatRowView {
                cursor: 12,
                item: ChatItemView::Message {
                    role: ChatRoleView::Assistant,
                    text: "hi".into()
                },
                truncated: true,
            }))
        );
        assert_eq!(
            chat_update(r#"{"type":"entry","cursor":1,"item":{"type":"thinking"}}"#).unwrap(),
            Some(ChatUpdateView::Entry(ChatRowView {
                cursor: 1,
                item: ChatItemView::Unknown {
                    kind: "thinking".into()
                },
                truncated: false,
            }))
        );
        assert_eq!(
            chat_update(r#"{"type":"reset"}"#).unwrap(),
            Some(ChatUpdateView::Reset)
        );
        assert_eq!(
            chat_update(r#"{"type":"caught_up"}"#).unwrap(),
            Some(ChatUpdateView::CaughtUp)
        );
        assert_eq!(chat_update(r#"{"type":"later_kind"}"#).unwrap(), None);
    }

    #[test]
    fn chat_update_rejects_malformed_entries() {
        for (line, prefix) in [
            (
                r#"{"type":"entry","item":{"type":"tool_call"}}"#,
                "decode:chat.subscribe:",
            ),
            (r#"{"type":"entry","cursor":1}"#, "decode:chat.subscribe:"),
            (
                r#"{"type":"entry","cursor":1,"item":{"type":"message"}}"#,
                "decode:chat.subscribe:",
            ),
            (
                r#"{"type":"entry","cursor":18446744073709551615,"item":{}}"#,
                "range:cursor:",
            ),
            ("{oops", "decode:chat.subscribe:"),
        ] {
            let error = chat_update(line).unwrap_err().to_string();
            assert!(error.starts_with(prefix), "{line}: {error}");
        }
    }

    #[test]
    fn relay_skips_an_unreadable_line_and_keeps_the_next_one() {
        let skipped = relay_update(r#"{"type":"entry","cursor":1}"#);
        assert!(
            matches!(&skipped, Some(ChatUpdateView::Skipped { reason })
                if reason.starts_with("decode:chat.subscribe:")),
            "{skipped:?}"
        );
        let range = relay_update(r#"{"type":"entry","cursor":18446744073709551615,"item":{}}"#);
        assert!(
            matches!(&range, Some(ChatUpdateView::Skipped { reason })
                if reason.starts_with("range:cursor:")),
            "{range:?}"
        );
        assert!(matches!(
            relay_update(r#"{"type":"entry","cursor":2,"item":{"type":"thinking"}}"#),
            Some(ChatUpdateView::Entry(ChatRowView { cursor: 2, .. }))
        ));
        assert_eq!(relay_update(r#"{"type":"later_kind"}"#), None);
    }

    #[test]
    fn close_work_runs_off_the_caller_thread() {
        let caller = thread::current().id();
        let (ran, done) = mpsc::channel();
        let started = Instant::now();
        // Stands in for a socket write stalled on a full send buffer.
        let handle = in_background(move || {
            thread::sleep(Duration::from_secs(2));
            ran.send(thread::current().id()).unwrap();
        })
        .unwrap();
        assert!(started.elapsed() < Duration::from_secs(1));
        let worker = done.recv_timeout(Duration::from_secs(10)).unwrap();
        assert_ne!(worker, caller);
        handle.join().unwrap();
    }
}
