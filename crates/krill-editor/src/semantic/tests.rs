use serde_json::json;

use crate::highlight::LineSpans;
use crate::highlight::kind::Kind;

use super::{SemanticLegend, decode_semantic, semantic_kind, semantic_legend};

fn legend(lang: &str, types: &[&str], modifiers: &[&str]) -> SemanticLegend {
    SemanticLegend {
        lang: lang.into(),
        token_types: types.iter().map(|value| (*value).into()).collect(),
        token_modifiers: modifiers.iter().map(|value| (*value).into()).collect(),
    }
}

fn flattened(lines: &[LineSpans]) -> Vec<(u32, u32, u32, Kind)> {
    lines
        .iter()
        .flat_map(|line| {
            line.spans
                .iter()
                .map(|span| (line.line, span.start, span.end, span.kind))
        })
        .collect()
}

#[test]
fn decodes_relative_tokens_into_line_spans() {
    let legend = legend("rust", &["variable", "function", "keyword"], &[]);
    let actual = decode_semantic(&legend, &[0, 4, 4, 0, 0, 1, 2, 3, 1, 0, 0, 5, 2, 2, 0, 9]);
    assert_eq!(
        flattened(&actual),
        [
            (0, 4, 8, Kind::Variable),
            (1, 2, 5, Kind::Function),
            (1, 7, 9, Kind::Keyword)
        ]
    );
}

#[test]
fn readonly_variable_is_constant() {
    let legend = legend("rust", &["variable"], &["declaration", "readonly"]);
    assert_eq!(
        flattened(&decode_semantic(&legend, &[0, 2, 1, 0, 2])),
        [(0, 2, 3, Kind::Constant)]
    );
}

#[test]
fn language_specific_types() {
    assert_eq!(
        semantic_kind("rust", "selfKeyword", &[]),
        Some(Kind::Keyword)
    );
    assert_eq!(semantic_kind("go", "selfKeyword", &[]), None);
    assert_eq!(
        semantic_kind("dart", "annotation", &[]),
        Some(Kind::Attribute)
    );
}

#[test]
fn legend_read_from_status_capabilities() {
    let capabilities = json!({"semanticTokensProvider":{"legend":{"tokenTypes":["a"],"tokenModifiers":["b"]},"full":true}});
    assert_eq!(
        semantic_legend(&capabilities, "rust"),
        Some(legend("rust", &["a"], &["b"]))
    );
    assert_eq!(
        semantic_legend(&json!({"capabilities": capabilities}), "go"),
        Some(legend("go", &["a"], &["b"]))
    );
    assert!(semantic_legend(&capabilities, "cobol").is_none());
    assert!(semantic_legend(&json!({}), "rust").is_none());
    assert!(semantic_legend(&json!(null), "rust").is_none());
}

#[test]
fn unknown_types_and_trailing_partial_group_dropped() {
    let legend = legend("go", &["unknown", "type"], &[]);
    let data = [0, 3, 1, 0, 0, 0, 2, 2, 1, 0, 0, 1, 1, 1, 0, 1, 2];
    assert_eq!(
        flattened(&decode_semantic(&legend, &data)),
        [(0, 5, 7, Kind::Type)]
    );
}

#[test]
fn decode_stops_at_cap() {
    let legend = legend("go", &["variable"], &[]);
    let data = [0, 1, 1, 0, 0].repeat(200_001);
    assert_eq!(
        decode_semantic(&legend, &data)
            .iter()
            .map(|line| line.spans.len())
            .sum::<usize>(),
        200_000
    );
}
