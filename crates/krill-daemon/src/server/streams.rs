use std::time::Duration;

use krill_protocol::wire::{Frame, Kind, RECOVERY_BYTES, WINDOW};

use crate::chat::Chat;
use crate::events::Events;
use crate::runtime::{TermId, ViewerKey};
use crate::viewers::Viewer;

const FRAME_CHUNK: usize = 16 * 1024;

pub(crate) enum Next {
    Data(Vec<u8>),
    Recovery { replay_bytes: u64, live_start: u64 },
    Close(&'static str),
    Idle,
}

#[derive(Default)]
pub(crate) struct Buffered {
    bytes: Vec<u8>,
    offset: usize,
}

impl Buffered {
    pub(crate) fn new(bytes: Vec<u8>) -> Self {
        Self { bytes, offset: 0 }
    }

    pub(crate) fn len(&self) -> usize {
        self.bytes.len() - self.offset
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.len() == 0
    }

    pub(crate) fn in_progress(&self) -> bool {
        self.offset != 0
    }

    pub(crate) fn take(&mut self, credit: usize) -> Next {
        let len = self.len().min(credit).min(FRAME_CHUNK);
        if len == 0 {
            return Next::Idle;
        }
        if len == self.bytes.len() {
            return Next::Data(std::mem::take(&mut self.bytes));
        }
        let end = self.offset + len;
        let Some(bytes) = self.bytes.get(self.offset..end) else {
            return Next::Close("stream_error");
        };
        let bytes = bytes.to_vec();
        self.offset = end;
        if self.is_empty() {
            *self = Self::default();
        }
        Next::Data(bytes)
    }
}

enum Source<'a> {
    Viewer(Viewer<'a>),
    Events(Events<'a>),
    Chat(Box<Chat<'a>>),
}

pub(super) struct Channel<'a> {
    source: Option<Source<'a>>,
    credit: usize,
    closing: Option<&'static str>,
    pub(super) ready: bool,
}

impl<'a> Channel<'a> {
    pub(super) fn viewer(viewer: Viewer<'a>) -> Self {
        Self::new(Source::Viewer(viewer))
    }

    pub(super) fn events(events: Events<'a>) -> Self {
        Self::new(Source::Events(events))
    }

    pub(super) fn chat(chat: Chat<'a>) -> Self {
        Self::new(Source::Chat(Box::new(chat)))
    }

    fn new(source: Source<'a>) -> Self {
        Self {
            source: Some(source),
            credit: WINDOW,
            closing: None,
            ready: false,
        }
    }

    pub(super) fn viewer_id(&self) -> Option<(TermId, ViewerKey)> {
        match &self.source {
            Some(Source::Viewer(viewer)) => Some((viewer.id(), viewer.key())),
            _ => None,
        }
    }

    pub(super) fn add_credit(&mut self, bytes: usize) {
        self.credit = self.credit.saturating_add(bytes);
        if let Some(Source::Chat(chat)) = &mut self.source {
            chat.credit_returned();
        }
    }

    pub(super) fn chat_wait(&self) -> Option<Duration> {
        match &self.source {
            Some(Source::Chat(chat)) if self.ready && self.credit > 0 => Some(chat.wait()),
            _ => None,
        }
    }

    pub(super) fn close(&mut self, reason: &'static str) {
        if self.closing.is_none() {
            self.closing = Some(reason);
            self.source = None;
        }
    }

    pub(super) fn discard_lagged(&mut self) {
        if matches!(&self.source, Some(Source::Viewer(viewer)) if viewer.lagged()) {
            self.close("lagged");
        }
    }

    pub(super) fn is_closing(&self) -> bool {
        self.closing.is_some()
    }

    pub(super) fn next(&mut self, channel: u32) -> Option<Frame> {
        if !self.ready {
            return None;
        }
        let next = if let Some(reason) = self.closing {
            Next::Close(reason)
        } else {
            match &mut self.source {
                Some(Source::Viewer(viewer)) => viewer.next(self.credit),
                Some(Source::Events(events)) => events
                    .next(self.credit)
                    .unwrap_or(Next::Close("stream_error")),
                Some(Source::Chat(chat)) => chat
                    .next(self.credit)
                    .unwrap_or(Next::Close("stream_error")),
                None => Next::Idle,
            }
        };
        match next {
            Next::Data(payload) => {
                self.credit -= payload.len();
                Some(Frame {
                    channel,
                    kind: Kind::Data,
                    payload,
                })
            }
            Next::Close(reason) => {
                self.close(reason);
                Some(Frame {
                    channel,
                    kind: Kind::Close,
                    payload: format!(r#"{{"reason":"{reason}"}}"#).into_bytes(),
                })
            }
            Next::Recovery {
                replay_bytes,
                live_start,
            } => {
                self.credit -= RECOVERY_BYTES;
                Some(Frame {
                    channel,
                    kind: Kind::Recovery,
                    payload: [replay_bytes.to_le_bytes(), live_start.to_le_bytes()].concat(),
                })
            }
            Next::Idle => None,
        }
    }

    pub(super) fn sent(&self, bytes: usize) {
        if let Some(Source::Viewer(viewer)) = &self.source {
            viewer.sent(bytes);
        }
    }
}
