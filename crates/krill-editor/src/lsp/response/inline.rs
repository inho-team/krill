use krill_protocol::text::{utf16_len, utf16_to_byte};
use lsp_types::{
    HoverContents, InlayHintKind, InlayHintLabel, MarkedString, ParameterLabel,
    PrepareRenameResponse,
};

use crate::error::EditorError;
use crate::text::{Position, Range};

use super::{TextEdit, decode, documentation, fenced, markup, position, range, result_of};

/// Documentation shown for a hovered position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hover {
    /// Formatted hover text.
    pub markdown: String,
    /// Optional range to which the documentation applies.
    pub range: Option<Range>,
}
/// A parameter label range within a signature string.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParamRange {
    /// Inclusive UTF-16 offset.
    pub start: u32,
    /// Exclusive UTF-16 offset.
    pub end: u32,
}
/// One callable signature and its parameter ranges.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signature {
    /// Displayed signature.
    pub label: String,
    /// Optional documentation.
    pub documentation: Option<String>,
    /// Parameter ranges in the displayed signature.
    pub parameters: Vec<ParamRange>,
}
/// Signature choices and the current selection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignatureHelp {
    /// Available signatures.
    pub signatures: Vec<Signature>,
    /// Index of the active signature.
    pub active_signature: u32,
    /// Index of the active parameter.
    pub active_parameter: Option<u32>,
}
/// An inline annotation returned by a server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InlayHint {
    /// Document insertion point.
    pub position: Position,
    /// Combined text of the annotation.
    pub label: String,
    /// Standard hint kind.
    pub kind: Option<String>,
    /// Whether to pad on the left.
    pub padding_left: bool,
    /// Whether to pad on the right.
    pub padding_right: bool,
}
/// The server's result for checking whether rename is possible.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrepareRename {
    /// Optional explicit range to rename.
    pub range: Option<Range>,
    /// Optional existing name.
    pub placeholder: Option<String>,
}

/// Decodes hover content into Markdown.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_hover(response: &str) -> Result<Option<Hover>, EditorError> {
    let result: Option<lsp_types::Hover> = decode(&result_of(response)?)?;
    Ok(result.map(|hover| {
        let markdown = match hover.contents {
            HoverContents::Scalar(string) => marked(string),
            HoverContents::Array(strings) => strings
                .into_iter()
                .map(marked)
                .collect::<Vec<_>>()
                .join("\n\n"),
            HoverContents::Markup(content) => markup(content),
        };
        Hover {
            markdown,
            range: hover.range.map(range),
        }
    }))
}

fn marked(value: MarkedString) -> String {
    match value {
        MarkedString::String(text) => text,
        MarkedString::LanguageString(source) => fenced(&source.language, &source.value),
    }
}

/// Decodes signature help with UTF-16 ranges for parameter labels.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_signature_help(response: &str) -> Result<Option<SignatureHelp>, EditorError> {
    let result: Option<lsp_types::SignatureHelp> = decode(&result_of(response)?)?;
    Ok(result.map(|help| {
        let active_signature = help.active_signature.unwrap_or_default();
        let active_parameter = help
            .signatures
            .get(active_signature as usize)
            .and_then(|signature| signature.active_parameter)
            .or(help.active_parameter);
        SignatureHelp {
            active_signature,
            active_parameter,
            signatures: help.signatures.into_iter().map(signature).collect(),
        }
    }))
}

fn signature(signature: lsp_types::SignatureInformation) -> Signature {
    let label = &signature.label;
    let mut next = label.find('(').map_or(0, |open| open + 1);
    let parameters = signature
        .parameters
        .into_iter()
        .flatten()
        .map(|parameter| match parameter.label {
            ParameterLabel::LabelOffsets([start, end]) => {
                next = next.max(utf16_to_byte(label, end));
                ParamRange { start, end }
            }
            ParameterLabel::Simple(parameter) => {
                let Some(offset) = label.get(next..).and_then(|rest| rest.find(&parameter)) else {
                    return ParamRange { start: 0, end: 0 };
                };
                let start_byte = next + offset;
                next = start_byte + parameter.len();
                let start = utf16_len(label.get(..start_byte).unwrap_or_default());
                ParamRange {
                    start,
                    end: start.saturating_add(utf16_len(&parameter)),
                }
            }
        })
        .collect();
    Signature {
        label: signature.label,
        documentation: signature.documentation.map(documentation),
        parameters,
    }
}

/// Decodes inlay hints and joins multipart labels.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_inlay_hints(response: &str) -> Result<Vec<InlayHint>, EditorError> {
    let result: Option<Vec<lsp_types::InlayHint>> = decode(&result_of(response)?)?;
    Ok(result
        .into_iter()
        .flatten()
        .map(|hint| {
            let label = match hint.label {
                InlayHintLabel::String(label) => label,
                InlayHintLabel::LabelParts(parts) => {
                    parts.into_iter().map(|part| part.value).collect()
                }
            };
            let kind = match hint.kind {
                Some(InlayHintKind::TYPE) => Some("type".into()),
                Some(InlayHintKind::PARAMETER) => Some("parameter".into()),
                _ => None,
            };
            InlayHint {
                position: position(hint.position),
                label,
                kind,
                padding_left: hint.padding_left.unwrap_or_default(),
                padding_right: hint.padding_right.unwrap_or_default(),
            }
        })
        .collect())
}

/// Decodes the supported prepare-rename response shapes.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_prepare_rename(response: &str) -> Result<Option<PrepareRename>, EditorError> {
    let value: Option<PrepareRenameResponse> = decode(&result_of(response)?)?;
    Ok(value.map(|value| match value {
        PrepareRenameResponse::Range(value) => PrepareRename {
            range: Some(range(value)),
            placeholder: None,
        },
        PrepareRenameResponse::RangeWithPlaceholder {
            range: value,
            placeholder,
        } => PrepareRename {
            range: Some(range(value)),
            placeholder: Some(placeholder),
        },
        PrepareRenameResponse::DefaultBehavior { .. } => PrepareRename {
            range: None,
            placeholder: None,
        },
    }))
}

/// Decodes formatting edits, treating a null result as an empty list.
///
/// # Errors
///
/// Returns a JSON error if the response payload has the wrong shape.
pub fn parse_text_edits(response: &str) -> Result<Vec<TextEdit>, EditorError> {
    let value: Option<Vec<lsp_types::TextEdit>> = decode(&result_of(response)?)?;
    Ok(value.into_iter().flatten().map(Into::into).collect())
}
