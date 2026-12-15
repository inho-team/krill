//! Daemon calls of the [`FileView`]: sending edits, saving, taking the lease, and blinking.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use gpui::Context;
use krill_client::{Client, ClientError};
use krill_protocol::editor::{
    DOC_CHANGE, DOC_LEASE, DOC_OPEN, DOC_SAVE, DocChangeParams, DocKeyParams, DocLeaseResult,
    DocOpenResult, DocPathParams, DocSaveParams, DocVersionResult, EditKey, HashResult,
};

use super::blink::{self, Tick};
use super::sync::{Answer, Blocked, Failure, Notice, Request, SaveState};
use super::{FileView, FileViewEvent, OPEN_TIMEOUT, State};
use crate::git_panel;

/// Wait after an edit before sending it, so a burst of keys goes in one `doc.change`.
const BATCH_WAIT: Duration = Duration::from_millis(40);
/// How long a lease, change, or save may take.
const CALL_TIMEOUT: Duration = Duration::from_secs(15);

/// Numbers the editor's request identifiers within this process.
static NEXT_REQUEST: AtomicU64 = AtomicU64::new(1);

/// What the user sees of the sync state; an answer that changes none of it needs no frame.
#[derive(PartialEq, Eq)]
struct Shown {
    dirty: bool,
    blocked: Option<Blocked>,
    notice: Option<Notice>,
    save: SaveState,
}

impl FileView {
    /// Sends queued edits after a short wait, unless a send is already waiting.
    pub(super) fn schedule_pump(&mut self, cx: &mut Context<'_, Self>) {
        if self.pump_scheduled {
            return;
        }
        self.pump_scheduled = true;
        cx.spawn(async move |this, cx| {
            cx.background_executor().timer(BATCH_WAIT).await;
            drop(this.update(cx, |this, cx| {
                this.pump_scheduled = false;
                this.pump(cx);
            }));
        })
        .detach();
    }

    /// Makes the next daemon call, if one is due and none is in flight.
    fn pump(&mut self, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        let Some(request) = doc.sync.next() else {
            return;
        };
        let client = std::sync::Arc::clone(&self.client);
        let path = self.path.clone();
        let task = cx
            .background_executor()
            .spawn(async move { call(&client, path, request) });
        cx.spawn(async move |this, cx| {
            let answer = task.await;
            drop(this.update(cx, |this, cx| this.answered(answer, cx)));
        })
        .detach();
    }

    /// Takes a call's answer, replaces the text when the daemon's copy wins, and makes the next call.
    fn answered(&mut self, answer: Answer, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        let before = shown(doc);
        let replaced = doc.sync.answer(answer);
        let text_changed = replaced.is_some();
        if let Some(text) = replaced {
            self.marked = None;
            doc.reset(text);
        }
        let after = shown(doc);
        if before.dirty != after.dirty {
            cx.emit(FileViewEvent::DirtyChanged);
        }
        if text_changed || before != after {
            cx.notify();
        }
        self.pump(cx);
    }

    /// Saves the document once the queued edits are sent.
    pub(super) fn save(&mut self, cx: &mut Context<'_, Self>) {
        if let State::Ready(doc) = &mut self.state {
            doc.sync.want_save();
            self.pump(cx);
            cx.notify();
        }
    }

    /// Takes the editing lease from the connection holding it.
    pub(super) fn take_over(&mut self, cx: &mut Context<'_, Self>) {
        if let State::Ready(doc) = &mut self.state {
            doc.sync.take_over();
            self.pump(cx);
        }
    }

    /// Runs the blink timer until [`blink::Blink::tick`] stops it.
    pub(super) fn start_blink(cx: &mut Context<'_, Self>) {
        cx.spawn(async move |this, cx| {
            let mut ticking = true;
            while ticking {
                cx.background_executor().timer(blink::INTERVAL).await;
                ticking = this.update(cx, Self::blink_tick).unwrap_or(false);
            }
        })
        .detach();
    }

    /// Flips the caret; returns whether the timer keeps running.
    fn blink_tick(&mut self, cx: &mut Context<'_, Self>) -> bool {
        let tick = self.blink.tick(Instant::now(), self.focused);
        if tick != (Tick::Stop { redraw: false }) {
            cx.notify();
        }
        tick == Tick::Redraw
    }
}

fn shown(doc: &super::Doc) -> Shown {
    Shown {
        dirty: doc.sync.dirty(),
        blocked: doc.sync.blocked(),
        notice: doc.sync.notice().cloned(),
        save: doc.sync.save_state().clone(),
    }
}

/// A new request identifier for an editor mutation.
fn edit_key() -> EditKey {
    let sequence = NEXT_REQUEST.fetch_add(1, Ordering::Relaxed);
    EditKey {
        request_id: format!("desktop-{}-{sequence}", std::process::id()),
    }
}

/// Makes `request` for `path` and waits for the answer.
fn call(client: &Client, path: String, request: Request) -> Answer {
    let answer = match request {
        Request::Check | Request::Reload => client
            .call_with_timeout::<_, DocOpenResult>(DOC_OPEN, &DocPathParams { path }, OPEN_TIMEOUT)
            .map(|opened| Answer::Opened(Box::new(opened))),
        Request::Lease => {
            let params = DocKeyParams {
                key: edit_key(),
                path,
            };
            client
                .call_with_timeout::<_, DocLeaseResult>(DOC_LEASE, &params, CALL_TIMEOUT)
                .map(Answer::Leased)
        }
        Request::Change { version, changes } => {
            let params = DocChangeParams {
                key: edit_key(),
                path,
                version,
                changes,
            };
            client
                .call_with_timeout::<_, DocVersionResult>(DOC_CHANGE, &params, CALL_TIMEOUT)
                .map(|changed| Answer::Changed(changed.version))
        }
        Request::Save { base_hash } => {
            let params = DocSaveParams {
                key: edit_key(),
                path,
                base_hash,
                expect_missing: false,
            };
            client
                .call_with_timeout::<_, HashResult>(DOC_SAVE, &params, CALL_TIMEOUT)
                .map(|saved| Answer::Saved(saved.hash))
        }
    };
    answer.unwrap_or_else(|error| Answer::Failed(failure(&error)))
}

/// The daemon's error code and words for the user.
fn failure(error: &ClientError) -> Failure {
    let code = match error {
        ClientError::Rpc(rpc) => Some(rpc.message.clone()),
        _ => None,
    };
    Failure {
        code,
        text: git_panel::error_text(error),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::RpcError;

    use super::*;

    #[test]
    fn request_ids_never_repeat() {
        assert_ne!(edit_key(), edit_key());
    }

    #[test]
    fn failures_keep_the_daemon_code() {
        let rpc = ClientError::Rpc(RpcError {
            code: -32003,
            message: "doc_not_leased".to_owned(),
            data: None,
        });
        assert_eq!(failure(&rpc).code.as_deref(), Some("doc_not_leased"));
        assert_eq!(failure(&ClientError::Timeout).code, None);
    }
}
