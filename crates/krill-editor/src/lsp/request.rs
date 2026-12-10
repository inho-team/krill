//! JSON parameters for document and workspace language server requests.

use krill_protocol::uri::file_uri;
use lsp_types::CompletionTriggerKind;
use serde_json::{Map, Value, json};

use crate::error::EditorError;
use crate::text::{Position, Range};

fn document(path: &str, fields: impl IntoIterator<Item = (&'static str, Value)>) -> String {
    let mut params: Map<String, Value> = fields
        .into_iter()
        .map(|(key, value)| (key.into(), value))
        .collect();
    let _previous = params.insert("textDocument".into(), json!({"uri": file_uri(path)}));
    Value::Object(params).to_string()
}

/// Builds parameters for a request at a document position.
pub fn position_params(path: &str, position: Position) -> String {
    document(path, [("position", json!(position))])
}

/// Builds completion parameters for a trigger character or explicit invocation.
pub fn completion_params(path: &str, position: Position, trigger: Option<&str>) -> String {
    let context = trigger.map_or_else(
        || json!({"triggerKind": CompletionTriggerKind::INVOKED}),
        |trigger| json!({"triggerKind": CompletionTriggerKind::TRIGGER_CHARACTER, "triggerCharacter": trigger}),
    );
    document(path, [("position", json!(position)), ("context", context)])
}

/// Builds reference lookup parameters with declaration inclusion.
pub fn references_params(path: &str, position: Position, include_declaration: bool) -> String {
    document(
        path,
        [
            ("position", json!(position)),
            (
                "context",
                json!({"includeDeclaration": include_declaration}),
            ),
        ],
    )
}

/// Builds rename parameters for the symbol at a document position.
pub fn rename_params(path: &str, position: Position, new_name: &str) -> String {
    document(
        path,
        [("position", json!(position)), ("newName", json!(new_name))],
    )
}

/// Builds code action parameters with each diagnostic's current range and server data.
///
/// # Errors
///
/// Returns a JSON error if a diagnostic payload is not a JSON object.
pub fn code_action_params<'a>(
    path: &str,
    range: Range,
    diagnostics: impl IntoIterator<Item = (Range, &'a str)>,
    only: &[String],
) -> Result<String, EditorError> {
    let diagnostics = diagnostics
        .into_iter()
        .map(|(range, raw)| {
            let Value::Object(mut diagnostic) = read_json(raw)? else {
                return Err(EditorError::Json("expected a diagnostic object".into()));
            };
            let _previous = diagnostic.insert("range".into(), json!(range));
            Ok(Value::Object(diagnostic))
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut context = Map::new();
    let _previous = context.insert("diagnostics".into(), Value::Array(diagnostics));
    if !only.is_empty() {
        let _previous = context.insert("only".into(), json!(only));
    }
    Ok(document(
        path,
        [("range", json!(range)), ("context", Value::Object(context))],
    ))
}

/// Builds parameters for executing a command with its original arguments.
///
/// # Errors
///
/// Returns a JSON error when the arguments cannot be decoded.
pub fn execute_command_params(command: &str, arguments_json: &str) -> Result<String, EditorError> {
    Ok(json!({"command": command, "arguments": read_json(arguments_json)?}).to_string())
}

/// Builds parameters for a request that takes only a document identifier.
pub fn document_params(path: &str) -> String {
    document(path, [])
}

/// Builds parameters for a delta semantic token request.
pub fn semantic_tokens_delta_params(path: &str, previous_result_id: &str) -> String {
    document(path, [("previousResultId", json!(previous_result_id))])
}

/// Builds parameters for a request scoped to a document range.
pub fn range_params(path: &str, range: Range) -> String {
    document(path, [("range", json!(range))])
}

/// Builds parameters for a workspace symbol search.
pub fn workspace_symbol_params(query: &str) -> String {
    json!({"query": query}).to_string()
}

/// Builds whole-document formatting parameters with the editor's indentation settings.
pub fn formatting_params(path: &str, tab_size: u32, insert_spaces: bool) -> String {
    document(path, [("options", options(tab_size, insert_spaces))])
}

/// Builds range formatting parameters with the editor's indentation settings.
pub fn range_formatting_params(
    path: &str,
    range: Range,
    tab_size: u32,
    insert_spaces: bool,
) -> String {
    document(
        path,
        [
            ("range", json!(range)),
            ("options", options(tab_size, insert_spaces)),
        ],
    )
}

/// Wraps an original hierarchy item for a subsequent hierarchy request.
///
/// # Errors
///
/// Returns a JSON error when the item cannot be decoded.
pub fn hierarchy_item_params(item_json: &str) -> Result<String, EditorError> {
    Ok(json!({"item": read_json(item_json)?}).to_string())
}

/// Builds diagnostic pull parameters with a previous result ID when available.
pub fn document_diagnostic_params(path: &str, previous_result_id: Option<&str>) -> String {
    document(
        path,
        previous_result_id.map(|id| ("previousResultId", json!(id))),
    )
}

fn options(tab_size: u32, insert_spaces: bool) -> Value {
    json!({"tabSize": tab_size, "insertSpaces": insert_spaces})
}

fn read_json(text: &str) -> Result<Value, EditorError> {
    serde_json::from_str(text).map_err(|error| EditorError::Json(error.to_string()))
}
