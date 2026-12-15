//! Diagnostics of one document as the drawn lines need them.
//!
//! The daemon caps a publication at 1,000 diagnostics and `krill-editor` keeps
//! them sorted by start, so each drawn line scans the list once and stops at the
//! first diagnostic that starts below it. Only the lines on screen are drawn.

use std::ops::Range;

use krill_editor::lsp::diagnostics::{Diagnostic, Severity};
use krill_protocol::text::utf16_to_byte;

/// Rows the diagnostics list shows; the rest are counted.
pub(crate) const LIST_ROWS: usize = 200;

/// Whether `severity` is drawn under the text: hints only show in the list.
fn underlined(severity: Severity) -> bool {
    severity != Severity::Hint
}

/// The byte ranges of `source` (line `line`) to underline, with their severity.
///
/// A diagnostic spanning lines covers the rest of its first line, whole middle
/// lines, and its last line up to its end. An empty range covers the character
/// after it, or the one before at the end of a line.
pub(crate) fn underlines(
    items: &[Diagnostic],
    line: u32,
    source: &str,
) -> Vec<(Range<usize>, Severity)> {
    items
        .iter()
        .take_while(|item| item.range.start.line <= line)
        .filter(|item| item.range.end.line >= line && underlined(item.severity))
        .filter_map(|item| Some((span(item, line, source)?, item.severity)))
        .collect()
}

/// The bytes of `source` that `item` covers on `line`, if any.
fn span(item: &Diagnostic, line: u32, source: &str) -> Option<Range<usize>> {
    let start = if item.range.start.line == line {
        utf16_to_byte(source, item.range.start.character)
    } else {
        0
    };
    let end = if item.range.end.line == line {
        utf16_to_byte(source, item.range.end.character)
    } else {
        source.len()
    };
    if start < end {
        return Some(start..end);
    }
    // An empty range marks a place: underline the character there.
    let next = source
        .get(start..)
        .and_then(|rest| rest.chars().next())
        .map(|ch| start..start + ch.len_utf8());
    let previous = source
        .get(..start)
        .and_then(|before| before.chars().next_back())
        .map(|ch| start - ch.len_utf8()..start);
    next.or(previous)
}

/// The most severe underlined diagnostic touching `line`, for the gutter mark.
pub(crate) fn worst(items: &[Diagnostic], line: u32) -> Option<Severity> {
    items
        .iter()
        .take_while(|item| item.range.start.line <= line)
        .filter(|item| item.range.end.line >= line && underlined(item.severity))
        .map(|item| item.severity)
        .min()
}

/// The diagnostics covering UTF-16 column `character` of `line`, ends included.
pub(crate) fn at(items: &[Diagnostic], line: u32, character: u32) -> Vec<&Diagnostic> {
    let here = krill_protocol::text::Position { line, character };
    items
        .iter()
        .take_while(|item| item.range.start.line <= line)
        .filter(|item| item.range.start <= here && here <= item.range.end)
        .collect()
}

/// Errors and warnings in `items`, for the header.
pub(crate) fn counts(items: &[Diagnostic]) -> (usize, usize) {
    items
        .iter()
        .fold((0, 0), |(errors, warnings), item| match item.severity {
            Severity::Error => (errors + 1, warnings),
            Severity::Warning => (errors, warnings + 1),
            Severity::Information | Severity::Hint => (errors, warnings),
        })
}

#[cfg(test)]
mod tests {
    use krill_editor::lsp::diagnostics::Diagnostics;
    use serde_json::json;

    use super::*;

    /// Parses a publication the way the event feed does.
    fn published(diagnostics: &serde_json::Value) -> Vec<Diagnostic> {
        let mut store = Diagnostics::new();
        let params = json!({"uri": "file:///r/a.rs", "diagnostics": diagnostics});
        let path = store.apply_publish(&params.to_string()).unwrap().unwrap();
        store.for_path(&path)
    }

    fn range(a: (u32, u32), b: (u32, u32)) -> serde_json::Value {
        json!({"start": {"line": a.0, "character": a.1}, "end": {"line": b.0, "character": b.1}})
    }

    #[test]
    fn 진단은_보이는_줄의_바이트_범위로_바뀐다() {
        let items = published(&json!([
            // Two syllables after an emoji: UTF-16 2..4 is bytes 4..10.
            {"range": range((0, 2), (0, 4)), "severity": 1, "message": "e"},
            {"range": range((1, 1), (3, 2)), "severity": 2, "message": "w"},
            {"range": range((2, 0), (2, 1)), "severity": 4, "message": "hint"},
        ]));
        assert_eq!(
            underlines(&items, 0, "😀한글 x"),
            [(4..10, Severity::Error)]
        );
        assert_eq!(underlines(&items, 1, "abc"), [(1..3, Severity::Warning)]);
        // Hints are not underlined; a middle line is covered whole.
        assert_eq!(underlines(&items, 2, "xy"), [(0..2, Severity::Warning)]);
        assert_eq!(underlines(&items, 3, "가나다"), [(0..6, Severity::Warning)]);
        assert_eq!(underlines(&items, 4, "zzz"), []);
        assert_eq!(worst(&items, 0), Some(Severity::Error));
        assert_eq!(worst(&items, 2), Some(Severity::Warning));
        assert_eq!(worst(&items, 9), None);
        assert_eq!(counts(&items), (1, 1));
    }

    #[test]
    fn 빈_범위는_그_자리_글자를_긋는다() {
        let items = published(&json!([
            {"range": range((0, 1), (0, 1)), "message": "here"},
            {"range": range((1, 2), (1, 2)), "message": "end"},
        ]));
        assert_eq!(underlines(&items, 0, "a한b"), [(1..4, Severity::Error)]);
        // At the end of the line the character before is underlined.
        assert_eq!(underlines(&items, 1, "ab"), [(1..2, Severity::Error)]);
        assert_eq!(underlines(&items, 1, ""), []);
    }

    #[test]
    fn 위치의_진단을_끝까지_포함해_찾는다() {
        let items = published(&json!([
            {"range": range((0, 2), (0, 5)), "message": "a"},
            {"range": range((0, 4), (1, 0)), "message": "b"},
        ]));
        let messages = |line, character| {
            at(&items, line, character)
                .into_iter()
                .map(|item| item.message.as_str())
                .collect::<Vec<_>>()
        };
        assert_eq!(messages(0, 1), Vec::<&str>::new());
        assert_eq!(messages(0, 2), ["a"]);
        assert_eq!(messages(0, 5), ["a", "b"]);
        assert_eq!(messages(1, 0), ["b"]);
    }
}
