use std::borrow::Cow;

use streaming_iterator::StreamingIterator;
use tree_sitter::{Node, Parser, Query, QueryCursor};

use crate::error::EditorError;
use crate::highlight::{MAX_HIGHLIGHT_BYTES, MAX_HIGHLIGHT_LINES, normalize_cr};
use crate::lang::Grammar;
use crate::text::position_of;

use super::{Target, TargetKind};

mod calls;
mod declarations;

/// Finds runnable tests and entry points in ascending source order.
///
/// Returns an empty list when the text exceeds the editor limits.
///
/// # Errors
///
/// Returns a query error if the language or its run query cannot be loaded.
pub fn detect(grammar: Grammar, text: &str) -> Result<Vec<Target>, EditorError> {
    if text.len() > MAX_HIGHLIGHT_BYTES || position_of(text, text.len()).line >= MAX_HIGHLIGHT_LINES
    {
        return Ok(Vec::new());
    }
    let language = grammar.language();
    let mut parser = Parser::new();
    parser
        .set_language(&language)
        .map_err(|error| query_error(grammar, error))?;
    let query =
        Query::new(&language, source(grammar)).map_err(|error| query_error(grammar, error))?;
    let text = if text.as_bytes().contains(&b'\r') {
        Cow::Owned(normalize_cr(text.into()))
    } else {
        Cow::Borrowed(text)
    };
    let Some(tree) = parser.parse(text.as_bytes(), None) else {
        return Ok(Vec::new());
    };
    let root = tree.root_node();
    let mut cursor = QueryCursor::new();
    let mut matches = cursor.matches(&query, root, text.as_bytes());
    let mut targets = Vec::new();
    while let Some(matched) = matches.next() {
        let mut candidate = None;
        let mut site = None;
        for capture in matched.captures() {
            match query.capture_names().get(capture.index as usize).copied() {
                Some("test.name") => candidate = Some((capture.node, TargetKind::Test)),
                Some("main") => candidate = Some((capture.node, TargetKind::Main)),
                Some("site") => site = Some(capture.node),
                _ => {}
            }
        }
        if let Some((node, kind)) = candidate
            && let Some(target) = target(grammar, kind, node, site.unwrap_or(node), root, &text)
        {
            targets.push(target);
        }
    }
    Ok(finish(grammar, targets))
}

fn target(
    grammar: Grammar,
    kind: TargetKind,
    name: Node<'_>,
    site: Node<'_>,
    root: Node<'_>,
    text: &str,
) -> Option<(usize, Target)> {
    let test_call = kind == TargetKind::Test
        && matches!(
            grammar,
            Grammar::Dart | Grammar::JavaScript | Grammar::TypeScript | Grammar::Tsx
        );
    let (name, location, scopes, package) = if test_call {
        let group = if grammar == Grammar::Dart {
            "group"
        } else {
            "describe"
        };
        (
            calls::literal(name, text)?,
            site,
            calls::scopes(site, group, text),
            None,
        )
    } else {
        let (label, scopes, package) = declarations::names(grammar, kind, name, site, root, text)?;
        (label, name, scopes, package)
    };
    let target = Target {
        line: u32::try_from(location.start_position().row).unwrap_or(u32::MAX),
        kind,
        name,
        scopes,
        package,
    };
    Some((location.start_byte(), target))
}

fn finish(grammar: Grammar, mut targets: Vec<(usize, Target)>) -> Vec<Target> {
    targets.sort_by_key(|(offset, _)| *offset);
    targets.dedup();
    let has_test = targets
        .iter()
        .any(|(_, target)| target.kind == TargetKind::Test);
    let explicit_main = targets
        .iter()
        .any(|(_, target)| target.kind == TargetKind::Main && target.name == "Main");
    let mut emitted_top = false;
    targets
        .into_iter()
        .filter_map(
            |(_, target)| match (grammar, target.kind, target.name.as_str()) {
                (Grammar::Dart, TargetKind::Main, _) if has_test => None,
                (Grammar::CSharp, TargetKind::Main, "Program") if explicit_main || emitted_top => {
                    None
                }
                (Grammar::CSharp, TargetKind::Main, "Program") => {
                    emitted_top = true;
                    Some(target)
                }
                _ => Some(target),
            },
        )
        .collect()
}

fn source(grammar: Grammar) -> &'static str {
    match grammar {
        Grammar::Rust => include_str!("../../queries/run/rust.scm"),
        Grammar::Go => include_str!("../../queries/run/go.scm"),
        Grammar::Python => include_str!("../../queries/run/python.scm"),
        Grammar::Dart => include_str!("../../queries/run/dart.scm"),
        Grammar::TypeScript | Grammar::Tsx => include_str!("../../queries/run/typescript.scm"),
        Grammar::JavaScript => include_str!("../../queries/run/javascript.scm"),
        Grammar::Java => include_str!("../../queries/run/java.scm"),
        Grammar::Kotlin => include_str!("../../queries/run/kotlin.scm"),
        Grammar::CSharp => include_str!("../../queries/run/csharp.scm"),
        Grammar::C => include_str!("../../queries/run/c.scm"),
    }
}

fn query_error(grammar: Grammar, error: impl std::fmt::Display) -> EditorError {
    EditorError::Query {
        grammar: grammar.name(),
        message: error.to_string(),
    }
}

fn node_text<'a>(node: Node<'_>, text: &'a str) -> &'a str {
    text.get(node.byte_range()).unwrap_or_default()
}

fn child<'tree>(node: Node<'tree>, kind: &str) -> Option<Node<'tree>> {
    node.named_children(&mut node.walk())
        .find(|child| child.kind() == kind)
}

fn ancestors(node: Node<'_>) -> impl Iterator<Item = Node<'_>> {
    std::iter::successors(node.parent(), Node::parent)
}
