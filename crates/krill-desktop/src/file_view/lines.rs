//! Pure helpers of the file viewer: line display text and highlight requests.
//!
//! Highlight spans count UTF-16 columns, as the editor protocol does, while
//! gpui colors byte ranges of the drawn string. Lines are drawn with tabs
//! expanded and very long lines cut, so both conversions happen here.

use std::ops::Range;

use krill_editor::highlight::kind::Kind;
use krill_editor::highlight::{LineSpans, MAX_SPAN_LINES, Span, Spans};
use krill_protocol::text::utf16_to_byte;

/// Longest part of a line that is drawn, in bytes; the rest is cut with an ellipsis.
pub(crate) const MAX_LINE_BYTES: usize = 2_000;
/// Columns between tab stops.
pub(crate) const TAB_WIDTH: usize = 4;
/// Lines highlighted above and below the visible ones, so short scrolls need no request.
pub(crate) const MARGIN: u32 = 40;

/// A line ready to draw: its text and the colored byte ranges of that text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Painted {
    /// Text with tabs expanded and long lines cut.
    pub(crate) text: String,
    /// Byte ranges of `text` with their syntax category, ascending and disjoint.
    pub(crate) runs: Vec<(Range<usize>, Kind)>,
}

/// Returns the byte range of `line` that the UTF-16 columns of `span` cover.
///
/// Columns past the end clamp to the line's end, and a column inside a surrogate
/// pair moves to the start of its character.
pub(crate) fn span_bytes(line: &str, span: &Span) -> Range<usize> {
    let start = utf16_to_byte(line, span.start);
    let end = utf16_to_byte(line, span.end).max(start);
    start..end
}

/// Builds the drawn text of source line `source` with the colors of `spans`.
pub(crate) fn paint_line(source: &str, spans: &[Span]) -> Painted {
    let cut = source.floor_char_boundary(MAX_LINE_BYTES);
    let kept = source.get(..cut).unwrap_or_default();
    let mut text = String::with_capacity(kept.len() + 1);
    // Source byte just after each tab and how many bytes the expansion added up to it.
    let mut shifts: Vec<(usize, usize)> = Vec::new();
    let mut column = 0;
    for (offset, ch) in kept.char_indices() {
        if ch == '\t' {
            let width = TAB_WIDTH - column % TAB_WIDTH;
            text.extend(std::iter::repeat_n(' ', width));
            column += width;
            let added = shifts.last().map_or(0, |(_, added)| *added) + width - 1;
            shifts.push((offset + 1, added));
        } else {
            text.push(ch);
            column += 1;
        }
    }
    let drawn = |byte: usize| {
        let index = shifts.partition_point(|(after, _)| *after <= byte);
        let added = index
            .checked_sub(1)
            .and_then(|last| shifts.get(last))
            .map_or(0, |(_, added)| *added);
        byte.min(cut) + added
    };
    let runs = spans
        .iter()
        .filter_map(|span| {
            let bytes = span_bytes(source, span);
            let range = drawn(bytes.start)..drawn(bytes.end);
            (!range.is_empty()).then_some((range, span.kind))
        })
        .collect();
    if cut < source.len() {
        text.push('…');
    }
    Painted { text, runs }
}

/// Returns the lines on screen when the list is scrolled `top` pixels down and is `height` tall.
pub(crate) fn visible(top: f32, height: f32, line_height: f32, line_count: u32) -> Range<usize> {
    if !(line_height > 0.0 && top.is_finite() && height.is_finite()) {
        return 0..0;
    }
    let count = f64::from(line_count);
    let top = f64::from(top.max(0.0));
    let line_height = f64::from(line_height);
    let first = (top / line_height).floor().min(count);
    let end = ((top + f64::from(height.max(0.0))) / line_height)
        .ceil()
        .min(count);
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        reason = "both values are clamped to 0..=line_count, which fits in u32"
    )]
    let (first, end) = (first as u32, end as u32);
    let index = |line: u32| usize::try_from(line).unwrap_or(usize::MAX);
    index(first)..index(end)
}

/// Which lines have highlight spans and which request is the newest.
#[derive(Debug, Default)]
pub(crate) struct Painting {
    /// Lines of the newest request, end exclusive.
    asked: Option<Range<u32>>,
    /// Sequence number of the newest request.
    seq: u64,
    /// Spans of the last answered request, by ascending line.
    lines: Vec<LineSpans>,
}

impl Painting {
    /// Returns the request to make for `visible` lines, or `None` when the newest covers them.
    ///
    /// The request adds [`MARGIN`] lines on both sides, stays inside the document, and
    /// asks for at most [`MAX_SPAN_LINES`] lines. Its end is exclusive.
    pub(crate) fn want(
        &mut self,
        visible: &Range<usize>,
        line_count: u32,
    ) -> Option<(u64, Range<u32>)> {
        let first = u32::try_from(visible.start).unwrap_or(u32::MAX);
        let end = u32::try_from(visible.end)
            .unwrap_or(u32::MAX)
            .min(line_count);
        if first >= end {
            return None;
        }
        if self
            .asked
            .as_ref()
            .is_some_and(|asked| asked.start <= first && end <= asked.end)
        {
            return None;
        }
        let start = first.saturating_sub(MARGIN);
        let stop = end
            .saturating_add(MARGIN)
            .min(line_count)
            .min(start.saturating_add(MAX_SPAN_LINES));
        self.seq += 1;
        self.asked = Some(start..stop);
        Some((self.seq, start..stop))
    }

    /// Keeps the answer `spans` if it answers the newest request; returns whether it did.
    pub(crate) fn receive(&mut self, spans: Spans) -> bool {
        if spans.seq != self.seq {
            return false;
        }
        self.lines = spans.lines;
        true
    }

