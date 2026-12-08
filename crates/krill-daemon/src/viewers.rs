// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/viewers.rs, Apache-2.0.
//! Viewer registration and PTY replay followed by live output.

use std::sync::Weak;
use std::sync::mpsc::TryRecvError;

use krill_protocol::api::{AttachParams, AttachResult};

use crate::platform::Wake;
use crate::runtime::{LiveOutput, Runtime, RuntimeError, TermId};
use crate::server::{Buffered, Next};

struct Registration<'a> {
    runtime: &'a Runtime,
    id: TermId,
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.runtime.remove_viewer(self.id);
    }
}

pub(crate) struct Viewer<'a> {
    registration: Registration<'a>,
    buffered: Buffered,
    live: LiveOutput,
    replaying: bool,
}

impl<'a> Viewer<'a> {
    pub(crate) fn attach(
        runtime: &'a Runtime,
        params: AttachParams,
        channel: u32,
        wake: Weak<Wake>,
    ) -> Result<(Self, AttachResult), RuntimeError> {
        let id = TermId(params.id);
        let output = runtime.subscribe_viewer(id, wake)?;
        runtime.add_viewer(id)?;
        let registration = Registration { runtime, id };
        match runtime.resize(id, params.cols, params.rows) {
            Ok(()) | Err(RuntimeError::Disconnected) => {}
            Err(error) => return Err(error),
        }
        runtime.ack(id, runtime.terminal(id)?.status_seq);
        let result = AttachResult {
            channel,
            tail_start: output.tail.start,
            lost: output.tail.lost,
        };
        let viewer = Self {
            registration,
            buffered: Buffered::new(output.tail.bytes),
            live: output.live,
            replaying: params.rows > 1,
        };
        Ok((viewer, result))
    }

    pub(crate) fn id(&self) -> TermId {
        self.registration.id
    }

    pub(crate) fn lagged(&self) -> bool {
        self.live.lagged()
    }

    pub(crate) fn next(&mut self, credit: usize) -> Next {
        if self.live.lagged() {
            return Next::Close("lagged");
        }
        if !self.buffered.is_empty() {
            return self.buffered.take(credit);
        }
        if self.replaying {
            // Each preceding frame has already been written before nudging the PTY.
            self.replaying = false;
            self.registration
                .runtime
                .redraw_viewer(self.registration.id);
        }
        match self.live.try_recv_pending() {
            Ok(chunk) => {
                self.buffered = Buffered::new(chunk.bytes);
                self.buffered.take(credit)
            }
            Err(TryRecvError::Empty) => Next::Idle,
            Err(TryRecvError::Disconnected) if self.live.lagged() => Next::Close("lagged"),
            Err(TryRecvError::Disconnected) => Next::Close("eof"),
        }
    }

    pub(crate) fn sent(&self, bytes: usize) {
        self.live.consume(bytes);
    }
}
