//! Idle sleep prevention driven by the power mode and working agents.

use std::collections::BTreeMap;

use krill_core::status::AgentState;
use krill_protocol::power::{PowerMode, PowerStatus};

use super::state::State;
use super::subscriptions::RuntimeEvent;
use super::{Runtime, TermId, diagnostic, now_ms};
use crate::platform::awake::{self, Awake};

/// A working report counts for two hours without a newer one, matching orca's lease.
pub(super) const LEASE_MS: u64 = 2 * 60 * 60 * 1000;

/// Volatile sleep prevention state; only the mode is persisted.
#[derive(Default)]
pub(super) struct Power {
    /// Last time each terminal was seen working, in Unix milliseconds.
    working: BTreeMap<TermId, u64>,
    hold: Option<Awake>,
    error: Option<String>,
    announced: Option<(PowerMode, bool)>,
}

impl Power {
    /// Reports whether a lease deadline may need the controls thread.
    pub(super) fn has_leases(&self) -> bool {
        !self.working.is_empty()
    }
}

/// Decides whether sleep must be prevented.
pub(super) fn wanted(mode: PowerMode, working: usize) -> bool {
    match mode {
        PowerMode::On => true,
        PowerMode::Agent => working > 0,
        PowerMode::Off => false,
    }
}

impl State {
    /// Seeds leases from statuses restored at startup and applies the saved mode.
    pub(super) fn start_power(&mut self, now: u64) {
        let working: Vec<TermId> = self
            .saved
            .terminals
            .iter()
            .filter(|(id, record)| {
                record.exited.is_none()
                    && self.book.get(id.0).and_then(|status| status.display)
                        == Some(AgentState::Working)
            })
            .map(|(&id, _)| id)
            .collect();
        for id in working {
            let _previous = self.power.working.insert(id, now);
        }
        let _deadline = self.refresh_power(now);
    }

    /// Updates leases from a runtime event that may change a terminal's agent state.
    pub(super) fn observe_power(&mut self, event: &RuntimeEvent) {
        let now = now_ms();
        match *event {
            RuntimeEvent::Status(status) => {
                let id = TermId(status.term);
                if status.display == Some(AgentState::Working) {
                    let _previous = self.power.working.insert(id, now);
                } else {
                    let _previous = self.power.working.remove(&id);
                }
            }
            RuntimeEvent::Exited(id, _) => {
                let _previous = self.power.working.remove(&id);
            }
            _ => return,
        }
        let _deadline = self.refresh_power(now);
    }

    /// Acquires or releases the hold, announces changes, and returns the next lease deadline.
    pub(super) fn refresh_power(&mut self, now: u64) -> Option<u64> {
        let mode = self.saved.power_mode;
        let power = &mut self.power;
        power
            .working
            .retain(|_, seen| now.saturating_sub(*seen) < LEASE_MS);
        if power.hold.as_mut().is_some_and(|hold| !hold.is_alive()) {
            power.hold = None;
        }
        if !wanted(mode, power.working.len()) {
            power.hold = None;
        } else if power.hold.is_none() && power.error.is_none() && awake::SUPPORTED {
            match Awake::hold() {
                Ok(hold) => power.hold = Some(hold),
                Err(error) => {
                    diagnostic(format_args!("cannot prevent idle sleep: {error}"));
                    power.error = Some(error.to_string());
                }
            }
        }
        let current = (mode, power.hold.is_some());
        let deadline = (mode == PowerMode::Agent)
            .then(|| {
                power
                    .working
                    .values()
                    .min()
                    .map(|seen| seen.saturating_add(LEASE_MS))
            })
            .flatten();
        if power.announced != Some(current) {
            power.announced = Some(current);
            self.notify(RuntimeEvent::Power {
                mode,
                active: current.1,
            });
        }
        deadline
    }

    fn power_status(&self) -> PowerStatus {
        PowerStatus {
            mode: self.saved.power_mode,
            active: self.power.hold.is_some(),
            supported: awake::SUPPORTED,
            working: u32::try_from(self.power.working.len()).unwrap_or(u32::MAX),
            error: self.power.error.clone(),
        }
    }
}

impl Runtime {
    /// Returns the sleep prevention mode and whether it is held.
    pub(crate) fn power_status(&self) -> PowerStatus {
        let mut state = self.shared.lock();
        let _deadline = state.refresh_power(now_ms());
        state.power_status()
    }

    /// Persists a new mode, clears a previous failure, and applies the mode immediately.
    pub(crate) fn set_power_mode(&self, mode: PowerMode) -> PowerStatus {
        let status = {
            let mut state = self.shared.lock();
            state.saved.power_mode = mode;
            state.power.error = None;
            let _deadline = state.refresh_power(now_ms());
            state.power_status()
        };
        self.shared.saver.dirty();
        self.shared.controls_changed.notify_one();
        status
    }
}

#[cfg(test)]
mod tests;
