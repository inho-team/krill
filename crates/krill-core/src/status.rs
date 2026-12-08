//! Agent status reports from terminal programs.

pub mod book;
pub mod osc;

/// The status shown to the user.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AgentState {
    /// The agent is running.
    Working,
    /// The agent needs user action or encountered an error.
    Blocked,
    /// The agent finished and the user has yet to acknowledge it.
    Done,
    /// The agent is waiting for input or its completion was acknowledged.
    Idle,
}

/// The state reported by a program.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ReportedState {
    /// The program is running.
    Working,
    /// The program is waiting for user action.
    Blocked,
    /// The program finished its work.
    Done,
    /// The program is waiting for its next instruction.
    Idle,
    /// The program stopped after an error.
    Error,
    /// The addressed status should be removed.
    Clear,
}

/// The action a blocked program needs from the user.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum BlockedKind {
    /// Approval to proceed.
    Permission,
    /// An answer to a question.
    Question,
    /// Authentication or credentials.
    Auth,
}

/// One complete program status report.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Report {
    /// The state reported by the program.
    pub state: ReportedState,
    /// The record identifier, or `None` for the root record.
    pub id: Option<String>,
    /// The stable program name, when supplied.
    pub app: Option<String>,
    /// The action needed when the program is blocked.
    pub kind: Option<BlockedKind>,
    /// The percentage completed when the program is working or blocked.
    pub progress: Option<u8>,
    /// The decoded human-readable label.
    pub title: Option<String>,
    /// The decoded human-readable status message.
    pub msg: Option<String>,
}
