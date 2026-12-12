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
    /// First 16 lowercase SHA-256 hex digits of the serialized dialog fields.
    pub fingerprint: String,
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
    /// Fingerprint displayed when the caller picked the choice.
    pub expect: String,
}

/// A normalized item in an agent conversation.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ChatItem {
    /// Text from a user or assistant.
    Message {
        /// Who wrote the message.
        role: ChatRole,
        /// Bounded message text.
        text: String,
    },
    /// An assistant called a tool.
    ToolCall {
        /// Tool name reported by the agent.
        name: String,
        /// Bounded description of the call.
        summary: String,
    },
    /// A tool returned a result.
    ToolResult {
        /// Tool name, if included in the result.
        name: Option<String>,
        /// Bounded result text.
        summary: String,
        /// Whether the tool failed or was canceled.
        error: bool,
    },
}

/// Author of a chat message.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatRole {
    /// User input.
    User,
    /// Agent output.
    Assistant,
}

/// One chat item with its transcript position.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatEntry {
    /// Byte offset immediately after the source line.
    pub cursor: u64,
    /// Timestamp reported by the agent, if present.
    pub at: Option<String>,
    /// Normalized transcript item.
    pub item: ChatItem,
}

/// Opens a channel streaming an agent conversation.
pub const CHAT_SUBSCRIBE: &str = "chat.subscribe";
/// Reads a page of normalized transcript history without opening a channel.
pub const CHAT_HISTORY: &str = "chat.history";
/// Writes a chat reply to the agent terminal.
pub const CHAT_REPLY: &str = "chat.reply";

/// Arguments for opening a transcript subscription.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatSubscribeParams {
    /// Terminal owning the transcript.
    pub id: TermId,
    /// Cursor to resume at, or none for the most recent entries.
    pub cursor: Option<u64>,
}

/// The channel and initial transcript for a subscription.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatSubscribeResult {
    /// Nonzero channel carrying newline-delimited chat events.
    pub channel: u32,
    /// Transcript path at the time the subscription opened.
    pub transcript: String,
}

/// Smallest JSON result budget accepted for a history page.
pub const CHAT_HISTORY_MIN_BYTES: u32 = 1024;
/// Default and maximum JSON result budget, with room for the RPC envelope.
pub const CHAT_HISTORY_MAX_BYTES: u32 = (1 << 20) - 128;

/// Selects a bounded transcript page.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatHistoryParams {
    /// Terminal owning the transcript.
    pub id: TermId,
    /// Exclusive byte cursor, or none to start at the newest complete line.
    pub before: Option<u64>,
    /// Serialized reply result budget in bytes, within the history budget constants.
    pub max_bytes: Option<u32>,
    /// Session identity returned by the initial page, when continuing that history.
    pub session: Option<String>,
}

/// History row carrying its source cursor and preview status.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatHistoryEntry {
    /// Cursor, timestamp, and normalized item.
    #[serde(flatten)]
    pub entry: ChatEntry,
    /// The item or a group sharing its cursor had content omitted.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
}

/// One bounded page in chronological order.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatHistoryPage {
    /// Rows with cursors strictly lower than the requested boundary.
    pub entries: Vec<ChatHistoryEntry>,
    /// Boundary to pass verbatim for the next older page, including after an empty
    /// page. None means the start of the transcript was reached.
    pub before: Option<u64>,
    /// Cursor after the newest complete source line in the requested range.
    /// Use the initial page's value to open the live subscription without overlap.
    pub resume: u64,
}

/// A page and the agent session whose transcript provided it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatHistoryResult {
    /// Agent session identifier used to validate follow-up requests.
    pub session: String,
    /// Requested page.
    #[serde(flatten)]
    pub page: ChatHistoryPage,
}

/// Text to paste and submit at the agent terminal.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatReplyParams {
    /// Terminal receiving the reply.
    pub id: TermId,
    /// Reply text, up to 16 KiB.
    pub text: String,
    /// Opts into a PTY write receipt. Omission keeps the legacy response.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub confirm: bool,
}

/// Successful result of an opted-in chat reply.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ChatReplyResult {
    /// The holder confirmed that all bytes were written to the PTY.
    pub confirmed: bool,
}

/// One line in a chat stream.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum ChatEvent {
    /// A normalized transcript item.
    Entry {
        /// Item and cursor carried beside the event type.
        #[serde(flatten)]
        entry: ChatEntry,
    },
    /// Transcript was replaced or truncated and the cursor starts at zero.
    Reset,
    /// All currently available entries have been sent.
    CaughtUp,
}
