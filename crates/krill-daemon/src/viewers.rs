// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/viewers.rs, Apache-2.0.
//! Viewer registration and PTY replay followed by live output.

use std::sync::Weak;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::TryRecvError;

use krill_core::replay::strip_queries;
use krill_core::tail::TailSlice;
use krill_protocol::api::{AttachParams, AttachResult};
use krill_protocol::wire::RECOVERY_BYTES;

use crate::platform::Wake;
use crate::runtime::{LiveOutput, Runtime, RuntimeError, TermId, ViewerKey};
use crate::server::{Buffered, Next};

/// Source of viewer keys; zero is reserved for requests not tied to one viewer.
static NEXT_VIEWER: AtomicU64 = AtomicU64::new(1);

struct Registration<'a> {
    runtime: &'a Runtime,
    id: TermId,
    viewer: ViewerKey,
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        self.runtime.viewer_left(self.id, self.viewer);
        self.runtime.remove_viewer(self.id);
    }
}

/// Replay bytes after `resume`, with terminal queries removed, and whether output was lost.
fn replay(tail: &TailSlice, resume: Option<u64>) -> (u64, bool, Vec<u8>) {
    let end = tail.start + tail.bytes.len() as u64;
    let (start, lost) = match resume {
        Some(resume) if resume >= tail.start => (resume.min(end), false),
        Some(_) => (tail.start, true),
        None => (tail.start, tail.lost),
    };
    let skip = usize::try_from(start - tail.start).unwrap_or(tail.bytes.len());
    let bytes = tail
        .bytes
        .get(skip..)
        .map(strip_queries)
        .unwrap_or_default();
    (start, lost, bytes)
}

pub(crate) struct Viewer<'a> {
    registration: Registration<'a>,
    buffered: Buffered,
    live: LiveOutput,
    replaying: bool,
    recover: bool,
}

impl<'a> Viewer<'a> {
    pub(crate) fn attach(
        runtime: &'a Runtime,
        params: AttachParams,
        channel: u32,
        wake: Weak<Wake>,
    ) -> Result<(Self, AttachResult), RuntimeError> {
        let id = TermId(params.id);
        let output = runtime.subscribe_viewer(id, Some(wake))?;
        runtime.add_viewer(id)?;
        let viewer = ViewerKey {
            role: params.role,
            key: NEXT_VIEWER.fetch_add(1, Ordering::Relaxed),
        };
        let registration = Registration {
            runtime,
            id,
            viewer,
        };
        match runtime.attach_size(id, viewer, params.cols, params.rows) {
            Ok(()) | Err(RuntimeError::Disconnected) => {}
            Err(error) => return Err(error),
        }
        runtime.ack(id, runtime.terminal(id)?.status_seq);
        let live_start = output.tail.start + output.tail.bytes.len() as u64;
        let (tail_start, lost, bytes) = replay(&output.tail, params.resume);
        output.live.consume(output.tail.bytes.len() - bytes.len());
        let result = AttachResult {
            channel,
            tail_start,
            lost,
            replay_bytes: bytes.len() as u64,
            live_start,
        };
        let viewer = Self {
            registration,
            buffered: Buffered::new(bytes),
            live: output.live,
            replaying: params.rows > 1,
            recover: params.recover,
        };
        Ok((viewer, result))
    }

    pub(crate) fn id(&self) -> TermId {
        self.registration.id
    }

    pub(crate) fn key(&self) -> ViewerKey {
        self.registration.viewer
    }

    pub(crate) fn lagged(&self) -> bool {
        !self.recover && self.live.lagged()
    }

    pub(crate) fn next(&mut self, credit: usize) -> Next {
        if self.lagged() {
            return Next::Close("lagged");
        }
        if !self.replaying && self.live.lagged() {
            return if credit < RECOVERY_BYTES {
                Next::Idle
            } else {
                self.recover()
            };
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
            Err(TryRecvError::Disconnected) if self.live.lagged() => {
                if self.recover && credit >= RECOVERY_BYTES {
                    self.recover()
                } else {
                    Next::Idle
                }
            }
            Err(TryRecvError::Disconnected) => Next::Close("eof"),
        }
    }

    fn recover(&mut self) -> Next {
        let runtime = self.registration.runtime;
        let Ok(output) = runtime.subscribe_viewer(self.id(), self.live.wake()) else {
            return Next::Close("stream_error");
        };
        let live_start = output.tail.start + output.tail.bytes.len() as u64;
        let (_, _, bytes) = replay(&output.tail, None);
        output.live.consume(output.tail.bytes.len() - bytes.len());
        let replay_bytes = bytes.len() as u64;
        self.buffered = Buffered::new(bytes);
        self.live = output.live;
        self.replaying = true;
        Next::Recovery {
            replay_bytes,
            live_start,
        }
    }

    pub(crate) fn sent(&self, bytes: usize) {
        self.live.consume(bytes);
    }
}
