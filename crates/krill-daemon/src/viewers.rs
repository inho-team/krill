// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/viewers.rs, Apache-2.0.
//! Viewer registration and PTY replay followed by live output.

use std::collections::BTreeMap;
use std::sync::mpsc::TryRecvError;
use std::sync::{Mutex, MutexGuard, PoisonError};

use krill_protocol::api::{AttachParams, AttachResult};

use crate::runtime::{LiveOutput, Runtime, RuntimeError, TermId};
use crate::server::{Buffered, Next};

#[derive(Default)]
pub(crate) struct Viewers(Mutex<BTreeMap<TermId, u32>>);

impl Viewers {
    fn lock(&self) -> MutexGuard<'_, BTreeMap<TermId, u32>> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

struct Registration<'a> {
    runtime: &'a Runtime,
    viewers: &'a Viewers,
    id: TermId,
}

impl<'a> Registration<'a> {
    fn open(runtime: &'a Runtime, viewers: &'a Viewers, id: TermId) -> Result<Self, RuntimeError> {
        let mut viewers_by_term = viewers.lock();
        let count = viewers_by_term
            .get(&id)
            .copied()
            .unwrap_or(0)
            .checked_add(1)
            .ok_or(RuntimeError::Exhausted)?;
        available(runtime.set_viewers(id, count))?;
        let _previous = viewers_by_term.insert(id, count);
        Ok(Self {
            runtime,
            viewers,
            id,
        })
    }

    fn resize(&self, cols: u16, rows: u16) -> Result<(), RuntimeError> {
        let _lock = self.viewers.lock();
        self.runtime.resize(self.id, cols, rows)
    }

    fn redraw(&self) {
        let _lock = self.viewers.lock();
        if let Ok(term) = self.runtime.terminal(self.id)
            && term.rows > 1
            && self
                .runtime
                .resize(self.id, term.cols, term.rows - 1)
                .is_ok()
        {
            drop(self.runtime.resize(self.id, term.cols, term.rows));
        }
    }
}

impl Drop for Registration<'_> {
    fn drop(&mut self) {
        let mut viewers = self.viewers.lock();
        let count = viewers
            .get(&self.id)
            .copied()
            .unwrap_or(0)
            .saturating_sub(1);
        if count == 0 {
            let _removed = viewers.remove(&self.id);
        } else {
            let _previous = viewers.insert(self.id, count);
        }
        drop(self.runtime.set_viewers(self.id, count));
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
        viewers: &'a Viewers,
        params: AttachParams,
        channel: u32,
    ) -> Result<(Self, AttachResult), RuntimeError> {
        let id = TermId(params.id);
        let registration = Registration::open(runtime, viewers, id)?;
        available(registration.resize(params.cols, params.rows))?;
        let output = runtime.subscribe_viewer(id)?;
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

    pub(crate) fn input(&self, bytes: &[u8]) -> Result<(), RuntimeError> {
        self.registration.runtime.input(self.registration.id, bytes)
    }

    pub(crate) fn resize(&self, cols: u16, rows: u16) -> Result<(), RuntimeError> {
        self.registration.resize(cols, rows)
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
            self.registration.redraw();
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

fn available(result: Result<(), RuntimeError>) -> Result<(), RuntimeError> {
    // Retained output is also available after exit or while the holder is disconnected.
    match result {
        Err(RuntimeError::Disconnected) => Ok(()),
        result => result,
    }
}
