use krill_protocol::agent::{ChatItem, ChatRole};
use serde_json::Value;

use super::{MAX_SUMMARY, MAX_TEXT, arguments_summary, bounded, call, text_blocks};

pub(super) fn parse(row: &Value) -> Option<Vec<ChatItem>> {
    if row.get("type")?.as_str()? != "response_item" {
        return None;
    }
    let item = row.get("payload")?;
    let item = match item.get("type")?.as_str()? {
        "message" => message(item)?,
        "function_call" => function_call(item)?,
        "custom_tool_call" => custom_call(item)?,
        "function_call_output" | "custom_tool_call_output" => tool_result(item)?,
        _ => return None,
    };
    Some(vec![item])
}

fn message(item: &Value) -> Option<ChatItem> {
    let role = match item.get("role")?.as_str()? {
        "user" => ChatRole::User,
        "assistant" => ChatRole::Assistant,
        _ => return None,
    };
    let text = text_blocks(item.get("content")?, MAX_TEXT);
    if text.is_empty() || text.trim_start().starts_with("<environment_context>") {
        return None;
    }
    Some(ChatItem::Message { role, text })
}

fn function_call(item: &Value) -> Option<ChatItem> {
    let name = item.get("name")?.as_str()?;
    let args = item
        .get("arguments")
        .and_then(Value::as_str)
        .and_then(|encoded| serde_json::from_str(encoded).ok())
        .unwrap_or(Value::Null);
    Some(call(name, arguments_summary(name, &args)))
}

fn custom_call(item: &Value) -> Option<ChatItem> {
    let name = item.get("name")?.as_str()?;
    let command = if name == "exec" {
        item.get("input")
            .and_then(Value::as_str)
            .and_then(exec_command)
    } else {
        None
    };
    Some(call(name, command.as_deref().unwrap_or(name)))
}

fn exec_command(input: &str) -> Option<String> {
    let mut chars = input
        .trim_start()
        .strip_prefix("text(await tools.exec_command(")?
        .trim_start()
        .strip_prefix('{')?
        .trim_start()
        .strip_prefix("cmd:")?
        .trim_start()
        .chars();
    let quote = chars.next().filter(|&c| matches!(c, '\'' | '"'))?;
    let mut text = String::new();
    while let Some(c) = chars.next() {
        match c {
            c if c == quote => return Some(text),
            '\\' => text.push(match chars.next()? {
                c @ ('\\' | '\'' | '"') => c,
                'n' => '\n',
                'r' => '\r',
                't' => '\t',
                _ => return None,
            }),
            c => text.push(c),
        }
    }
    None
}

fn tool_result(item: &Value) -> Option<ChatItem> {
    let output = item.get("output")?;
    let decoded = if output.is_object() {
        Some(output.clone())
    } else {
        output.as_str().and_then(decode_result).or_else(|| {
            output
                .as_array()?
                .iter()
                .find_map(|part| decode_result(part.get("text")?.as_str()?))
        })
    };
    let (summary, failed) = decoded.as_ref().map_or_else(
        || {
            let summary = text_blocks(output, MAX_SUMMARY);
            let failed = summary.starts_with("aborted by user")
                || summary
                    .lines()
                    .find_map(|line| line.strip_prefix("Exit code: "))
                    .and_then(|code| code.trim().parse::<i64>().ok())
                    .is_some_and(|code| code != 0);
            (summary, failed)
        },
        |data| {
            let result = data.get("output").unwrap_or(&Value::Null);
            let failed = data
                .get("exit_code")
                .and_then(Value::as_i64)
                .is_some_and(|code| code != 0);
            (text_blocks(result, MAX_SUMMARY), failed)
        },
    );
    Some(ChatItem::ToolResult {
        name: item
            .get("name")
            .and_then(Value::as_str)
            .map(|name| bounded(name, MAX_SUMMARY)),
        summary,
        error: failed
            || item
                .get("is_error")
                .and_then(Value::as_bool)
                .unwrap_or_default(),
    })
}

fn decode_result(text: &str) -> Option<Value> {
    let data: Value = serde_json::from_str(text).ok()?;
    (data.get("output").is_some() && data.get("exit_code").is_some()).then_some(data)
}
