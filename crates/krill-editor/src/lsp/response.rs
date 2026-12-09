//! Language server responses flattened for editor consumers.

mod completion;
mod inline;
mod navigation;
mod semantic;

use krill_protocol::uri::path_of;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::error::EditorError;
use crate::text::{Position, Range};

pub use completion::{CompletionItem, CompletionList, parse_completion, parse_completion_item};
pub use inline::{
    Hover, InlayHint, ParamRange, PrepareRename, Signature, SignatureHelp, parse_hover,
    parse_inlay_hints, parse_prepare_rename, parse_signature_help, parse_text_edits,
};
pub use navigation::{
    CallSite, CodeLens, HierarchyItem, Location, Symbol, parse_calls, parse_code_lens,
    parse_code_lenses, parse_hierarchy_items, parse_locations, parse_symbols,
};
pub use semantic::{SemanticTokens, parse_semantic_tokens};

/// A replacement using document-relative UTF-16 coordinates.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextEdit {
    /// Range replaced by the edit.
    pub range: Range,
    /// Text placed in the range.
    pub new_text: String,
}
/// A language server command and its arguments.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Command {
    /// Display title.
    pub title: String,
    /// Language server command identifier.
    pub command: String,
    /// Original arguments encoded as a JSON array.
    pub arguments_json: String,
}

impl From<lsp_types::TextEdit> for TextEdit {
    fn from(edit: lsp_types::TextEdit) -> Self {
        Self {
            range: range(edit.range),
            new_text: edit.new_text,
        }
    }
}

impl From<lsp_types::Command> for Command {
    fn from(command: lsp_types::Command) -> Self {
        Self {
            title: command.title,
            command: command.command,
            arguments_json: Value::Array(command.arguments.unwrap_or_default()).to_string(),
        }
    }
}

pub(crate) fn result_of(response: &str) -> Result<Value, EditorError> {
    let mut response: Value =
        serde_json::from_str(response).map_err(|error| EditorError::Json(error.to_string()))?;
    response
        .as_object_mut()
        .and_then(|object| object.remove("result"))
        .ok_or_else(|| EditorError::Json("missing result".into()))
}

pub(crate) fn decode<T: DeserializeOwned>(value: &Value) -> Result<T, EditorError> {
    T::deserialize(value).map_err(|error| EditorError::Json(error.to_string()))
}

pub(crate) fn items(value: &Value) -> Result<&[Value], EditorError> {
    if value.is_null() {
        return Ok(&[]);
    }
    value
        .as_array()
        .map(Vec::as_slice)
        .ok_or_else(|| EditorError::Json("expected an array of result items".into()))
}

pub(crate) fn local_path(uri: &str) -> Option<String> {
    path_of(uri)?.into_os_string().into_string().ok()
}

pub(crate) fn position(position: lsp_types::Position) -> Position {
    Position {
        line: position.line,
        character: position.character,
    }
}

pub(crate) fn range(value: lsp_types::Range) -> Range {
    Range {
        start: position(value.start),
        end: position(value.end),
    }
}

fn enum_name(value: impl Serialize, names: &[&str]) -> Option<String> {
    let number = serde_json::to_value(value).ok()?.as_u64()?.checked_sub(1)?;
    names
        .get(usize::try_from(number).ok()?)
        .map(|&name| name.into())
}

fn documentation(value: lsp_types::Documentation) -> String {
    match value {
        lsp_types::Documentation::String(text) => text,
        lsp_types::Documentation::MarkupContent(content) => markup(content),
    }
}

fn markup(content: lsp_types::MarkupContent) -> String {
    match content.kind {
        lsp_types::MarkupKind::Markdown => content.value,
        lsp_types::MarkupKind::PlainText => fenced("text", &content.value),
    }
}

fn fenced(language: &str, value: &str) -> String {
    format!("```{language}\n{value}\n```")
}
