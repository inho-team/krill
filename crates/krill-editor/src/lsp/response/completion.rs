use lsp_types::{CompletionTextEdit, InsertTextFormat};
use serde_json::Value;

use crate::error::EditorError;

use super::{TextEdit, decode, documentation, enum_name, items, range, result_of};

const LIMIT: usize = 1_000;
const KINDS: &[&str] = &[
    "text",
    "method",
    "function",
    "constructor",
    "field",
    "variable",
    "class",
    "interface",
    "module",
    "property",
    "unit",
    "value",
    "enum",
    "keyword",
    "snippet",
    "color",
    "file",
    "reference",
    "folder",
    "enumMember",
    "constant",
    "struct",
    "event",
    "operator",
    "typeParameter",
];

/// One language server completion candidate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletionItem {
    /// Display label.
    pub label: String,
    /// Optional short description.
    pub detail: Option<String>,
    /// Standard completion kind name.
    pub kind: Option<String>,
    /// Optional documentation in Markdown.
    pub documentation: Option<String>,
    /// Text to insert on acceptance.
    pub insert_text: String,
    /// Whether the insertion uses snippet syntax.
    pub is_snippet: bool,
    /// Optional primary replacement.
    pub edit: Option<TextEdit>,
    /// Other replacements made on acceptance.
    pub additional_edits: Vec<TextEdit>,
    /// Sort key supplied by the server.
    pub sort_text: String,
    /// Filter text supplied by the server.
    pub filter_text: String,
    /// Whether the server suggests selecting the item.
    pub preselect: bool,
    /// Original item for a resolve request.
    pub raw_json: String,
}
/// A sorted batch of completion candidates.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletionList {
    /// Whether further typing requires another request.
    pub incomplete: bool,
    /// Candidates in sort-key order.
    pub items: Vec<CompletionItem>,
}

/// Decodes a completion array or list into sorted editor candidates.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_completion(response: &str) -> Result<CompletionList, EditorError> {
    let result = result_of(response)?;
    let (incomplete, entries) = if result.is_object() {
        let incomplete = result
            .get("isIncomplete")
            .and_then(Value::as_bool)
            .unwrap_or_default();
        let entries = result
            .get("items")
            .ok_or_else(|| EditorError::Json("missing completion items".into()))?;
        (incomplete, items(entries)?)
    } else {
        (false, items(&result)?)
    };
    let mut items = entries
        .iter()
        .map(decode_item)
        .collect::<Result<Vec<_>, _>>()?;
    items.sort_by(|left, right| {
        (&left.sort_text, &left.label).cmp(&(&right.sort_text, &right.label))
    });
    let incomplete = incomplete || items.len() > LIMIT;
    items.truncate(LIMIT);
    Ok(CompletionList { incomplete, items })
}

/// Decodes the resolved form of a completion candidate.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_completion_item(response: &str) -> Result<CompletionItem, EditorError> {
    decode_item(&result_of(response)?)
}

fn decode_item(raw: &Value) -> Result<CompletionItem, EditorError> {
    let item: lsp_types::CompletionItem = decode(raw)?;
    let edit = item.text_edit.map(|edit| match edit {
        CompletionTextEdit::Edit(edit) => edit.into(),
        CompletionTextEdit::InsertAndReplace(edit) => TextEdit {
            range: range(edit.insert),
            new_text: edit.new_text,
        },
    });
    let insert_text = edit
        .as_ref()
        .map(|edit| edit.new_text.clone())
        .or(item.insert_text)
        .unwrap_or_else(|| item.label.clone());
    Ok(CompletionItem {
        sort_text: item.sort_text.unwrap_or_else(|| item.label.clone()),
        filter_text: item.filter_text.unwrap_or_else(|| item.label.clone()),
        label: item.label,
        detail: item.detail,
        kind: item.kind.and_then(|kind| enum_name(kind, KINDS)),
        documentation: item.documentation.map(documentation),
        insert_text,
        is_snippet: item.insert_text_format == Some(InsertTextFormat::SNIPPET),
        edit,
        additional_edits: item
            .additional_text_edits
            .into_iter()
            .flatten()
            .map(Into::into)
            .collect(),
        preselect: item.preselect.unwrap_or_default(),
        raw_json: raw.to_string(),
    })
}
