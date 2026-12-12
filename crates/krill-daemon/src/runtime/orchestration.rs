use std::sync::Weak;
use std::time::Instant;

use krill_ai::orch::delivery::{Decision, TermSnapshot, decide};
use krill_core::status::AgentState;
use krill_protocol::api::TermState as WireState;
use krill_protocol::holder::Msg;

use crate::platform::Wake;

use super::state::State;
use super::{EventSub, Runtime, RuntimeError, TermId, TermState};

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum InputDisposition {
    Written,
    Deferred,
    Dormant,
}

impl Runtime {
    pub(crate) fn chat_input(&self, id: TermId, bytes: &[u8]) -> Result<bool, RuntimeError> {
        let result = self.ordered_input(
            id,
            bytes,
            true,
            |state| {
                if chat_pending(state, id) {
                    InputDisposition::Deferred
                } else {
                    InputDisposition::Written
                }
            },
            |_| {},
        );
        match result {
            Err(RuntimeError::Disconnected) if chat_pending(&self.shared.lock(), id) => Ok(false),
            result => result.map(|disposition| disposition == InputDisposition::Written),
        }
    }

    pub(crate) fn orchestration_events(&self, wake: Weak<Wake>) -> EventSub {
        self.shared.lock().subscribe(Some(wake))
    }

    pub(crate) fn orchestration_dormant(&self, id: TermId) -> bool {
        disposition(&self.shared.lock(), id, false) == InputDisposition::Dormant
    }

    pub(crate) fn orchestration_input(
        &self,
        id: TermId,
        bytes: &[u8],
        waiting: bool,
    ) -> Result<InputDisposition, RuntimeError> {
        match self.ordered_input(
            id,
            bytes,
            false,
            |state| disposition(state, id, waiting),
            |_| {},
        ) {
            Err(RuntimeError::Disconnected | RuntimeError::UnknownTerminal(_)) => {
                Ok(disposition(&self.shared.lock(), id, waiting).defer_write())
            }
            result => result,
        }
    }

    pub(super) fn ordered_input(
        &self,
        id: TermId,
        bytes: &[u8],
        human: bool,
        guard: impl FnOnce(&State) -> InputDisposition,
        after_write: impl FnOnce(&mut State),
    ) -> Result<InputDisposition, RuntimeError> {
        let link = self.link_for(id)?;
        link.with_writer(|send| {
            // Keep the holder writer and runtime state locked together so no status
            // transition or human write can interleave with a guarded decision.
            let mut state = self.shared.lock();
            let disposition = guard(&state);
            if disposition != InputDisposition::Written {
                return Ok(disposition);
            }
            if state.closing || !std::ptr::eq(state.link_for(id)?.as_ref(), link.as_ref()) {
                return Err(RuntimeError::Disconnected);
            }
            let mut messages = state.take_controls(id);
            messages.push(Msg::Input {
                term: id.0,
                bytes: bytes.to_vec(),
            });
            send(messages)?;
            after_write(&mut state);
            if human
                && !bytes.is_empty()
                && let Some(term) = state.saved.terminals.get_mut(&id)
            {
                term.last_human_input = Some(Instant::now());
            }
            Ok(InputDisposition::Written)
        })
    }
}

pub(super) fn chat_pending(state: &State, id: TermId) -> bool {
    state.book.get(id.0).and_then(|status| status.display) == Some(AgentState::Blocked)
        || state
            .saved
            .terminals
            .get(&id)
            .is_some_and(|term| term.prompt.is_some())
}

impl InputDisposition {
    fn defer_write(self) -> Self {
        match self {
            Self::Written => Self::Deferred,
            other => other,
        }
    }
}

