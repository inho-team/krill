use std::sync::Weak;

use krill_core::orch::delivery::TermSnapshot;
use krill_protocol::api::TermState as WireState;

use crate::platform::Wake;

use super::{EventSub, Runtime, TermId, TermState};

impl Runtime {
    pub(crate) fn orchestration_events(&self, wake: Weak<Wake>) -> EventSub {
        self.shared.lock().subscribe(Some(wake))
    }

    pub(crate) fn orchestration_snapshot(&self, id: TermId, waiting: bool) -> Option<TermSnapshot> {
        let state = self.shared.lock();
        let terminal = state.terminal(id)?;
        let lifecycle = match terminal.state {
            TermState::Starting => WireState::Starting,
            TermState::Running => WireState::Running,
            TermState::Unreachable => WireState::Unreachable,
            TermState::Exited(_) => WireState::Exited,
        };
        Some(TermSnapshot {
            state: lifecycle,
            agent: terminal.agent,
            status: terminal.status,
            last_human_input: state.saved.terminals.get(&id)?.last_human_input,
            waiting,
        })
    }
}
