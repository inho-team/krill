//! Size ownership between desktop and phone viewers.
//!
//! Desktop viewers decide the size until a phone attaches. The attached phone
//! then owns the size, and only its resizes apply. When it leaves, its size
//! stays until a desktop reclaims it or the leave policy restores it.

use std::time::Duration;

use krill_protocol::size::{PolicyResult, SizeMode, SizePolicy, TermSize, ViewerRole};

use super::persistence::Saved;
use super::state::State;
use super::{Runtime, RuntimeError, RuntimeEvent, TermId, now_ms};

const MINUTE_MS: u64 = 60_000;

/// One attached viewer, as size ownership sees it.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) struct ViewerKey {
    /// Kind of client that attached.
    pub(crate) role: ViewerRole,
    /// Identifier unique among viewers of this daemon process.
    pub(crate) key: u64,
}

impl ViewerKey {
    /// A desktop request that is not tied to one attachment.
    pub(crate) const DESKTOP: Self = Self {
        role: ViewerRole::Desktop,
        key: 0,
    };
}

fn restore_at(policy: SizePolicy, now: u64) -> Option<u64> {
    policy
        .restore_after_minutes
        .map(|minutes| now.saturating_add(u64::from(minutes).saturating_mul(MINUTE_MS)))
}

/// Turns sizes owned by a phone from a previous daemon into left-behind phone sizes.
pub(super) fn settle_after_restart(saved: &mut Saved, now: u64) {
    let default = saved.default_size_policy;
    for term in saved.terminals.values_mut() {
        if term.size.mode == SizeMode::PhoneDriving {
            term.size = TermSize {
                mode: SizeMode::PhoneSized,
                restore_at_ms: restore_at(term.size_policy.unwrap_or(default), now),
            };
        }
    }
}

impl State {
    /// Sets the geometry and queues it for the holder; exited terminals are left alone.
    fn apply_size(&mut self, id: TermId, (cols, rows): (u16, u16)) {
        let Some(term) = self.saved.terminals.get_mut(&id) else {
            return;
        };
        if term.exited.is_some() {
            return;
        }
        (term.cols, term.rows) = (cols, rows);
        let entry = self.controls.entry(id).or_default();
        entry.size = Some((cols, rows));
        entry.pending = true;
    }

    fn size_event(&mut self, id: TermId) {
        if let Some(term) = self.saved.terminals.get(&id) {
            let event = RuntimeEvent::Size {
                id,
                size: term.size,
                cols: term.cols,
                rows: term.rows,
            };
            self.notify(event);
        }
    }

    fn effective_policy(&self, id: TermId) -> SizePolicy {
        self.saved
            .terminals
            .get(&id)
            .and_then(|term| term.size_policy)
            .unwrap_or(self.saved.default_size_policy)
    }

