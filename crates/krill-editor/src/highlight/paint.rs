use std::cmp::Reverse;
use std::collections::BinaryHeap;
use std::ops::Range;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use streaming_iterator::StreamingIterator;
use tree_sitter::{Parser, QueryCursor, Tree};

use crate::lang::Grammar;
use crate::lang::grammar::{GrammarQueries, queries};
use krill_protocol::text::utf16_len;

use super::doc::{Text, Update};
use super::kind::Kind;
use super::lines::normalize_cr;
use super::{LineSpans, MAX_SPAN_LINES, Span};

pub(super) struct Syntax {
    grammar: Grammar,
    parser: Parser,
    cursor: QueryCursor,
    queries: Arc<GrammarQueries>,
    tree: Option<Tree>,
}

pub(super) struct Rendered {
    syntax: Option<Syntax>,
    text: Option<Text>,
    version: Option<i64>,
    line_count: u32,
}

impl Syntax {
    pub(super) fn new(grammar: Grammar) -> Option<Self> {
        let queries = queries(grammar).ok()?;
        let mut parser = Parser::new();
        parser.set_language(&queries.language).ok()?;
        Some(Self {
            grammar,
            parser,
            cursor: QueryCursor::new(),
            queries,
            tree: None,
        })
    }

    fn captures(&mut self, text: &str, viewport: Range<usize>) -> Vec<Capture> {
        let Some(tree) = &self.tree else {
            return Vec::new();
        };
        let mut captures = self.cursor.set_byte_range(viewport).captures(
            &self.queries.highlights,
            tree.root_node(),
            text.as_bytes(),
        );
        let mut found = Vec::new();
        while let Some((matched, index)) = captures.next() {
            let Some(capture) = matched.captures().get(*index) else {
                continue;
            };
            let Some(kind) = self
                .queries
                .kinds
                .get(capture.index as usize)
                .copied()
                .flatten()
            else {
                continue;
            };
            let range = capture.node.byte_range();
            if range.is_empty() {
                continue;
            }
            let pattern = matched.pattern_index;
            // Rust names precede generic calls, while methods follow the field fallback.
            // Go puts the generic identifier and field fallbacks after call patterns.
            let first_wins = self.grammar == Grammar::Go
                || (self.grammar == Grammar::Rust && capture.node.kind() != "field_identifier");
            let priority = if first_wins {
                usize::MAX - pattern
            } else {
                pattern
            };
            found.push(Capture {
                start: range.start,
                end: range.end,
                priority,
                kind,
            });
        }
        found
    }
}

impl Rendered {
    pub(super) fn new(syntax: Option<Syntax>) -> Self {
        Self {
            syntax,
            text: None,
            version: None,
            line_count: 0,
        }
    }

    pub(super) fn version(&self) -> Option<i64> {
        self.version
    }

    pub(super) fn update(&mut self, update: Update, grammar: Grammar, grammar_failed: &AtomicBool) {
        self.version = Some(update.version);
        self.line_count = update.line_count;
        self.text = None;
        let Some(mut text) = update.text else {
            if let Some(syntax) = &mut self.syntax {
                syntax.tree = None;
            }
            return;
        };
        if self.syntax.is_none() && !grammar_failed.load(Ordering::Acquire) {
            self.syntax = Syntax::new(grammar);
            grammar_failed.store(self.syntax.is_none(), Ordering::Release);
        }
        let Some(syntax) = &mut self.syntax else {
            return;
        };
        if let (Some(tree), Some(edits)) = (&mut syntax.tree, update.edits) {
            for edit in edits {
                tree.edit(&edit);
            }
        } else {
            syntax.tree = None;
        }
        text.source = normalize_cr(text.source);
        syntax.tree = syntax.parser.parse(&text.source, syntax.tree.as_ref());
        self.text = Some(text);
    }

    pub(super) fn spans(&mut self, first: u32, last: u32) -> Vec<LineSpans> {
        if first >= self.line_count || first > last {
            return Vec::new();
        }
        let last = last
            .min(self.line_count - 1)
            .min(first.saturating_add(MAX_SPAN_LINES - 1));
        if let (Some(text), Some(syntax)) = (&self.text, &mut self.syntax)
            && let (Some(start), Some(end)) = (
                text.lines.line_span(&text.source, first),
                text.lines.line_span(&text.source, last),
            )
            && start.start < end.end
        {
            let viewport = start.start..end.end;
            let painted = paint(syntax.captures(&text.source, viewport.clone()), viewport);
            return (first..=last)
                .map(|line| spans_on_line(text, line, &painted))
                .collect();
        }
        (first..=last)
            .map(|line| LineSpans {
                line,
                spans: Vec::new(),
            })
            .collect()
    }
}

struct Capture {
    start: usize,
    end: usize,
    priority: usize,
    kind: Kind,
}

struct Segment {
    range: Range<usize>,
    kind: Kind,
}

fn paint(mut captures: Vec<Capture>, viewport: Range<usize>) -> Vec<Segment> {
    captures.sort_unstable_by_key(|c| (c.start, Reverse(c.end), c.priority));
    let mut active = BinaryHeap::new();
    let mut segments = Vec::new();
    let mut position = viewport.start;
    // A larger index wins: later starts, shorter equal-start captures, then query priority.
    for (index, capture) in captures.iter().enumerate() {
        let next = capture.start.clamp(viewport.start, viewport.end);
        paint_until(&captures, &mut active, &mut segments, &mut position, next);
        active.push(index);
    }
    paint_until(
        &captures,
        &mut active,
        &mut segments,
        &mut position,
        viewport.end,
    );
    segments
}

fn paint_until(
    captures: &[Capture],
    active: &mut BinaryHeap<usize>,
    segments: &mut Vec<Segment>,
    position: &mut usize,
    next: usize,
) {
    while *position < next {
        let Some(capture) = active.peek().and_then(|&index| captures.get(index)) else {
            break;
        };
        let end = capture.end.min(next);
        if *position >= end {
            let _ = active.pop();
            continue;
        }
        if let Some(previous) = segments.last_mut()
            && previous.kind == capture.kind
            && previous.range.end == *position
        {
            previous.range.end = end;
        } else {
            segments.push(Segment {
                range: *position..end,
                kind: capture.kind,
            });
        }
        *position = end;
    }
    *position = next;
}

fn spans_on_line(text: &Text, line: u32, painted: &[Segment]) -> LineSpans {
    let mut spans = Vec::new();
    if let Some(range) = text.lines.line_span(&text.source, line)
        && let Some(contents) = text.source.get(range.clone())
    {
        let first = painted.partition_point(|segment| segment.range.end <= range.start);
        let mut byte_end = 0;
        let mut column_end = 0;
        for segment in painted
            .iter()
            .skip(first)
            .take_while(|segment| segment.range.start < range.end)
        {
            let start = segment.range.start.max(range.start) - range.start;
            let end = segment.range.end.min(range.end) - range.start;
            if let (Some(gap), Some(highlight)) =
                (contents.get(byte_end..start), contents.get(start..end))
                && !highlight.is_empty()
            {
                let column_start = column_end + utf16_len(gap);
                column_end = column_start + utf16_len(highlight);
                byte_end = end;
                spans.push(Span {
                    start: column_start,
                    end: column_end,
                    kind: segment.kind,
                });
            }
        }
    }
    LineSpans { line, spans }
}
