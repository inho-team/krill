//! Idle sleep prevention driven by the power mode and working agents.

use std::collections::BTreeMap;
use std::time::{Duration, Instant};

use krill_protocol::power::{PowerMode, PowerStatus};

use super::state::State;
use super::subscriptions::RuntimeEvent;
use super::{Runtime, TermId, diagnostic};
use crate::platform::awake::{self, Awake};

/// A working report counts for two hours without a newer one, matching orca's lease.
const LEASE: Duration = Duration::from_hours(2);
const FIRST_RETRY_SECONDS: u16 = 5;
const MAX_RETRY_SECONDS: u16 = 300;
const HEALTHY_AFTER: Duration = Duration::from_secs(30);

struct Held {
    awake: Awake,
    since: Instant,
}

/// Volatile sleep prevention state; only the mode is persisted.
#[derive(Default)]
pub(super) struct Power {
    /// Lease deadlines for reports received since the daemon started.
    working: BTreeMap<TermId, Instant>,
    hold: Option<Held>,
    retry_at: Option<Instant>,
    retry_delay_secs: u16,
    error: Option<String>,
    announced: Option<(PowerMode, bool)>,
}

impl Power {
    /// Reports whether a lease deadline may need the controls thread.
    pub(super) fn has_leases(&self) -> bool {
        !self.working.is_empty()
    }

    fn clear_retry(&mut self) {
        self.retry_at = None;
        self.retry_delay_secs = 0;
    }

    fn failed(&mut self, now: Instant, reason: String) -> Instant {
        diagnostic(format_args!("cannot prevent idle sleep: {reason}"));
        self.error = Some(reason);
        self.retry_delay_secs = self
            .retry_delay_secs
            .saturating_mul(2)
            .clamp(FIRST_RETRY_SECONDS, MAX_RETRY_SECONDS);
        let retry_at = now + Duration::from_secs(self.retry_delay_secs.into());
        self.retry_at = Some(retry_at);
        retry_at
    }

    fn refresh_hold(&mut self, now: Instant, wanted: bool) -> Option<Instant> {
        if !wanted || !awake::SUPPORTED {
            self.hold = None;
            // Preserve backoff across gaps in demand so status flapping cannot force retries.
            return None;
        }
        let poll = Duration::from_secs(FIRST_RETRY_SECONDS.into());
        if let Some(held) = &mut self.hold {
            if !held.awake.is_alive() {
                self.hold = None;
                return Some(self.failed(now, "sleep prevention stopped unexpectedly".into()));
            }
            let remaining = HEALTHY_AFTER.saturating_sub(now.duration_since(held.since));
            return if remaining.is_zero() {
                self.retry_delay_secs = 0;
                Some(now + HEALTHY_AFTER)
            } else {
                Some(now + remaining.min(poll))
            };
        }
        if let Some(retry_at) = self.retry_at.filter(|&retry_at| now < retry_at) {
            return Some(retry_at);
        }
        match Awake::hold() {
            Ok(awake) => {
                self.hold = Some(Held { awake, since: now });
                self.error = None;
                self.retry_at = None;
                Some(now + poll)
            }
            Err(error) => Some(self.failed(now, error.to_string())),
        }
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
    /// Renews a live working lease or ends it when the terminal stops working.
    pub(super) fn observe_power(&mut self, id: TermId, working: bool) {
        let now = Instant::now();
        if working {
            let _previous = self.power.working.insert(id, now + LEASE);
        } else if self.power.working.remove(&id).is_none() {
            return;
        }
        let _deadline = self.refresh_power(now);
    }

    /// Reconciles the hold and returns the next lease, retry, or health deadline.
    pub(super) fn refresh_power(&mut self, now: Instant) -> Option<Instant> {
        let mode = self.saved.power_mode;
        let power = &mut self.power;
        power.working.retain(|_, deadline| now < *deadline);
        let hold_deadline = power.refresh_hold(now, wanted(mode, power.working.len()));
        let current = (mode, power.hold.is_some());
        let lease_deadline = if mode == PowerMode::Agent {
            power.working.values().copied().min()
        } else {
            None
        };
        if power.announced != Some(current) {
            power.announced = Some(current);
            self.notify(RuntimeEvent::Power {
                mode,
                active: current.1,
            });
        }
        hold_deadline.into_iter().chain(lease_deadline).min()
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
        let _deadline = state.refresh_power(Instant::now());
        state.power_status()
    }

    /// Persists a new mode, clears a previous failure, and applies the mode immediately.
    pub(crate) fn set_power_mode(&self, mode: PowerMode) -> PowerStatus {
        let status = {
            let mut state = self.shared.lock();
            state.saved.power_mode = mode;
            state.power.error = None;
            state.power.clear_retry();
            let _deadline = state.refresh_power(Instant::now());
            state.power_status()
        };
        self.shared.saver.dirty();
        self.shared.controls_changed.notify_one();
        status
    }
}

#[cfg(test)]
mod tests;
