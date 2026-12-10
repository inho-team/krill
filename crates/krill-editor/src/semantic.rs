//! Decoding of language server semantic tokens into editor spans.

use serde::Deserialize;
use serde_json::Value;

use crate::highlight::kind::Kind;
use crate::highlight::{LineSpans, Span};
use crate::lang::grammar_for;

/// Maximum number of tokens decoded from one response.
pub const MAX_SEMANTIC_TOKENS: usize = 200_000;

/// The language and ordered token names used by a language server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemanticLegend {
    /// Editor language ID.
    pub lang: String,
    /// Server token names in index order.
    pub token_types: Vec<String>,
    /// Server modifier names in bit order.
    pub token_modifiers: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireLegend {
    token_types: Vec<String>,
    token_modifiers: Vec<String>,
}

/// Reads a legend from capabilities or an initialization result.
pub fn semantic_legend(capabilities: &Value, lang: &str) -> Option<SemanticLegend> {
    let _grammar = grammar_for(lang, None)?;
    let capabilities = capabilities.get("capabilities").unwrap_or(capabilities);
    let legend = capabilities.get("semanticTokensProvider")?.get("legend")?;
    let legend = WireLegend::deserialize(legend).ok()?;
    Some(SemanticLegend {
        lang: lang.into(),
        token_types: legend.token_types,
        token_modifiers: legend.token_modifiers,
    })
}

/// Decodes UTF-16 delta tokens into sorted and nonoverlapping line spans.
pub fn decode_semantic(legend: &SemanticLegend, data: &[u32]) -> Vec<LineSpans> {
    let mut lines = Vec::new();
    let mut line = 0_u32;
    let mut start = 0_u32;
    let readonly_mask = legend
        .token_modifiers
        .iter()
        .position(|name| name == "readonly")
        .and_then(|index| 1_u32.checked_shl(u32::try_from(index).ok()?))
        .unwrap_or_default();

    for token in data.chunks_exact(5).take(MAX_SEMANTIC_TOKENS) {
        let &[delta_line, delta_start, length, ty, flags] = token else {
            break;
        };
        let Some(next_line) = line.checked_add(delta_line) else {
            break;
        };
        let previous_start = if delta_line == 0 { start } else { 0 };
        let Some(next_start) = previous_start.checked_add(delta_start) else {
            break;
        };
        (line, start) = (next_line, next_start);
        let Some(end) = start.checked_add(length).filter(|&end| end > start) else {
            continue;
        };
        let Some(token_type) = legend.token_types.get(ty as usize) else {
            continue;
        };
        let modifiers: &[&str] = if flags & readonly_mask == 0 {
            &[]
        } else {
            &["readonly"]
        };
        if let Some(kind) = semantic_kind(&legend.lang, token_type, modifiers) {
            push_span(&mut lines, line, Span { start, end, kind });
        }
    }
    lines
}

fn push_span(lines: &mut Vec<LineSpans>, line: u32, span: Span) {
    if let Some(current) = lines.last_mut().filter(|current| current.line == line) {
        if current
            .spans
            .last()
            .is_none_or(|previous| previous.end <= span.start)
        {
            current.spans.push(span);
        }
    } else {
        lines.push(LineSpans {
            line,
            spans: vec![span],
        });
    }
}

/// Maps a standard or supported server-specific token to an editor category.
pub fn semantic_kind(lang: &str, token_type: &str, modifiers: &[&str]) -> Option<Kind> {
    Some(match token_type {
        "namespace" | "type" | "class" | "enum" | "interface" | "struct" | "typeParameter" => {
            Kind::Type
        }
        "parameter" | "variable" if modifiers.contains(&"readonly") => Kind::Constant,
        "parameter" | "variable" => Kind::Variable,
        "property" | "event" => Kind::Property,
        "enumMember" => Kind::Constant,
        "function" | "method" | "macro" => Kind::Function,
        "keyword" | "modifier" => Kind::Keyword,
        "comment" => Kind::Comment,
        "string" | "regexp" => Kind::String,
        "number" => Kind::Number,
        "operator" => Kind::Operator,
        "decorator" => Kind::Attribute,
        _ => return server_kind(lang, token_type),
    })
}

fn server_kind(lang: &str, token_type: &str) -> Option<Kind> {
    Some(match (lang, token_type) {
        ("rust", "selfKeyword" | "selfTypeKeyword") => Kind::Keyword,
        ("rust", "builtinType") => Kind::Type,
        ("rust" | "dart", "boolean") => Kind::Constant,
        ("rust", "lifetime" | "attribute") | ("dart", "annotation") => Kind::Attribute,
        ("rust", "formatSpecifier") => Kind::Punctuation,
        ("rust", "escapeSequence") => Kind::String,
        _ => return None,
    })
}

#[cfg(test)]
mod tests;
