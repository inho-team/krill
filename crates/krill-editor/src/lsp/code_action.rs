//! Conversion of LSP code actions and embedded commands.

use serde::Deserialize;
use serde_json::Value;

use crate::error::EditorError;

use super::response::{Command, decode, items, result_of};
use super::workspace_edit::edit_json;

/// An editor action with its optional changes, command, and resolve payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeAction {
    /// Label shown in the action menu.
    pub title: String,
    /// Optional server action category.
    pub kind: Option<String>,
    /// Whether the server marks this as a preferred action.
    pub preferred: bool,
    /// Optional reason why the action is disabled.
    pub disabled_reason: Option<String>,
    /// Original workspace edit, when included.
    pub edit_json: Option<String>,
    /// Command to invoke after applying the edit.
    pub command: Option<Command>,
    /// Whether the action lacks both an edit and a command.
    pub needs_resolve: bool,
    /// Original action or command JSON.
    pub raw_json: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireAction {
    title: String,
    kind: Option<String>,
    is_preferred: Option<bool>,
    disabled: Option<lsp_types::CodeActionDisabled>,
    edit: Option<Value>,
    command: Option<lsp_types::Command>,
}

/// Decodes a list containing actions or executable commands.
///
/// # Errors
///
/// Returns a JSON error when a response item has the wrong shape.
pub fn parse_code_actions(response: &str) -> Result<Vec<CodeAction>, EditorError> {
    let value = result_of(response)?;
    items(&value)?.iter().map(action).collect()
}

/// Decodes a resolved code action.
///
/// # Errors
///
/// Returns a JSON error when the response has the wrong shape.
pub fn parse_code_action(response: &str) -> Result<CodeAction, EditorError> {
    action(&result_of(response)?)
}

fn action(raw: &Value) -> Result<CodeAction, EditorError> {
    if raw.get("command").is_some_and(Value::is_string) {
        let command: lsp_types::Command = decode(raw)?;
        return Ok(CodeAction {
            title: command.title.clone(),
            kind: None,
            preferred: false,
            disabled_reason: None,
            edit_json: None,
            command: Some(command.into()),
            needs_resolve: false,
            raw_json: raw.to_string(),
        });
    }
    let value: WireAction = decode(raw)?;
    Ok(CodeAction {
        title: value.title,
        kind: value.kind,
        preferred: value.is_preferred.unwrap_or_default(),
        disabled_reason: value.disabled.map(|disabled| disabled.reason),
        edit_json: value.edit.as_ref().map(edit_json).transpose()?,
        needs_resolve: value.edit.is_none() && value.command.is_none(),
        command: value.command.map(Into::into),
        raw_json: raw.to_string(),
    })
}