fn disposition(state: &State, id: TermId, waiting: bool) -> InputDisposition {
    let Some(terminal) = state.terminal(id) else {
        return InputDisposition::Dormant;
    };
    if state.closing || terminal.agent.is_none() {
        return InputDisposition::Dormant;
    }
    let lifecycle = match terminal.state {
        TermState::Starting => return InputDisposition::Deferred,
        TermState::Running => WireState::Running,
        TermState::Unreachable => WireState::Unreachable,
        TermState::Exited(_) => return InputDisposition::Dormant,
    };
    let snapshot = TermSnapshot {
        state: lifecycle,
        agent: terminal.agent,
        status: terminal.status,
        last_human_input: state
            .saved
            .terminals
            .get(&id)
            .and_then(|term| term.last_human_input),
        waiting,
    };
    match decide(&snapshot, Instant::now()) {
        Decision::Deliver => InputDisposition::Written,
        Decision::Hold(_) => InputDisposition::Deferred,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::fs;
    use std::sync::{Arc, mpsc};
    use std::thread;
    use std::time::Duration;

    use krill_protocol::api::AgentKind;

    use super::{InputDisposition, Runtime, TermId};
    use crate::paths::SessionPaths;
    use crate::runtime::RunRequest;
    use crate::runtime::connection::Link;
    use crate::runtime::terminals::Record;

    #[test]
    fn chat_input_reports_prompt_pending_when_holder_is_unreachable() {
        let directory =
            std::env::temp_dir().join(format!("krill-chat-unreachable-{}", std::process::id()));
        let paths = SessionPaths::at(directory.clone(), "unreachable");
        let runtime = Runtime::start(paths, "test".into()).unwrap();
        let id = TermId(1);
        let request = RunRequest {
            argv: Vec::new(),
            cwd: directory.clone(),
            env: Vec::new(),
            label: None,
            agent: Some(AgentKind::Codex),
            cols: 80,
            rows: 24,
        };
        {
            let mut state = runtime.shared.lock();
            let mut record = Record::new(&request, 0, None);
            record.holder_socket = Some(directory.join("absent-holder.sock"));
            let _previous = state.saved.terminals.insert(id, record);
            state.started(id, 1);
        }
        runtime.report_status(id, b"state=blocked").unwrap();
        assert!(!runtime.chat_input(id, b"reply").unwrap());
        runtime.shutdown();
        fs::remove_dir_all(directory).unwrap();
    }

    #[test]
    fn guarded_input_checks_status_after_waiting_for_holder_writer() {
        let directory =
            std::env::temp_dir().join(format!("krill-ordered-input-{}", std::process::id()));
        let runtime = Runtime::start(
            SessionPaths::at(directory.clone(), "ordered"),
            "ordered".into(),
        )
        .unwrap();
        let id = TermId(1);
        let path = directory.join("fake-holder");
        let (link, _peer) = Link::test_pair(path.clone()).unwrap();
        {
            let mut state = runtime.shared.lock();
            let mut record = Record::new(
                &RunRequest {
                    argv: Vec::new(),
                    cwd: directory.clone(),
                    env: Vec::new(),
                    label: None,
                    agent: Some(AgentKind::Codex),
                    cols: 80,
                    rows: 24,
                },
                0,
                None,
            );
            record.holder_socket = Some(path.clone());
            let _previous = state.saved.terminals.insert(id, record);
            let _previous = state.links.insert(path.clone(), Arc::clone(&link));
            state.started(id, 1);
        }
        runtime.report_status(id, b"state=working").unwrap();
        assert!(block_before_write(&runtime, &link, id) == InputDisposition::Deferred);
        let _link = runtime.shared.lock().links.remove(&path);
        runtime.shutdown();
        fs::remove_dir_all(directory).unwrap();
    }

    #[expect(
        clippy::unwrap_used,
        reason = "A failed test rendezvous should fail at the operation"
    )]
    fn block_before_write(runtime: &Runtime, link: &Link, id: TermId) -> InputDisposition {
        thread::scope(|scope| {
            let (started, wait) = mpsc::channel();
            let attempt = link
                .with_writer(|_| {
                    let attempt = scope.spawn(move || attempt_write(runtime, id, &started));
                    wait.recv_timeout(Duration::from_secs(2)).unwrap();
                    runtime.report_status(id, b"state=blocked")?;
                    Ok(attempt)
                })
                .unwrap();
            attempt.join().unwrap()
        })
    }

    #[expect(
        clippy::unwrap_used,
        reason = "A failed test write should fail at the operation"
    )]
    fn attempt_write(
        runtime: &Runtime,
        id: TermId,
        started: &mpsc::Sender<()>,
    ) -> InputDisposition {
        started.send(()).unwrap();
        runtime.orchestration_input(id, b"pointer", false).unwrap()
    }
}
