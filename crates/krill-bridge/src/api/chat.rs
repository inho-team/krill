//! Agent chat history, replies and dialog answers exported to Flutter.

pub mod channel;

use anyhow::{Result, anyhow};
use krill_protocol::agent::{
    CHAT_HISTORY, CHAT_REPLY, ChatHistoryParams, ChatReplyParams, PROMPT_ANSWER, PromptAnswerParams,
};
use serde::Deserialize;
use serde_json::Value;

use crate::api::rpc::convert::{byte, int, unsigned};
use crate::api::rpc::{typed_call, typed_call_unit};
use crate::api::session::Session;

/// Author of a chat message.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ChatRoleView {
    /// User input.
    User,
    /// Agent output.
    Assistant,
}

/// A normalized item in an agent conversation.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum ChatItemView {
    /// Text from a user or assistant.
    Message {
        /// Who wrote the message.
        role: ChatRoleView,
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
    },
    /// An item type this app does not know; the screen skips it.
    Unknown {
        /// The `type` tag the daemon sent.
        kind: String,
    },
}

/// One history row with its transcript position.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChatRowView {
    /// Byte offset immediately after the source line.
    pub cursor: i64,
    /// The row's content.
    pub item: ChatItemView,
    /// The item or a group sharing its cursor had content omitted.
    pub truncated: bool,
}

/// One bounded page of history in chronological order.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChatPageView {
    /// Rows with cursors strictly lower than the requested boundary.
    pub entries: Vec<ChatRowView>,
    /// Boundary for the next older page, or none at the start of the transcript.
    pub before: Option<i64>,
    /// Cursor after the newest complete source line in the requested range.
    pub resume: Option<i64>,
    /// Agent session whose transcript provided the page.
    pub session: Option<String>,
}

/// Result of a chat reply.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq)]
pub struct ChatReplyView {
    /// The holder confirmed that all bytes were written to the PTY.
    #[serde(default)]
    pub confirmed: bool,
}

#[derive(Deserialize)]
struct WirePage {
    entries: Vec<WireRow>,
    #[serde(default)]
    before: Option<u64>,
    #[serde(default)]
    resume: Option<u64>,
    #[serde(default)]
    session: Option<String>,
}

#[derive(Deserialize)]
struct WireRow {
    cursor: u64,
    item: Value,
    #[serde(default)]
    truncated: bool,
}

fn text_field(item: &Value, field: &str) -> String {
    item.get(field)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_owned()
}

/// Reads one item as leniently as the screen always has: any role other
/// than `user` is an assistant, missing tool names and summaries are empty,
/// and a missing or unknown `type` becomes `Unknown`. Only a message
/// without text is malformed; `method` names the source in that error.
fn item_view(item: &Value, method: &str) -> Result<ChatItemView> {
    let kind = item.get("type").and_then(Value::as_str).unwrap_or_default();
    Ok(match kind {
        "message" => {
            let text = item
                .get("text")
                .and_then(Value::as_str)
                .ok_or_else(|| anyhow!("decode:{method}:message has no text"))?;
            let role = match item.get("role").and_then(Value::as_str) {
                Some("user") => ChatRoleView::User,
                _ => ChatRoleView::Assistant,
            };
            ChatItemView::Message {
                role,
                text: text.to_owned(),
            }
        }
        "tool_call" => ChatItemView::ToolCall {
            name: text_field(item, "name"),
            summary: text_field(item, "summary"),
        },
        "tool_result" => ChatItemView::ToolResult {
            name: item.get("name").and_then(Value::as_str).map(str::to_owned),
            summary: text_field(item, "summary"),
        },
        other => ChatItemView::Unknown {
            kind: other.to_owned(),
        },
    })
}

impl WireRow {
    fn into_view(self, method: &str) -> Result<ChatRowView> {
        Ok(ChatRowView {
            cursor: int(self.cursor, "cursor")?,
            item: item_view(&self.item, method)?,
            truncated: self.truncated,
        })
    }
}

impl WirePage {
    fn into_view(self) -> Result<ChatPageView> {
        let entries = self
            .entries
            .into_iter()
            .map(|row| row.into_view(CHAT_HISTORY))
            .collect::<Result<_>>()?;
        Ok(ChatPageView {
            entries,
            before: self.before.map(|value| int(value, "before")).transpose()?,
            resume: self.resume.map(|value| int(value, "resume")).transpose()?,
            session: self.session,
        })
    }
}

