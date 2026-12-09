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
