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

/// Returns the byte offset in the drawn text of source byte `col`.
///
/// Columns past the drawn part of a cut line map to its end, before the ellipsis.
pub(crate) fn drawn_col(source: &str, col: usize) -> usize {
    let cut = source.floor_char_boundary(MAX_LINE_BYTES);
    let kept = source.get(..cut).unwrap_or_default();
    let (mut column, mut drawn) = (0, 0);
    for (offset, ch) in kept.char_indices() {
        if offset >= col {
            break;
        }
        let width = if ch == '\t' {
            TAB_WIDTH - column % TAB_WIDTH
        } else {
            1
        };
        column += width;
        drawn += if ch == '\t' { width } else { ch.len_utf8() };
    }
    drawn
}

/// Returns the source byte drawn at byte `drawn` of the drawn text, on a char boundary.
///
/// A place inside an expanded tab goes to the nearer side of the tab.
pub(crate) fn source_col(source: &str, drawn: usize) -> usize {
    let cut = source.floor_char_boundary(MAX_LINE_BYTES);
    let kept = source.get(..cut).unwrap_or_default();
    let (mut column, mut start) = (0, 0);
    for (offset, ch) in kept.char_indices() {
        let width = if ch == '\t' {
            TAB_WIDTH - column % TAB_WIDTH
        } else {
            1
        };
        let len = if ch == '\t' { width } else { ch.len_utf8() };
        if drawn < start + len {
            return if (drawn - start) * 2 <= len {
                offset
            } else {
                offset + ch.len_utf8()
            };
        }
        column += width;
        start += len;
    }
    cut
}

/// Inserts IME composing text `marked` at drawn byte `at`, moving the colors after it.
///
/// Returns the line and the range the composing text takes in it.
pub(crate) fn with_marked(painted: Painted, at: usize, marked: &str) -> (Painted, Range<usize>) {
    let Painted { mut text, runs } = painted;
    let at = text.floor_char_boundary(at.min(text.len()));
    text.insert_str(at, marked);
    let added = marked.len();
    let mut shifted = Vec::with_capacity(runs.len() + 1);
    for (range, kind) in runs {
        if range.end <= at {
            shifted.push((range, kind));
        } else if range.start >= at {
            shifted.push((range.start + added..range.end + added, kind));
        } else {
            shifted.push((range.start..at, kind));
            shifted.push((at + added..range.end + added, kind));
        }
    }
    let painted = Painted {
        text,
        runs: shifted,
    };
    (painted, at..at + added)
}

/// Returns the line under a point `y` pixels below the top of the first line.
pub(crate) fn line_at(y: f32, line_height: f32, line_count: usize) -> usize {
    let last = line_count.saturating_sub(1);
    if !(line_height > 0.0 && y.is_finite()) || y <= 0.0 {
        return 0;
    }
    let line = f64::from(y / line_height).floor();
    #[expect(
        clippy::cast_possible_truncation,
        clippy::cast_sign_loss,
        clippy::cast_precision_loss,
        reason = "the value is positive and clamped to the line count"
    )]
    let line = line.min(last as f64) as usize;
    line
}

/// Returns the top of `line` in pixels from the top of the first line.
pub(crate) fn line_top(line: usize, line_height: f32) -> f32 {
    #[expect(
        clippy::cast_precision_loss,
        reason = "line numbers stay far below 2^24, where f32 is exact"
    )]
    let line = line as f32;
    line * line_height
}

