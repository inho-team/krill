use lsp_types::{GotoDefinitionResponse, OneOf};
use serde_json::Value;

use crate::error::EditorError;
use crate::text::{Position, Range};

use super::{Command, decode, enum_name, items, local_path, range, result_of};

const MAX_SYMBOLS: usize = 10_000;
const SYMBOL_KINDS: &[&str] = &[
    "file",
    "module",
    "namespace",
    "package",
    "class",
    "method",
    "property",
    "field",
    "constructor",
    "enum",
    "interface",
    "function",
    "variable",
    "constant",
    "string",
    "number",
    "boolean",
    "array",
    "object",
    "key",
    "null",
    "enumMember",
    "struct",
    "event",
    "operator",
    "typeParameter",
];

/// A target range in a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Location {
    /// Decoded absolute file path.
    pub path: String,
    /// Target range.
    pub range: Range,
}
/// A flattened symbol in a document or workspace.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Symbol {
    /// Symbol display name.
    pub name: String,
    /// Optional symbol detail.
    pub detail: Option<String>,
    /// Standard symbol kind name.
    pub kind: String,
    /// File path for workspace symbols.
    pub path: Option<String>,
    /// Full symbol range.
    pub range: Range,
    /// Range selected when navigating.
    pub selection_range: Range,
    /// Depth in the document symbol tree.
    pub depth: u32,
}
/// An item returned by a call or type hierarchy request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HierarchyItem {
    /// Displayed name.
    pub name: String,
    /// Standard symbol kind name.
    pub kind: String,
    /// Optional item detail.
    pub detail: Option<String>,
    /// Decoded absolute file path.
    pub path: String,
    /// Full item range.
    pub range: Range,
    /// Range selected when navigating.
    pub selection_range: Range,
    /// Original item for a follow-up request.
    pub raw_json: String,
}
/// A hierarchy endpoint with its call ranges.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallSite {
    /// Caller or callee item.
    pub item: HierarchyItem,
    /// Call ranges as reported by the server.
    pub ranges: Vec<Range>,
}
/// A code lens with an optional resolved command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeLens {
    /// Range to which the lens applies.
    pub range: Range,
    /// Command when provided by the server.
    pub command: Option<Command>,
    /// Original item for a resolve request.
    pub raw_json: String,
}

/// Decodes document locations and links, skipping destinations outside files.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_locations(response: &str) -> Result<Vec<Location>, EditorError> {
    let got: Option<GotoDefinitionResponse> = decode(&result_of(response)?)?;
    Ok(match got {
        None => Vec::new(),
        Some(GotoDefinitionResponse::Scalar(value)) => location(&value).into_iter().collect(),
        Some(GotoDefinitionResponse::Array(values)) => values.iter().filter_map(location).collect(),
        Some(GotoDefinitionResponse::Link(links)) => links
            .into_iter()
            .filter_map(|link| {
                Some(Location {
                    path: local_path(link.target_uri.as_str())?,
                    range: range(link.target_selection_range),
                })
            })
            .collect(),
    })
}

fn location(value: &lsp_types::Location) -> Option<Location> {
    Some(Location {
        path: local_path(value.uri.as_str())?,
        range: range(value.range),
    })
}

/// Decodes document or workspace symbols and flattens nested document symbols.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_symbols(response: &str) -> Result<Vec<Symbol>, EditorError> {
    let result = result_of(response)?;
    let mut symbols = Vec::new();
    for value in items(&result)? {
        if symbols.len() == MAX_SYMBOLS {
            break;
        }
        if value.get("location").is_some() {
            if let Some(symbol) = workspace_symbol(decode(value)?) {
                symbols.push(symbol);
            }
        } else {
            flatten_symbol(decode(value)?, 0, &mut symbols);
        }
    }
    Ok(symbols)
}

fn symbol_kind(kind: lsp_types::SymbolKind) -> String {
    enum_name(kind, SYMBOL_KINDS).unwrap_or_else(|| "unknown".into())
}

fn flatten_symbol(value: lsp_types::DocumentSymbol, depth: u32, symbols: &mut Vec<Symbol>) {
    symbols.push(Symbol {
        name: value.name,
        detail: value.detail,
        kind: symbol_kind(value.kind),
        path: None,
        range: range(value.range),
        selection_range: range(value.selection_range),
        depth,
    });
    for child in value.children.into_iter().flatten() {
        if symbols.len() == MAX_SYMBOLS {
            break;
        }
        flatten_symbol(child, depth + 1, symbols);
    }
}

fn workspace_symbol(value: lsp_types::WorkspaceSymbol) -> Option<Symbol> {
    let zero = Position {
        line: 0,
        character: 0,
    };
    let (path, bounds) = match value.location {
        OneOf::Left(location) => (local_path(location.uri.as_str())?, range(location.range)),
        OneOf::Right(location) => (
            local_path(location.uri.as_str())?,
            Range {
                start: zero,
                end: zero,
            },
        ),
    };
    Some(Symbol {
        name: value.name,
        detail: None,
        kind: symbol_kind(value.kind),
        path: Some(path),
        range: bounds,
        selection_range: bounds,
        depth: 0,
    })
}

/// Decodes call or type hierarchy items and preserves their original JSON.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_hierarchy_items(response: &str) -> Result<Vec<HierarchyItem>, EditorError> {
    let result = result_of(response)?;
    items(&result)?
        .iter()
        .filter_map(|value| hierarchy(value).transpose())
        .collect()
}

fn hierarchy(raw: &Value) -> Result<Option<HierarchyItem>, EditorError> {
    let value: lsp_types::CallHierarchyItem = decode(raw)?;
    Ok(local_path(value.uri.as_str()).map(|path| HierarchyItem {
        name: value.name,
        kind: symbol_kind(value.kind),
        detail: value.detail,
        path,
        range: range(value.range),
        selection_range: range(value.selection_range),
        raw_json: raw.to_string(),
    }))
}

/// Decodes incoming or outgoing call sites.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_calls(response: &str, incoming: bool) -> Result<Vec<CallSite>, EditorError> {
    let result = result_of(response)?;
    let key = if incoming { "from" } else { "to" };
    let mut calls = Vec::new();
    for item in items(&result)? {
        let raw = item
            .get(key)
            .ok_or_else(|| EditorError::Json(format!("missing call endpoint {key}")))?;
        let ranges = item
            .get("fromRanges")
            .ok_or_else(|| EditorError::Json("missing call ranges".into()))?;
        let ranges: Vec<lsp_types::Range> = decode(ranges)?;
        if let Some(item) = hierarchy(raw)? {
            calls.push(CallSite {
                item,
                ranges: ranges.into_iter().map(range).collect(),
            });
        }
    }
    Ok(calls)
}

/// Decodes the lenses for a document.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_code_lenses(response: &str) -> Result<Vec<CodeLens>, EditorError> {
    let result = result_of(response)?;
    items(&result)?.iter().map(code_lens).collect()
}

/// Decodes the resolved form of one code lens.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_code_lens(response: &str) -> Result<CodeLens, EditorError> {
    code_lens(&result_of(response)?)
}

fn code_lens(raw: &Value) -> Result<CodeLens, EditorError> {
    let lens: lsp_types::CodeLens = decode(raw)?;
    Ok(CodeLens {
        range: range(lens.range),
        command: lens.command.map(Into::into),
        raw_json: raw.to_string(),
    })
}