impl Session {
    /// Reads one page of an agent's normalized transcript.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request,
    /// `range:<field>:<value>` when a cursor does not fit an integer, or
    /// `decode:chat.history:<error>` when the page is malformed.
    pub async fn chat_history(
        &self,
        id: u32,
        before: Option<i64>,
        session: Option<String>,
    ) -> Result<ChatPageView> {
        let params = ChatHistoryParams {
            id,
            before: before.map(|value| unsigned(value, "before")).transpose()?,
            max_bytes: None,
            session,
        };
        let page: WirePage = typed_call(self, CHAT_HISTORY, &params).await?;
        page.into_view()
    }

    /// Pastes a reply into the agent terminal.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the reply.
    pub async fn chat_reply(&self, id: u32, text: String, confirm: bool) -> Result<ChatReplyView> {
        typed_call(self, CHAT_REPLY, &ChatReplyParams { id, text, confirm }).await
    }

    /// Answers a numbered dialog displayed by the agent.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the dialog changed or the daemon
    /// rejects the answer, or `range:index:<value>` for an index above 255.
    pub async fn prompt_answer(&self, id: u32, index: u32, expect: String) -> Result<()> {
        let params = PromptAnswerParams {
            id,
            index: byte(index, "index")?,
            expect,
        };
        typed_call_unit(self, PROMPT_ANSWER, &params).await
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{ChatItemView, ChatRoleView, WirePage};

    #[test]
    fn chat_history_keeps_unknown_item_types() {
        let page: WirePage = serde_json::from_value(json!({
            "session": "s1",
            "resume": 90,
            "before": 10,
            "entries": [
                {"cursor": 10, "at": "t", "item": {"type": "message", "role": "user", "text": "hi"}},
                {"cursor": 20, "item": {"type": "thinking", "text": "hmm"}},
                {"cursor": 30, "truncated": true,
                 "item": {"type": "tool_result", "summary": "ok", "error": false}},
            ],
        }))
        .unwrap();
        let view = page.into_view().unwrap();
        assert_eq!(view.before, Some(10));
        assert_eq!(view.resume, Some(90));
        assert_eq!(view.session.as_deref(), Some("s1"));
        let items: Vec<_> = view.entries.iter().map(|row| row.item.clone()).collect();
        assert_eq!(
            items,
            vec![
                ChatItemView::Message {
                    role: ChatRoleView::User,
                    text: "hi".into()
                },
                ChatItemView::Unknown {
                    kind: "thinking".into()
                },
                ChatItemView::ToolResult {
                    name: None,
                    summary: "ok".into()
                },
            ]
        );
        assert_eq!(
            view.entries
                .iter()
                .map(|row| row.truncated)
                .collect::<Vec<_>>(),
            [false, false, true]
        );
    }

    #[test]
    fn chat_history_rejects_cursors_above_i64() {
        let page: WirePage = serde_json::from_value(json!({
            "entries": [{"cursor": u64::MAX,
                "item": {"type": "message", "role": "user", "text": "x"}}],
        }))
        .unwrap();
        let error = page.into_view().unwrap_err().to_string();
        assert!(error.starts_with("range:cursor:"), "{error}");
    }

    #[test]
    fn chat_history_rejects_a_known_item_missing_fields() {
        let page: WirePage = serde_json::from_value(json!({
            "entries": [{"cursor": 1, "item": {"type": "message", "role": "user"}}],
        }))
        .unwrap();
        let error = page.into_view().unwrap_err().to_string();
        assert!(error.starts_with("decode:chat.history:"), "{error}");
    }

    fn one(item: &serde_json::Value) -> ChatItemView {
        let page: WirePage =
            serde_json::from_value(json!({"entries": [{"cursor": 1, "item": item}]})).unwrap();
        page.into_view().unwrap().entries.remove(0).item
    }

    #[test]
    fn unknown_role_is_an_assistant_message() {
        assert_eq!(
            one(&json!({"type": "message", "role": "system", "text": "t"})),
            ChatItemView::Message {
                role: ChatRoleView::Assistant,
                text: "t".into()
            }
        );
        assert_eq!(
            one(&json!({"type": "message", "text": "t"})),
            ChatItemView::Message {
                role: ChatRoleView::Assistant,
                text: "t".into()
            }
        );
    }

    #[test]
    fn tool_items_default_missing_fields() {
        assert_eq!(
            one(&json!({"type": "tool_call"})),
            ChatItemView::ToolCall {
                name: String::new(),
                summary: String::new()
            }
        );
        assert_eq!(
            one(&json!({"type": "tool_result"})),
            ChatItemView::ToolResult {
                name: None,
                summary: String::new()
            }
        );
    }

    #[test]
    fn item_without_type_is_unknown() {
        assert_eq!(
            one(&json!({"text": "x"})),
            ChatItemView::Unknown {
                kind: String::new()
            }
        );
    }
}