    /// Records a viewer's size and applies it when that viewer decides the size.
    ///
    /// A phone that is attaching takes ownership. Returns whether state changed.
    pub(super) fn viewer_size(
        &mut self,
        id: TermId,
        viewer: ViewerKey,
        size: (u16, u16),
        attaching: bool,
    ) -> Result<bool, RuntimeError> {
        let term = self
            .saved
            .terminals
            .get_mut(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if term.exited.is_some() {
            return Ok(false);
        }
        match viewer.role {
            ViewerRole::Desktop if term.size.mode == SizeMode::Desktop => {
                self.apply_size(id, size);
            }
            ViewerRole::Desktop => term.desktop_size = Some(size),
            ViewerRole::Phone if attaching => {
                if term.size.mode == SizeMode::Desktop {
                    term.desktop_size = Some((term.cols, term.rows));
                }
                term.size = TermSize {
                    mode: SizeMode::PhoneDriving,
                    restore_at_ms: None,
                };
                let _previous = self.phone_owners.insert(id, viewer.key);
                self.apply_size(id, size);
                self.size_event(id);
            }
            ViewerRole::Phone if self.phone_owners.get(&id) == Some(&viewer.key) => {
                self.apply_size(id, size);
                self.size_event(id);
            }
            ViewerRole::Phone => return Ok(false),
        }
        Ok(true)
    }

    /// Leaves the phone size behind when the owning phone detaches.
    pub(super) fn viewer_left(&mut self, id: TermId, viewer: ViewerKey, now: u64) -> bool {
        if viewer.role != ViewerRole::Phone || self.phone_owners.get(&id) != Some(&viewer.key) {
            return false;
        }
        let _owner = self.phone_owners.remove(&id);
        let policy = self.effective_policy(id);
        let Some(term) = self.saved.terminals.get_mut(&id) else {
            return false;
        };
        term.size = TermSize {
            mode: SizeMode::PhoneSized,
            restore_at_ms: restore_at(policy, now),
        };
        self.size_event(id);
        true
    }

    /// Returns the terminal to its desktop size. Returns whether anything changed.
    pub(super) fn reclaim(&mut self, id: TermId) -> Result<bool, RuntimeError> {
        let term = self
            .saved
            .terminals
            .get_mut(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if term.exited.is_some() || term.size.mode == SizeMode::Desktop {
            return Ok(false);
        }
        term.size = TermSize::default();
        let desktop = term.desktop_size.take();
        let _owner = self.phone_owners.remove(&id);
        if let Some(size) = desktop {
            self.apply_size(id, size);
        }
        self.size_event(id);
        Ok(true)
    }

    fn phone_sized(&self) -> impl Iterator<Item = (TermId, Option<u64>)> + '_ {
        self.saved
            .terminals
            .iter()
            .filter(|(_, term)| term.exited.is_none() && term.size.mode == SizeMode::PhoneSized)
            .map(|(&id, term)| (id, term.size.restore_at_ms))
    }

    /// Restores every left-behind phone size and returns the restored terminals.
    pub(super) fn restore_all(&mut self) -> Vec<TermId> {
        let ids: Vec<_> = self.phone_sized().map(|(id, _)| id).collect();
        ids.into_iter()
            .filter(|&id| self.reclaim(id).unwrap_or(false))
            .collect()
    }

    /// Restores sizes whose deadline passed and returns whether any changed and the next deadline.
    pub(super) fn restore_due(&mut self, now: u64) -> (bool, Option<u64>) {
        let (due, pending): (Vec<_>, Vec<_>) = self
            .phone_sized()
            .filter_map(|(id, at)| at.map(|at| (id, at)))
            .partition(|&(_, at)| at <= now);
        let mut changed = false;
        for (id, _) in due {
            changed |= self.reclaim(id).unwrap_or(false);
        }
        (changed, pending.into_iter().map(|(_, at)| at).min())
    }

    pub(super) fn size_policy(&self, id: Option<TermId>) -> Result<PolicyResult, RuntimeError> {
        let default = self.saved.default_size_policy;
        let terminal = match id {
            Some(id) => {
                self.saved
                    .terminals
                    .get(&id)
                    .ok_or(RuntimeError::UnknownTerminal(id))?
                    .size_policy
            }
            None => None,
        };
        Ok(PolicyResult {
            default,
            terminal,
            effective: terminal.unwrap_or(default),
        })
    }

    /// Changes a terminal's policy or the default, rescheduling sizes it now governs.
    pub(super) fn set_size_policy(
        &mut self,
        id: Option<TermId>,
        policy: Option<SizePolicy>,
        now: u64,
    ) -> Result<(), RuntimeError> {
        match id {
            Some(id) => {
                self.saved
                    .terminals
                    .get_mut(&id)
                    .ok_or(RuntimeError::UnknownTerminal(id))?
                    .size_policy = policy;
            }
            None => {
                if let Some(policy) = policy {
                    self.saved.default_size_policy = policy;
                }
            }
        }
        let affected: Vec<_> = self
            .phone_sized()
            .map(|(term, _)| term)
            .filter(|&term| id.is_none_or(|id| id == term))
            .collect();
        for term in affected {
            let at = restore_at(self.effective_policy(term), now);
            if let Some(record) = self.saved.terminals.get_mut(&term) {
                record.size.restore_at_ms = at;
            }
            self.size_event(term);
        }
        Ok(())
    }
}

/// Time to wait for the next restore deadline.
pub(super) fn until(deadline: u64, now: u64) -> Duration {
    Duration::from_millis(deadline.saturating_sub(now))
}

impl Runtime {
    fn with_sizes<R>(&self, change: impl FnOnce(&mut State) -> (R, bool)) -> R {
        let (result, changed) = change(&mut self.shared.lock());
        if changed {
            self.shared.saver.dirty();
            self.shared.controls_changed.notify_one();
        }
        result
    }

    /// Applies an attaching viewer's size and sends it to the holder before replay.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown or its holder cannot accept the frame.
    pub(crate) fn attach_size(
        &self,
        id: TermId,
        viewer: ViewerKey,
        cols: u16,
        rows: u16,
    ) -> Result<(), RuntimeError> {
        self.with_sizes(
            |state| match state.viewer_size(id, viewer, (cols, rows), true) {
                Ok(changed) => (Ok(()), changed),
                Err(error) => (Err(error), false),
            },
        )?;
        self.shared
            .flush_controls(self.link_for(id)?.as_ref(), id, None)
    }

    /// Records a viewer resize; the control thread sends any applied size.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown.
    pub(crate) fn viewer_resize(
        &self,
        id: TermId,
        viewer: ViewerKey,
        cols: u16,
        rows: u16,
    ) -> Result<(), RuntimeError> {
        self.with_sizes(
            |state| match state.viewer_size(id, viewer, (cols, rows), false) {
                Ok(changed) => (Ok(()), changed),
                Err(error) => (Err(error), false),
            },
        )
    }

    pub(crate) fn viewer_left(&self, id: TermId, viewer: ViewerKey) {
        self.with_sizes(|state| ((), state.viewer_left(id, viewer, now_ms())));
    }

    /// Returns one terminal to its desktop size.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown.
    pub fn reclaim_size(&self, id: TermId) -> Result<(), RuntimeError> {
        self.with_sizes(|state| match state.reclaim(id) {
            Ok(changed) => (Ok(()), changed),
            Err(error) => (Err(error), false),
        })
    }

    /// Returns every terminal left at a phone size to its desktop size.
    pub fn restore_all_sizes(&self) -> Vec<TermId> {
        self.with_sizes(|state| {
            let ids = state.restore_all();
            let changed = !ids.is_empty();
            (ids, changed)
        })
    }

    /// Reads the leave policy for a terminal, or the computer default when `id` is `None`.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown.
    pub fn size_policy(&self, id: Option<TermId>) -> Result<PolicyResult, RuntimeError> {
        self.shared.lock().size_policy(id)
    }

    /// Changes a terminal's leave policy, or the computer default when `id` is `None`.
    ///
    /// # Errors
    ///
    /// Returns an error if the terminal is unknown.
    pub fn set_size_policy(
        &self,
        id: Option<TermId>,
        policy: Option<SizePolicy>,
    ) -> Result<(), RuntimeError> {
        self.with_sizes(|state| match state.set_size_policy(id, policy, now_ms()) {
            Ok(()) => (Ok(()), true),
            Err(error) => (Err(error), false),
        })
    }
}

#[cfg(test)]
mod tests;
