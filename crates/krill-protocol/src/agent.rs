//! Agent session metadata and structured interaction.

use serde::{Deserialize, Serialize};

use crate::api::{AgentKind, TermId};

/// Reports the session owning an agent terminal.
pub const AGENT_SESSION_REPORT: &str = "agent.session.report";
const MAX_FIELD: usize = 1024;

/// Identity and transcript location of an agent session.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AgentSession {
    /// Agent that owns the session.
    pub agent: AgentKind,
    /// Session identifier used in the agent's transcript.
    pub session_id: String,
    /// Path to the transcript, when supplied or found.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub transcript: Option<String>,
    /// Home containing Codex rollout files.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub codex_home: Option<String>,
}

impl AgentSession {
    /// Checks the session identifier and metadata byte limits.
    #[must_use]
    pub fn is_valid(&self) -> bool {
        (1..=128).contains(&self.session_id.len())
            && self
                .session_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_'))
            && [&self.transcript, &self.codex_home]
                .into_iter()
                .flatten()
                .all(|field| field.len() <= MAX_FIELD)
    }
}

/// Session metadata sent by an agent hook.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AgentSessionReportParams {
    /// Terminal running the agent.
    pub id: TermId,
    /// Session identity and transcript metadata.
    pub session: AgentSession,
}

/// Sends a validated response to the current terminal dialog.
pub const PROMPT_ANSWER: &str = "prompt.answer";

/// A dialog waiting for a response in an agent terminal.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Prompt {
    /// Whether the dialog asks for permission or a choice.
    pub kind: PromptKind,
    /// Heading of the dialog.
    pub title: String,
    /// Context from the dialog, including a command when visible.
    pub body: Vec<String>,
    /// Numbered choices, empty when the screen cannot be read reliably.
    pub options: Vec<PromptOption>,
}

/// Type of a waiting dialog.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PromptKind {
    /// Approval to perform an action.
    Permission,
    /// A question with choices.
    Question,
}

/// One numbered choice displayed by the agent.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PromptOption {
    /// Digit shown next to the choice.
    pub index: u8,
    /// Text shown next to the digit.
    pub label: String,
}

/// An answer to a numbered dialog choice.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PromptAnswerParams {
    /// Terminal displaying the dialog.
    pub id: TermId,
    /// Number of the selected choice.
    pub index: u8,
    /// Label displayed when the caller picked the choice.
    pub expect: String,
}