    /// The spans of `line`, empty when it has none yet.
    pub(crate) fn line(&self, line: u32) -> &[Span] {
        self.lines
            .binary_search_by_key(&line, |spans| spans.line)
            .ok()
            .and_then(|index| self.lines.get(index))
            .map_or(&[], |spans| spans.spans.as_slice())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn span(start: u32, end: u32, kind: Kind) -> Span {
        Span { start, end, kind }
    }

    fn colored(painted: &Painted) -> Vec<(&str, Kind)> {
        painted
            .runs
            .iter()
            .map(|(range, kind)| (&painted.text[range.clone()], *kind))
            .collect()
    }

    #[test]
    fn utf16_columns_become_byte_ranges() {
        // A Hangul syllable is one UTF-16 unit and three bytes; the emoji is two units and four bytes.
        let line = "한글 😀 x";
        assert_eq!(span_bytes(line, &span(0, 2, Kind::String)), 0..6);
        assert_eq!(span_bytes(line, &span(3, 5, Kind::String)), 7..11);
        assert_eq!(span_bytes(line, &span(6, 7, Kind::String)), 12..13);
        // A column inside the surrogate pair moves to the emoji's start.
        assert_eq!(span_bytes(line, &span(4, 5, Kind::String)), 7..11);
        // Columns past the end clamp, and a reversed span is empty.
        assert_eq!(span_bytes(line, &span(6, 99, Kind::String)), 12..13);
        assert!(span_bytes(line, &span(5, 2, Kind::String)).is_empty());
    }

    #[test]
    fn painted_runs_follow_korean_and_emoji() {
        let source = "let 이름 = \"😀\";";
        let spans = [
            span(0, 3, Kind::Keyword),
            span(4, 6, Kind::Variable),
            span(9, 13, Kind::String),
        ];
        let painted = paint_line(source, &spans);
        assert_eq!(painted.text, source);
        assert_eq!(
            colored(&painted),
            [
                ("let", Kind::Keyword),
                ("이름", Kind::Variable),
                ("\"😀\"", Kind::String),
            ]
        );
    }

    #[test]
    fn tabs_expand_to_stops_and_runs_shift_with_them() {
        let painted = paint_line(
            "\tif\tx",
            &[span(1, 3, Kind::Keyword), span(4, 5, Kind::Variable)],
        );
        assert_eq!(painted.text, "    if  x");
        assert_eq!(
            colored(&painted),
            [("if", Kind::Keyword), ("x", Kind::Variable)]
        );
        let spanning = paint_line("a\tb", &[span(0, 3, Kind::String)]);
        assert_eq!(colored(&spanning), [("a   b", Kind::String)]);
    }

    #[test]
    fn long_lines_are_cut_at_a_character_boundary() {
        let source = "가".repeat(MAX_LINE_BYTES);
        let painted = paint_line(&source, &[span(0, 5_000, Kind::Comment)]);
        assert!(painted.text.ends_with('…'));
        let kept = painted.text.len() - '…'.len_utf8();
        assert!(kept <= MAX_LINE_BYTES);
        assert_eq!(painted.runs, [(0..kept, Kind::Comment)]);
        let beyond = paint_line(&source, &[span(1_000, 1_001, Kind::Comment)]);
        assert_eq!(beyond.runs.len(), 0);
    }

    #[test]
    fn scroll_positions_map_to_visible_lines() {
        assert_eq!(visible(0.0, 100.0, 20.0, 1_000), 0..5);
        assert_eq!(visible(30.0, 100.0, 20.0, 1_000), 1..7);
        assert_eq!(visible(-50.0, 100.0, 20.0, 1_000), 0..5);
        assert_eq!(visible(19_950.0, 100.0, 20.0, 1_000), 997..1_000);
        assert_eq!(visible(90_000.0, 100.0, 20.0, 1_000), 1_000..1_000);
        assert_eq!(visible(0.0, 100.0, 0.0, 1_000), 0..0);
        assert_eq!(visible(f32::NAN, 100.0, 20.0, 1_000), 0..0);
    }

    #[test]
    fn requests_cover_the_visible_lines_with_a_margin() {
        let mut painting = Painting::default();
        assert_eq!(painting.want(&(0..30), 10_000), Some((1, 0..70)));
        // Scrolling within the asked lines needs no new request.
        assert_eq!(painting.want(&(20..50), 10_000), None);
        assert_eq!(painting.want(&(0..70), 10_000), None);
        assert_eq!(painting.want(&(60..90), 10_000), Some((2, 20..130)));
        // The request stays inside the document.
        assert_eq!(
            painting.want(&(9_990..10_020), 10_000),
            Some((3, 9_950..10_000))
        );
        assert_eq!(painting.want(&(10_000..10_010), 10_000), None);
        assert_eq!(painting.want(&(5..5), 10_000), None);
        // A huge viewport asks for at most MAX_SPAN_LINES lines.
        let (_, lines) = painting.want(&(0..5_000), 10_000).unwrap();
        assert_eq!(lines, 0..MAX_SPAN_LINES);
    }

    #[test]
    fn only_the_newest_answer_is_kept() {
        let mut painting = Painting::default();
        let (old, _) = painting.want(&(0..10), 1_000).unwrap();
        let (new, _) = painting.want(&(500..510), 1_000).unwrap();
        let answer = |seq, line| Spans {
            seq,
            version: 0,
            lines: vec![LineSpans {
                line,
                spans: vec![span(0, 1, Kind::Number)],
            }],
        };
        assert!(!painting.receive(answer(old, 3)));
        assert_eq!(painting.line(3), []);
        assert!(painting.receive(answer(new, 505)));
        assert_eq!(painting.line(505), [span(0, 1, Kind::Number)]);
        assert_eq!(painting.line(504), []);
    }
}
