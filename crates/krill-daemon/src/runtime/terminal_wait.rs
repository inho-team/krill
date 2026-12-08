use std::sync::mpsc::RecvTimeoutError;
use std::time::{Duration, Instant};

use super::{EventSub, Runtime, RuntimeError, RuntimeEvent, TermId, TermInfo};

impl Runtime {
    pub(crate) fn wait_terminal(
        &self,
        id: TermId,
        timeout: Duration,
        ready: impl Fn(&TermInfo) -> bool,
    ) -> Result<Option<TermInfo>, RuntimeError> {
        let started = Instant::now();
        let (mut info, mut events) = self.observe_terminal(id)?;
        loop {
            if ready(&info) {
                return Ok(Some(info));
            }
            let remaining = timeout.saturating_sub(started.elapsed());
            if remaining.is_zero() {
                return Ok(None);
            }
            match events.recv_timeout(remaining) {
                Ok(_) if events.missed() => (info, events) = self.observe_terminal(id)?,
                Ok(event) if event_terminal(event) == id => info = self.terminal(id)?,
                Ok(_) => {}
                Err(RecvTimeoutError::Disconnected) => {
                    (info, events) = self.observe_terminal(id)?;
                }
                Err(RecvTimeoutError::Timeout) => return Ok(None),
            }
        }
    }

    fn observe_terminal(&self, id: TermId) -> Result<(TermInfo, EventSub), RuntimeError> {
        // Hold the same lock for the snapshot and subscription to avoid missing a transition.
        let mut state = self.shared.lock();
        if state.closing {
            return Err(RuntimeError::Disconnected);
        }
        let info = state
            .terminal(id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        Ok((info, state.subscribe(None)))
    }
}

fn event_terminal(event: RuntimeEvent) -> TermId {
    match event {
        RuntimeEvent::Created(id) | RuntimeEvent::Exited(id, _) => id,
        RuntimeEvent::Status(status) => TermId(status.term),
    }
}
