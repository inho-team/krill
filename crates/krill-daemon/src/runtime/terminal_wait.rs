use std::sync::mpsc::RecvTimeoutError;
use std::time::{Duration, Instant};

use super::{EventSub, Runtime, RuntimeError, RuntimeEvent, TermId, TermInfo, TermState};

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
                Ok(RuntimeEvent::Status(status)) if status.term == id.0 => {
                    info.status = status.display;
                    info.status_seq = status.seq;
                }
                Ok(RuntimeEvent::Exited(term, exit)) if term == id => {
                    info.state = TermState::Exited(exit);
                    info.status = None;
                }
                Ok(RuntimeEvent::Created(term)) if term == id => info.state = TermState::Running,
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

#[cfg(all(test, unix))]
mod tests {
    use std::cell::Cell;
    use std::fs;
    use std::time::Duration;

    use krill_core::status::AgentState;

    use super::{Runtime, TermId};
    use crate::paths::SessionPaths;
    use crate::runtime::RunRequest;
    use crate::runtime::terminals::Record;

    #[test]
    fn terminal_wait_observes_queued_idle_before_newer_working() {
        let directory =
            std::env::temp_dir().join(format!("krill-transient-wait-{}", std::process::id()));
        let paths = SessionPaths::at(directory.clone(), "transient");
        let runtime = Runtime::start(paths, "transient-wait".into()).unwrap();
        let id = TermId(1);
        let request = RunRequest {
            argv: Vec::new(),
            cwd: directory.clone(),
            env: Vec::new(),
            label: None,
            agent: None,
            cols: 80,
            rows: 24,
        };
        {
            let mut state = runtime.shared.lock();
            let _previous = state
                .saved
                .terminals
                .insert(id, Record::new(&request, 0, None));
            state.started(id, 1);
        }
        runtime.report_status(id, b"state=working").unwrap();

        let first = Cell::new(true);
        let result = runtime
            .wait_terminal(id, Duration::from_millis(200), |info| {
                if first.replace(false) {
                    runtime.report_status(id, b"state=idle").unwrap();
                    runtime.report_status(id, b"state=working").unwrap();
                }
                info.status == Some(AgentState::Idle)
            })
            .unwrap();
        assert_eq!(result.unwrap().status, Some(AgentState::Idle));
        assert_eq!(
            runtime.terminal(id).unwrap().status,
            Some(AgentState::Working)
        );
        runtime.shutdown();
        fs::remove_dir_all(directory).unwrap();
    }
}
