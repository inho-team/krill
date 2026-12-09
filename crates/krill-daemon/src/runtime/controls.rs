use std::sync::{Arc, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Instant;

use krill_protocol::holder::Msg;

use super::connection::Link;
use super::size::{self, ViewerKey};
use super::state::{Shared, State};
use super::{RuntimeError, TermId, diagnostic, now_ms};

#[derive(Default)]
pub(super) struct Control {
    viewers: u32,
    pub(super) size: Option<(u16, u16)>,
    redraw: bool,
    pub(super) pending: bool,
}

impl Control {
    fn take(&mut self, id: TermId, size: (u16, u16)) -> Vec<Msg> {
        if !std::mem::take(&mut self.pending) {
            return Vec::new();
        }
        let mut messages = vec![Msg::Viewers {
            term: id.0,
            count: self.viewers,
        }];
        let (cols, rows) = size;
        let redraw = std::mem::take(&mut self.redraw) && self.viewers > 0 && rows > 1;
        if redraw {
            messages.push(Msg::Resize {
                term: id.0,
                cols,
                rows: rows - 1,
            });
        }
        if redraw || self.size.is_some() {
            messages.push(Msg::Resize {
                term: id.0,
                cols,
                rows,
            });
        }
        messages
    }
}

enum Work {
    Holder(TermId, Arc<Link>),
    Prompt(TermId, Instant),
}

pub(super) fn start(shared: &Arc<Shared>) -> std::io::Result<JoinHandle<()>> {
    let shared = Arc::clone(shared);
    thread::Builder::new()
        .name("core-pty-controls".into())
        .spawn(move || {
            while let Some(work) = shared.next_control() {
                match work {
                    Work::Holder(id, link) => shared.send_control(&link, id),
                    Work::Prompt(id, deadline) => shared.refresh_prompt(id, deadline),
                }
            }
        })
}

impl Shared {
    pub(super) fn change_viewers(
        &self,
        id: TermId,
        change: impl FnOnce(u32) -> Result<u32, RuntimeError>,
    ) -> Result<(), RuntimeError> {
        let mut state = self.lock();
        let term = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if term.exited.is_none() {
            let entry = state.controls.entry(id).or_default();
            entry.viewers = change(entry.viewers)?;
            entry.pending = true;
            self.controls_changed.notify_one();
        }
        Ok(())
    }

    /// Applies a desktop resize that is not tied to one attachment.
    pub(super) fn resize_viewer(
        &self,
        id: TermId,
        cols: u16,
        rows: u16,
    ) -> Result<(), RuntimeError> {
        let changed = self
            .lock()
            .viewer_size(id, ViewerKey::DESKTOP, (cols, rows), false)?;
        if changed {
            self.saver.dirty();
            self.controls_changed.notify_one();
        }
        Ok(())
    }

    pub(super) fn redraw_viewer(&self, id: TermId) {
        if let Some(entry) = self.lock().controls.get_mut(&id) {
            entry.redraw = true;
            entry.pending = true;
            self.controls_changed.notify_one();
        }
    }

    fn next_control(&self) -> Option<Work> {
        let mut state = self.lock();
        while !state.closing {
            // Restore deadlines ride on this thread instead of a dedicated timer.
            let now = now_ms();
            let (restored, restore_at) = state.restore_due(now);
            if restored {
                self.saver.dirty();
            }
            let deadline = match (restore_at, state.refresh_power(now)) {
                (Some(a), Some(b)) => Some(a.min(b)),
                (a, b) => a.or(b),
            };
            let prompt = state
                .prompt_due
                .iter()
                .map(|(&id, read)| (id, read.deadline()))
                .min_by_key(|&(_, deadline)| deadline);
            let tick = Instant::now();
            if let Some((id, deadline)) = prompt
                && deadline <= tick
            {
                return Some(Work::Prompt(id, deadline));
            }
            if let Some(target) = state
                .controls
                .iter()
                .filter(|(_, entry)| entry.pending)
                .find_map(|(&id, _)| {
                    state
                        .link_for(id)
                        .ok()
                        .map(|link| Work::Holder(id, Arc::clone(link)))
                })
            {
                return Some(target);
            }
            let wait = [
                deadline.map(|deadline| size::until(deadline, now)),
                prompt.map(|(_, deadline)| deadline.saturating_duration_since(tick)),
            ]
            .into_iter()
            .flatten()
            .min();
            state = match wait {
                Some(wait) => {
                    self.controls_changed
                        .wait_timeout(state, wait)
                        .unwrap_or_else(PoisonError::into_inner)
                        .0
                }
                None => self
                    .controls_changed
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner),
            };
        }
        None
    }

    pub(super) fn restore_controls(&self, link: &Link) {
        let ids = {
            let mut state = self.lock();
            let ids: Vec<_> = state
                .controls
                .keys()
                .copied()
                .filter(|&id| {
                    state
                        .link_for(id)
                        .is_ok_and(|active| std::ptr::eq(active.as_ref(), link))
                })
                .collect();
            for id in &ids {
                state.controls.entry(*id).or_default().pending = true;
            }
            ids
        };
        for id in ids {
            self.send_control(link, id);
        }
    }

    fn send_control(&self, link: &Link, id: TermId) {
        if let Err(error) = self.flush_controls(link, id, None)
            && !matches!(
                error,
                RuntimeError::Disconnected | RuntimeError::UnknownTerminal(_)
            )
        {
            diagnostic(format_args!(
                "cannot update terminal {} controls: {error}",
                id.0
            ));
        }
    }

    pub(super) fn flush_controls(
        &self,
        link: &Link,
        id: TermId,
        extra: Option<Msg>,
    ) -> Result<(), RuntimeError> {
        // Serialize at the holder, then sample the latest state. Release the state lock before I/O.
        link.send_ordered(|| {
            let mut state = self.lock();
            if !std::ptr::eq(state.link_for(id)?.as_ref(), link) || state.closing {
                return Err(RuntimeError::Disconnected);
            }
            let mut messages = state.take_controls(id);
            messages.extend(extra);
            Ok(messages)
        })
    }
}

impl State {
    pub(super) fn take_controls(&mut self, id: TermId) -> Vec<Msg> {
        let geometry = self
            .saved
            .terminals
            .get(&id)
            .map(|term| (term.cols, term.rows));
        geometry
            .zip(self.controls.get_mut(&id))
            .map_or_else(Vec::new, |(size, control)| control.take(id, size))
    }
}
