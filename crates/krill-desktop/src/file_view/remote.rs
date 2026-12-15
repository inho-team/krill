//! Daemon calls of the [`FileView`]: sending edits, saving, taking the lease, and blinking.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use gpui::Context;
use krill_client::{Client, ClientError};
use krill_protocol::editor::{
    DOC_CHANGE, DOC_LEASE, DOC_OPEN, DOC_REVERT, DOC_SAVE, DocChangeParams, DocKeyParams,
    DocLeaseResult, DocOpenResult, DocPathParams, DocSaveParams, DocTextResult, DocVersionResult,
    EditKey, HashResult,
};
use krill_protocol::errors::FS_CONFLICT;

use super::blink::{self, Tick};
use super::sync::{
    Answer, Blocked, CloseStep, Closing, Disk, DocEvent, Failure, Notice, Request, SaveState,
    Update,
};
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
pub(super) struct Shown {
    dirty: bool,
    blocked: Option<Blocked>,
    notice: Option<Notice>,
    save: SaveState,
    disk: Disk,
    restored: bool,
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
    pub(super) fn pump(&mut self, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        let Some(request) = doc.sync.next() else {
            // Nothing left to send: language server requests may go now.
            self.fire_parked(cx);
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
            // Popups point into the text that was just replaced.
            self.dismiss_popups(cx);
        }
        self.after_sync(&before, text_changed, cx);
    }

    /// Tells the owner and redraws for what changed since `before`, then makes the next call.
    pub(super) fn after_sync(
        &mut self,
        before: &Shown,
        text_changed: bool,
        cx: &mut Context<'_, Self>,
    ) {
        let State::Ready(doc) = &self.state else {
            return;
        };
        let after = shown(doc);
        if before.dirty != after.dirty {
            cx.emit(FileViewEvent::DirtyChanged);
        }
        if text_changed || *before != after {
            cx.notify();
        }
        self.pump(cx);
        self.check_close(cx);
    }

    /// Tells the owner once a close the user chose may go ahead or has to stop.
    fn check_close(&mut self, cx: &mut Context<'_, Self>) {
        let (Some(closing), State::Ready(doc)) = (self.closing, &self.state) else {
            return;
        };
        match doc.sync.close_step(closing) {
            CloseStep::Wait => {}
            CloseStep::Close => {
                self.closing = None;
                cx.emit(FileViewEvent::CloseReady);
            }
            CloseStep::Stay => {
                self.closing = None;
                cx.emit(FileViewEvent::CloseStopped);
            }
        }
    }

    /// Saves or discards the unsaved changes, then reports [`FileViewEvent::CloseReady`].
    ///
    /// A failed save reports [`FileViewEvent::CloseStopped`] and leaves its reason on screen.
    pub(crate) fn close_with(&mut self, closing: Closing, cx: &mut Context<'_, Self>) {
        let State::Ready(doc) = &mut self.state else {
            cx.emit(FileViewEvent::CloseReady);
            return;
        };
        let before = shown(doc);
        doc.sync.close_with(closing);
        self.closing = Some(closing);
        self.after_sync(&before, false, cx);
    }

    /// Forgets a close the user started, so a later save does not close the tab.
    pub(crate) fn cancel_close(&mut self) {
        self.closing = None;
    }

    /// Runs `change` on the sync state, then redraws and makes the next call as needed.
    pub(super) fn resolve(
        &mut self,
        cx: &mut Context<'_, Self>,
        change: impl FnOnce(&mut super::sync::Sync),
    ) {
        let State::Ready(doc) = &mut self.state else {
            return;
        };
        let before = shown(doc);
        change(&mut doc.sync);
        self.after_sync(&before, false, cx);
    }

    /// Saves the document once the queued edits are sent.
    pub(super) fn save(&mut self, cx: &mut Context<'_, Self>) {
        self.resolve(cx, super::sync::Sync::want_save);
    }

    /// Takes the editing lease from the connection holding it.
    pub(super) fn take_over(&mut self, cx: &mut Context<'_, Self>) {
        self.resolve(cx, super::sync::Sync::take_over);
    }

    /// Replaces the buffer with the file on disk.
    pub(super) fn revert(&mut self, cx: &mut Context<'_, Self>) {
        self.resolve(cx, super::sync::Sync::want_revert);
    }

