use krill_protocol::wire::{Frame, Kind, WINDOW};

use crate::events::Events;
use crate::viewers::Viewer;

const FRAME_CHUNK: usize = 16 * 1024;

pub(crate) enum Next {
    Data(Vec<u8>),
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
}

pub(super) struct Channel<'a> {
    source: Source<'a>,
    credit: usize,
    closing: Option<&'static str>,
}

impl<'a> Channel<'a> {
    pub(super) fn viewer(viewer: Viewer<'a>) -> Self {
        Self::new(Source::Viewer(viewer))
    }

    pub(super) fn events(events: Events<'a>) -> Self {
        Self::new(Source::Events(events))
    }

    fn new(source: Source<'a>) -> Self {
        Self {
            source,
            credit: WINDOW,
            closing: None,
        }
    }

    pub(super) fn receive(&mut self, frame: &Frame) -> bool {
        match (&mut self.source, frame.kind) {
            (_, Kind::Close) => return false,
            (_, Kind::Credit) => match frame.payload.as_slice().try_into() {
                Ok(bytes) => {
                    self.credit = self
                        .credit
                        .saturating_add(u32::from_le_bytes(bytes) as usize);
                }
                Err(_) => self.closing = Some("invalid_credit"),
            },
            (Source::Viewer(viewer), Kind::Data) => {
                if viewer.input(&frame.payload).is_err() {
                    self.closing = Some("terminal_unavailable");
                }
            }
            (Source::Viewer(viewer), Kind::Resize) => {
                let &[c0, c1, r0, r1] = frame.payload.as_slice() else {
                    self.closing = Some("invalid_resize");
                    return true;
                };
                if viewer
                    .resize(u16::from_le_bytes([c0, c1]), u16::from_le_bytes([r0, r1]))
                    .is_err()
                {
                    self.closing = Some("terminal_unavailable");
                }
            }
            (Source::Events(_), Kind::Data | Kind::Resize) => self.closing = Some("read_only"),
        }
        true
    }

    pub(super) fn next(&mut self, channel: u32) -> Option<Frame> {
        let next = if let Some(reason) = self.closing {
            Next::Close(reason)
        } else {
            match &mut self.source {
                Source::Viewer(viewer) => viewer.next(self.credit),
                Source::Events(events) => events
                    .next(self.credit)
                    .unwrap_or(Next::Close("stream_error")),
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
            Next::Close(reason) => Some(Frame {
                channel,
                kind: Kind::Close,
                payload: format!(r#"{{"reason":"{reason}"}}"#).into_bytes(),
            }),
            Next::Idle => None,
        }
    }

    pub(super) fn sent(&self, frame: &Frame) {
        if frame.kind == Kind::Data
            && let Source::Viewer(viewer) = &self.source
        {
            viewer.sent(frame.payload.len());
        }
    }
}
