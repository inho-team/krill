use krill_protocol::agent::{ChatItem, ChatRole};
use serde_json::Value;

use super::{MAX_SUMMARY, MAX_TEXT, arguments_summary, bounded, call, text_blocks};

pub(super) fn parse(row: &Value) -> Option<Vec<ChatItem>> {
    let role = match row.get("type")?.as_str()? {
        "user" => ChatRole::User,
        "assistant" => ChatRole::Assistant,
        _ => return None,
    };
    if row.get("isMeta").and_then(Value::as_bool) == Some(true) {
        return None;
    }
    let content = row.get("message")?.get("content")?;
    if let Some(text) = content.as_str() {
        return Some(vec![message(role, text)]);
    }
    Some(
        content
            .as_array()?
            .iter()
            .filter_map(|part| item(role, part))
            .collect(),
    )
}

fn item(role: ChatRole, part: &Value) -> Option<ChatItem> {
    match part.get("type")?.as_str()? {
        "text" => Some(message(role, part.get("text")?.as_str()?)),
        "tool_use" if role == ChatRole::Assistant => {
            let name = part.get("name")?.as_str()?;
            let summary = arguments_summary(name, part.get("input").unwrap_or(&Value::Null));
            Some(call(name, summary))
        }
        "tool_result" if role == ChatRole::User => Some(ChatItem::ToolResult {
            name: part
                .get("name")
                .and_then(Value::as_str)
                .map(|name| bounded(name, MAX_SUMMARY)),
            summary: text_blocks(part.get("content").unwrap_or(&Value::Null), MAX_SUMMARY),
            error: part
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or_default(),
        }),
        _ => None,
    }
}

fn message(role: ChatRole, text: &str) -> ChatItem {
    ChatItem::Message {
        role,
        text: bounded(text, MAX_TEXT),
    }
}
