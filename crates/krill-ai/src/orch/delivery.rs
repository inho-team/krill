//! Pure policy for deciding when to write a pointer to a terminal.

use std::time::{Duration, Instant};

use krill_protocol::api::{AgentKind, TermState};

use krill_core::status::AgentState;

const HUMAN_INPUT_GRACE: Duration = Duration::from_millis(1500);

/// Terminal and waiter state sampled for one delivery attempt.
#[derive(Clone, Copy, Debug)]
pub struct TermSnapshot {
    /// Terminal lifecycle.
    pub state: TermState,
    /// Launcher-selected agent kind.
    pub agent: Option<AgentKind>,
    /// Latest visible agent status.
    pub status: Option<AgentState>,
    /// Latest human input in this daemon generation.
    pub last_human_input: Option<Instant>,
    /// A check caller is already waiting for mail.
    pub waiting: bool,
}

/// The action permitted by the delivery policy.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Decision {
    /// The pointer can be sent to the PTY.
    Deliver,
    /// The pointer must wait.
    Hold(HoldReason),
}

/// Why a pointer cannot be written now.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HoldReason {
    /// The terminal exited or is unreachable.
    Exited,
    /// The agent is blocked by a prompt or dialog.
    Blocked,
    /// A human used the terminal within the grace period.
    HumanInput,
    /// The terminal was not launched as a supported agent.
    NotAgent,
    /// A check caller should receive the messages directly.
    Waiting,
}

/// Decides whether a pointer can be written at the given instant.
pub fn decide(snapshot: &TermSnapshot, now: Instant) -> Decision {
    let reason = if snapshot.waiting {
        HoldReason::Waiting
    } else if matches!(snapshot.state, TermState::Exited | TermState::Unreachable) {
        HoldReason::Exited
    } else if snapshot.status == Some(AgentState::Blocked) {
        HoldReason::Blocked
    } else if snapshot
        .last_human_input
        .is_some_and(|last| now.saturating_duration_since(last) < HUMAN_INPUT_GRACE)
    {
        HoldReason::HumanInput
    } else if snapshot.agent.is_none() {
        HoldReason::NotAgent
    } else {
        return Decision::Deliver;
    };
    Decision::Hold(reason)
}

#[cfg(test)]
mod tests {
    use super::{
        AgentKind, AgentState, Decision, Duration, HoldReason, Instant, TermSnapshot, TermState,
        decide,
    };

    #[test]
    fn delivery_decision_table() {
        let now = Instant::now();
        let working = TermSnapshot {
            state: TermState::Running,
            agent: Some(AgentKind::Claude),
            status: Some(AgentState::Working),
            last_human_input: None,
            waiting: false,
        };
        for (snapshot, expected) in [
            (working, Decision::Deliver),
            (
                TermSnapshot {
                    agent: Some(AgentKind::Codex),
                    ..working
                },
                Decision::Deliver,
            ),
            (
                TermSnapshot {
                    state: TermState::Exited,
                    ..working
                },
                Decision::Hold(HoldReason::Exited),
            ),
            (
                TermSnapshot {
                    state: TermState::Unreachable,
                    ..working
                },
                Decision::Hold(HoldReason::Exited),
            ),
            (
                TermSnapshot {
                    status: Some(AgentState::Blocked),
                    ..working
                },
                Decision::Hold(HoldReason::Blocked),
            ),
            (
                TermSnapshot {
                    last_human_input: now.checked_sub(Duration::from_millis(1499)),
                    ..working
                },
                Decision::Hold(HoldReason::HumanInput),
            ),
            (
                TermSnapshot {
                    last_human_input: now.checked_sub(Duration::from_millis(1500)),
                    ..working
                },
                Decision::Deliver,
            ),
            (
                TermSnapshot {
                    agent: None,
                    ..working
                },
                Decision::Hold(HoldReason::NotAgent),
            ),
            (
                TermSnapshot {
                    waiting: true,
                    ..working
                },
                Decision::Hold(HoldReason::Waiting),
            ),
        ] {
            assert_eq!(decide(&snapshot, now), expected, "{snapshot:?}");
        }
    }
}
