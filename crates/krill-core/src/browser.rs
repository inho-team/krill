//! Normalization and isolation for the external browser tool.

use std::ffi::{OsStr, OsString};
use std::path::Path;

use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde::Deserialize;
use serde_json::{Value, json};

/// Maps Krill command aliases to agent-browser tokens while preserving user values.
pub fn command_tokens(command: &str, mut args: Vec<String>) -> Vec<String> {
    let command = match command {
        "exec" => return args,
        "goto" => "open",
        other => other,
    };
    if command == "tab" && args.first().is_some_and(|token| token == "switch") {
        drop(args.remove(0));
    }
    args.insert(0, command.into());
    args
}

/// Extracts the screenshot option that agent-browser only accepts at batch scope.
pub fn batch_annotates(commands: &mut [Vec<String>]) -> bool {
    let mut annotate = false;
    for command in commands
        .iter_mut()
        .filter(|tokens| tokens.first().is_some_and(|name| name == "screenshot"))
    {
        let len = command.len();
        command.retain(|token| token != "--annotate");
        annotate |= command.len() != len;
    }
    annotate
}

/// Selects the browser profile key for a terminal.
pub fn profile_key(terminal: krill_protocol::api::TermId) -> String {
    format!("term-{terminal}")
}

/// Replaces inherited browser controls with Krill-owned settings.
pub fn isolated_environment(
    inherited: impl IntoIterator<Item = (OsString, OsString)>,
    config: &Path,
    sockets: &Path,
) -> Vec<(OsString, OsString)> {
    let mut environment: Vec<_> = inherited
        .into_iter()
        .filter(|(key, _)| {
            !key.to_string_lossy()
                .to_ascii_uppercase()
                .starts_with("AGENT_BROWSER_")
        })
        .collect();
    environment.extend(
        [
            ("AGENT_BROWSER_IDLE_TIMEOUT_MS", OsStr::new("600000")),
            ("AGENT_BROWSER_NO_VERSION_CHECK", OsStr::new("1")),
            ("AGENT_BROWSER_NO_AUTO_DIALOG", OsStr::new("1")),
            ("AGENT_BROWSER_CONFIG", config.as_os_str()),
            ("AGENT_BROWSER_SOCKET_DIR", sockets.as_os_str()),
        ]
        .map(|(key, value)| (key.into(), value.into())),
    );
    environment
}

/// Classifies a tool failure and preserves a bounded excerpt for diagnosis.
pub fn command_error(message: &str) -> RpcError {
    let lower = message.to_ascii_lowercase();
    let (code, next) = if [
        "stale ref",
        "unknown ref",
        "ref not found",
        "element not found: @e",
        "could not locate element with role=",
    ]
    .iter()
    .any(|pattern| lower.contains(pattern))
    {
        (errors::BROWSER_STALE_REF, Some("krill browser snapshot"))
    } else if lower.contains("dialog")
        && !lower.contains("no dialog")
        && !lower.contains("no pending dialog")
    {
        (
            errors::BROWSER_DIALOG_OPEN,
            Some("krill browser dialog dismiss"),
        )
    } else {
        (errors::BROWSER_ERROR, None)
    };
    let mut data = json!({ "message": message.chars().take(500).collect::<String>() });
    if let (Some(next), Some(data)) = (next, data.as_object_mut()) {
        let _previous = data.insert("next".into(), json!(next));
    }
    RpcError {
        code: -32003,
        message: code.into(),
        data: Some(data),
    }
}

#[derive(Deserialize)]
struct ToolResponse {
    success: bool,
    #[serde(default, alias = "data")]
    result: Value,
    error: Option<String>,
}

impl ToolResponse {
    fn into_result(self) -> Result<Value, RpcError> {
        if !self.success {
            return Err(command_error(
                self.error
                    .as_deref()
                    .unwrap_or("agent-browser command failed"),
            ));
        }
        let mut result = self.result;
        if let Some(object) = result.as_object_mut() {
            let _lifecycle = object.remove("lifecycle");
        }
        Ok(result)
    }
}

/// Extracts command data without tool lifecycle metadata or echoed arguments.
///
/// # Errors
/// Returns a structured browser error for malformed output or a failed command.
pub fn parse_batch(stdout: &[u8], stderr: &[u8]) -> Result<Vec<Value>, RpcError> {
    if let Ok(rows) = serde_json::from_slice::<Vec<ToolResponse>>(stdout) {
        return rows.into_iter().map(ToolResponse::into_result).collect();
    }
    if let Ok(response) = serde_json::from_slice::<ToolResponse>(stdout) {
        return response.into_result().map(|result| vec![result]);
    }
    let stderr = String::from_utf8_lossy(stderr);
    Err(command_error(if stderr.trim().is_empty() {
        "agent-browser returned invalid JSON"
    } else {
        stderr.trim()
    }))
}

#[cfg(test)]
mod tests;