    /// Saves the buffer over whatever the file on disk holds now.
    pub(super) fn overwrite(&mut self, cx: &mut Context<'_, Self>) {
        self.resolve(cx, super::sync::Sync::want_overwrite);
    }

    /// Reads the daemon's document again after its events may have been missed.
    pub(crate) fn resync(&mut self, cx: &mut Context<'_, Self>) {
        match &mut self.state {
            State::Loading { missed } => *missed = true,
            State::Ready(_) => self.resolve(cx, super::sync::Sync::want_resync),
            State::Failed(_) => {}
        }
    }

    /// Takes a document event the workspace routed to this view.
    pub(crate) fn doc_event(&mut self, event: DocEvent, cx: &mut Context<'_, Self>) {
        let doc = match &mut self.state {
            State::Ready(doc) => doc,
            // The `doc.open` answer still on its way may be older than this event.
            State::Loading { missed } => {
                *missed = true;
                return;
            }
            State::Failed(_) => return,
        };
        let before = shown(doc);
        let status = doc.sync.disk_status();
        let mut text_changed = false;
        match doc.sync.event(event) {
            Update::Keep => {}
            Update::Apply(changes) => {
                self.marked = None;
                doc.apply_remote(&changes);
                self.intel.edited(&changes);
                text_changed = true;
            }
            Update::Renamed(to) => {
                doc.canonical.clone_from(&to);
                let from = std::mem::replace(&mut self.path, to.clone());
                cx.emit(FileViewEvent::Renamed { from, to });
                text_changed = true;
            }
        }
        let status_changed = doc.sync.disk_status() != status;
        self.after_sync(&before, text_changed || status_changed, cx);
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

pub(super) fn shown(doc: &super::Doc) -> Shown {
    Shown {
        dirty: doc.sync.dirty(),
        blocked: doc.sync.blocked(),
        notice: doc.sync.notice().cloned(),
        save: doc.sync.save_state().clone(),
        disk: doc.sync.disk(),
        restored: doc.sync.restored(),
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
        Request::Check | Request::Reload | Request::Resync => client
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
        Request::Save {
            base_hash,
            expect_missing,
        } => {
            let params = DocSaveParams {
                key: edit_key(),
                path,
                base_hash,
                expect_missing,
            };
            client
                .call_with_timeout::<_, HashResult>(DOC_SAVE, &params, CALL_TIMEOUT)
                .map(|saved| Answer::Saved(saved.hash))
        }
        Request::Revert => {
            let params = DocKeyParams {
                key: edit_key(),
                path,
            };
            client
                .call_with_timeout::<_, DocTextResult>(DOC_REVERT, &params, CALL_TIMEOUT)
                .map(|reverted| Answer::Reverted {
                    version: reverted.version,
                    text: reverted.text,
                })
        }
    };
    answer.unwrap_or_else(|error| Answer::Failed(failure(&error)))
}

/// The daemon's error code, words for the user, and the disk hash a conflict reports.
fn failure(error: &ClientError) -> Failure {
    let (code, disk_hash) = match error {
        ClientError::Rpc(rpc) => {
            let disk_hash = (rpc.message == FS_CONFLICT)
                .then(|| {
                    rpc.data
                        .as_ref()?
                        .get("disk_hash")?
                        .as_str()
                        .map(str::to_owned)
                })
                .flatten();
            (Some(rpc.message.clone()), disk_hash)
        }
        _ => (None, None),
    };
    Failure {
        code,
        text: git_panel::error_text(error),
        disk_hash,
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

    #[test]
    fn 저장_충돌은_디스크_해시를_함께_가져온다() {
        let conflict = |hash: serde_json::Value| {
            ClientError::Rpc(RpcError {
                code: -32003,
                message: FS_CONFLICT.to_owned(),
                data: Some(serde_json::json!({ "detail": "x", "disk_hash": hash })),
            })
        };
        let found = failure(&conflict(serde_json::json!("abc")));
        assert_eq!(found.disk_hash.as_deref(), Some("abc"));
        assert_eq!(failure(&conflict(serde_json::Value::Null)).disk_hash, None);
    }
}