/// Returns where a view of `view_len` starting at `view_start` must start to show
/// the item at `item_start` of `item_len`, moving as little as possible.
pub(crate) fn scroll_to_show(
    view_start: f32,
    view_len: f32,
    item_start: f32,
    item_len: f32,
) -> f32 {
    if item_start < view_start {
        item_start
    } else if item_start + item_len > view_start + view_len {
        item_start + item_len - view_len
    } else {
        view_start
    }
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

    /// Forgets the newest request, so the next [`Painting::want`] asks again after an edit.
    pub(crate) fn invalidate(&mut self) {
        self.asked = None;
    }

    /// Moves the kept spans after an edit that replaced lines `first..=old_last` with
    /// `first..=new_last`, so lines below it keep their colors until new spans arrive.
    pub(crate) fn shift(&mut self, first: u32, old_last: u32, new_last: u32) {
        if old_last == new_last {
            return;
        }
        self.lines
            .retain(|spans| spans.line <= first || spans.line > old_last);
        for spans in &mut self.lines {
            if spans.line > old_last {
                spans.line = spans.line - old_last + new_last;
            }
        }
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
    fn source_and_drawn_columns_round_trip_through_tabs() {
        let source = "\t한x\ty";
        // The first tab draws four spaces, the syllable three bytes, x one, and the second tab two spaces.
        assert_eq!(drawn_col(source, 0), 0);
        assert_eq!(drawn_col(source, 1), 4);
        assert_eq!(drawn_col(source, 4), 7);
        assert_eq!(drawn_col(source, 5), 8);
        assert_eq!(drawn_col(source, 6), 10);
        for col in [0, 1, 4, 5, 6, 7] {
            assert_eq!(source_col(source, drawn_col(source, col)), col);
        }
        // Inside the first tab: the nearer side wins.
        assert_eq!(source_col(source, 1), 0);
        assert_eq!(source_col(source, 3), 1);
        // Inside a character's bytes: the nearer side too.
        assert_eq!(source_col(source, 5), 1);
        assert_eq!(source_col(source, 6), 4);
        assert_eq!(source_col(source, 99), source.len());
        let long = "a".repeat(MAX_LINE_BYTES + 10);
        assert_eq!(drawn_col(&long, MAX_LINE_BYTES + 5), MAX_LINE_BYTES);
        assert_eq!(source_col(&long, MAX_LINE_BYTES + 1), MAX_LINE_BYTES);
    }

    #[test]
    fn composing_text_splits_the_run_it_lands_in() {
        let painted = paint_line(
            "let abc",
            &[span(0, 3, Kind::Keyword), span(4, 7, Kind::Variable)],
        );
        let (marked, range) = with_marked(painted, 5, "한");
        assert_eq!(marked.text, "let a한bc");
        assert_eq!(range, 5..8);
        assert_eq!(
            colored(&marked),
            [
                ("let", Kind::Keyword),
                ("a", Kind::Variable),
                ("bc", Kind::Variable)
            ]
        );
    }

    #[test]
    fn pointer_heights_map_to_lines() {
        assert_eq!(line_at(-5.0, 20.0, 10), 0);
        assert_eq!(line_at(39.9, 20.0, 10), 1);
        assert_eq!(line_at(40.0, 20.0, 10), 2);
        assert_eq!(line_at(9_999.0, 20.0, 10), 9);
        assert_eq!(line_at(10.0, 0.0, 10), 0);
        assert!((line_top(3, 20.0) - 60.0).abs() < f32::EPSILON);
    }

    #[test]
    fn edits_shift_the_kept_spans() {
        let mut painting = Painting::default();
        let (seq, _) = painting.want(&(0..10), 100).unwrap();
        let lines = (0..6)
            .map(|line| LineSpans {
                line,
                spans: vec![span(0, 1, Kind::Number)],
            })
            .collect();
        assert!(painting.receive(Spans {
            seq,
            version: 0,
            lines,
        }));
        // Lines 2..=3 became one line: line 3 goes, 4 and 5 move up.
        painting.shift(2, 3, 2);
        assert_ne!(painting.line(2), []);
        assert_ne!(painting.line(3), []);
        assert_ne!(painting.line(4), []);
        assert_eq!(painting.line(5), []);
        // A line break added on line 0 moves everything below down.
        painting.shift(0, 0, 1);
        assert_eq!(painting.line(1), []);
        assert_ne!(painting.line(5), []);
        painting.invalidate();
        assert!(painting.want(&(0..10), 100).is_some());
    }

    #[test]
    fn scrolling_moves_just_enough_to_show_the_caret() {
        let close = |a: f32, b: f32| (a - b).abs() < f32::EPSILON;
        assert!(close(scroll_to_show(100.0, 200.0, 150.0, 20.0), 100.0));
        assert!(close(scroll_to_show(100.0, 200.0, 40.0, 20.0), 40.0));
        assert!(close(scroll_to_show(100.0, 200.0, 290.0, 20.0), 110.0));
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
