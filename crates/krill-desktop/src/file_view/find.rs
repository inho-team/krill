//! Finding text in the open buffer: every match of a query, and stepping through them.
//!
//! The buffer in memory is searched, so unsaved edits are found too. A search
//! walks every line once; the matches are kept sorted by position so the lines
//! on screen find theirs with a binary search.

use krill_protocol::text::utf16_to_byte;

use super::buffer::{Buffer, Pos};

/// Most matches kept; a search stops counting past it.
pub(crate) const MAX_MATCHES: usize = 10_000;

/// One match: a line and the byte range of the match in it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Found {
    /// Zero-based line.
    pub(crate) line: usize,
    /// Byte offset where the match starts.
    pub(crate) start: usize,
    /// Byte offset just past the match.
    pub(crate) end: usize,
}

impl Found {
    /// Where the match starts.
    pub(crate) const fn start_pos(self) -> Pos {
        Pos::new(self.line, self.start)
    }

    /// Where the match ends.
    pub(crate) const fn end_pos(self) -> Pos {
        Pos::new(self.line, self.end)
    }
}

/// The matches of one query in one revision of the text.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Matches {
    query: String,
    case: bool,
    /// Text revision the matches belong to.
    revision: u64,
    found: Vec<Found>,
    /// Whether matches past [`MAX_MATCHES`] were left out.
    capped: bool,
}

impl Matches {
    /// Finds every match of `query` in `buffer`, ignoring case unless `case` is set.
    ///
    /// A query with a line break never matches: lines are searched one at a time.
    pub(crate) fn search(buffer: &Buffer, query: &str, case: bool, revision: u64) -> Self {
        let mut matches = Self {
            query: query.to_owned(),
            case,
            revision,
            found: Vec::new(),
            capped: false,
        };
        if query.is_empty() || query.contains(['\n', '\r']) {
            return matches;
        }
        let needle: Vec<char> = query.chars().map(|ch| fold(ch, case)).collect();
        let mut chars = Vec::new();
        for line in 0..buffer.line_count() {
            let found = &mut matches.found;
            if !find_in_line(buffer.line(line), line, &needle, case, &mut chars, found) {
                matches.capped = true;
                break;
            }
        }
        matches
    }

    /// Whether these matches answer `query` in text revision `revision`.
    pub(crate) fn answers(&self, query: &str, case: bool, revision: u64) -> bool {
        self.query == query && self.case == case && self.revision == revision
    }

    /// The query searched for.
    pub(crate) fn query(&self) -> &str {
        &self.query
    }

    /// Number of matches kept.
    pub(crate) fn len(&self) -> usize {
        self.found.len()
    }

    /// Whether matches were left out at the cap.
    pub(crate) const fn capped(&self) -> bool {
        self.capped
    }

    /// The match at `index`.
    pub(crate) fn get(&self, index: usize) -> Option<Found> {
        self.found.get(index).copied()
    }

    /// The matches on `line`, in order.
    pub(crate) fn on_line(&self, line: usize) -> &[Found] {
        let from = self.found.partition_point(|found| found.line < line);
        let to = self.found.partition_point(|found| found.line <= line);
        self.found.get(from..to).unwrap_or_default()
    }

    /// The index of the match that spans exactly `start` to `end`.
    pub(crate) fn index_of(&self, start: Pos, end: Pos) -> Option<usize> {
        let index = self
            .found
            .partition_point(|found| found.start_pos() < start);
        self.found
            .get(index)
            .filter(|found| found.start_pos() == start && found.end_pos() == end)
            .map(|_| index)
    }

    /// The first match starting at or after `pos`, wrapping to the first one.
    pub(crate) fn at_or_after(&self, pos: Pos) -> Option<usize> {
        if self.found.is_empty() {
            return None;
        }
        let index = self.found.partition_point(|found| found.start_pos() < pos);
        Some(if index < self.found.len() { index } else { 0 })
    }

    /// The match to go to from a selection of `start` to `end`, forward or backward.
    ///
    /// From a selected match it is the neighbor; elsewhere it is the nearest one
    /// after the selection or before it. Both ends wrap around.
    pub(crate) fn step(&self, start: Pos, end: Pos, forward: bool) -> Option<usize> {
        let count = self.found.len();
        if count == 0 {
            return None;
        }
        if let Some(index) = self.index_of(start, end) {
            return Some(if forward {
                (index + 1) % count
            } else {
                (index + count - 1) % count
            });
        }
        if forward {
            self.at_or_after(end)
        } else {
            let before = self
                .found
                .partition_point(|found| found.start_pos() < start);
            Some(before.checked_sub(1).unwrap_or(count - 1))
        }
    }
}

/// Folds `ch` for comparison: itself when matching case, else its first lowercase char.
fn fold(ch: char, case: bool) -> char {
    if case {
        ch
    } else {
        ch.to_lowercase().next().unwrap_or(ch)
    }
}

/// Adds the matches of `needle` in `text` to `found`; returns `false` once the cap is hit.
///
/// `chars` is scratch space reused across lines so a search allocates once.
fn find_in_line(
    text: &str,
    line: usize,
    needle: &[char],
    case: bool,
    chars: &mut Vec<(usize, char)>,
    found: &mut Vec<Found>,
) -> bool {
    chars.clear();
    chars.extend(text.char_indices().map(|(at, ch)| (at, fold(ch, case))));
    let mut index = 0;
    while index + needle.len() <= chars.len() {
        let window = chars.get(index..index + needle.len()).unwrap_or_default();
        if !window.iter().map(|(_, ch)| ch).eq(needle.iter()) {
            index += 1;
            continue;
        }
        if found.len() >= MAX_MATCHES {
            return false;
        }
        let start = chars.get(index).map_or(text.len(), |(at, _)| *at);
        let end = chars
            .get(index + needle.len())
            .map_or(text.len(), |(at, _)| *at);
        found.push(Found { line, start, end });
        index += needle.len().max(1);
    }
    true
}

/// A place to show in a file, as the protocol counts it: UTF-16 columns on a line.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Jump {
    /// Zero-based line.
    pub line: u32,
    /// Start column in UTF-16 units.
    pub start: u32,
    /// End column in UTF-16 units; equal to `start` for a caret.
    pub end: u32,
}

impl Jump {
    /// The byte positions in `buffer` the jump selects, clamped to the text.
    pub(crate) fn range(self, buffer: &Buffer) -> (Pos, Pos) {
        let line = usize::try_from(self.line).unwrap_or(usize::MAX);
        let text = buffer.line(line);
        let start = buffer.clamp(Pos::new(line, utf16_to_byte(text, self.start)));
        let end = buffer.clamp(Pos::new(
            line,
            utf16_to_byte(text, self.end.max(self.start)),
        ));
        (start, end)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn all(matches: &Matches) -> Vec<(usize, usize, usize)> {
        (0..matches.len())
            .filter_map(|index| matches.get(index))
            .map(|found| (found.line, found.start, found.end))
            .collect()
    }

    #[test]
    fn 대소문자를_무시하고_줄마다_찾는다() {
        let buffer = Buffer::new("Foo foo\nbar FOO\n");
        let loose = Matches::search(&buffer, "foo", false, 1);
        assert_eq!(all(&loose), [(0, 0, 3), (0, 4, 7), (1, 4, 7)]);
        let strict = Matches::search(&buffer, "foo", true, 1);
        assert_eq!(all(&strict), [(0, 4, 7)]);
        assert!(loose.answers("foo", false, 1));
        assert!(!loose.answers("foo", false, 2));
        assert!(!loose.answers("foo", true, 1));
    }

    #[test]
    fn 한글과_이모지는_바이트_위치로_찾는다() {
        let buffer = Buffer::new("가😀나 😀나\n");
        let found = Matches::search(&buffer, "😀나", true, 0);
        // Hangul syllables take three bytes and the emoji four.
        assert_eq!(all(&found), [(0, 3, 10), (0, 11, 18)]);
        let korean = Matches::search(&buffer, "나", false, 0);
        assert_eq!(all(&korean), [(0, 7, 10), (0, 15, 18)]);
    }

    #[test]
    fn 겹치는_일치는_세지_않고_빈_검색어와_줄바꿈은_찾지_않는다() {
        let buffer = Buffer::new("aaaa");
        assert_eq!(
            all(&Matches::search(&buffer, "aa", true, 0)),
            [(0, 0, 2), (0, 2, 4)]
        );
        assert_eq!(Matches::search(&buffer, "", true, 0).len(), 0);
        assert_eq!(Matches::search(&buffer, "a\na", true, 0).len(), 0);
    }

    #[test]
    fn 일치는_상한에서_자른다() {
        let buffer = Buffer::new(&"x ".repeat(MAX_MATCHES + 5));
        let found = Matches::search(&buffer, "x", true, 0);
        assert_eq!(found.len(), MAX_MATCHES);
        assert!(found.capped());
        assert!(!Matches::search(&Buffer::new("x"), "x", true, 0).capped());
    }

    #[test]
    fn 보이는_줄의_일치만_고른다() {
        let buffer = Buffer::new("a\nb a a\nc\na");
        let found = Matches::search(&buffer, "a", true, 0);
        assert_eq!(found.on_line(1).len(), 2);
        assert_eq!(found.on_line(2).len(), 0);
        assert_eq!(found.on_line(3).len(), 1);
        assert_eq!(found.on_line(9).len(), 0);
    }

    #[test]
    fn 다음과_이전은_끝에서_돈다() {
        let buffer = Buffer::new("ab ab\nab");
        let found = Matches::search(&buffer, "ab", true, 0);
        let (first, second, third) = (Pos::new(0, 0), Pos::new(0, 3), Pos::new(1, 0));
        // From a selected match: its neighbors, wrapping at both ends.
        assert_eq!(found.step(first, Pos::new(0, 2), true), Some(1));
        assert_eq!(found.step(third, Pos::new(1, 2), true), Some(0));
        assert_eq!(found.step(first, Pos::new(0, 2), false), Some(2));
        assert_eq!(found.step(second, Pos::new(0, 5), false), Some(0));
        // From a caret: the nearest after it, or before it.
        assert_eq!(found.step(Pos::new(0, 1), Pos::new(0, 1), true), Some(1));
        assert_eq!(found.step(Pos::new(1, 1), Pos::new(1, 1), true), Some(0));
        assert_eq!(found.step(Pos::new(0, 1), Pos::new(0, 1), false), Some(0));
        assert_eq!(found.step(Pos::new(0, 0), Pos::new(0, 0), false), Some(2));
        assert_eq!(found.at_or_after(third), Some(2));
        assert_eq!(found.index_of(second, Pos::new(0, 5)), Some(1));
        assert_eq!(found.index_of(second, Pos::new(0, 4)), None);
        let none = Matches::search(&buffer, "zz", true, 0);
        assert_eq!(none.step(first, first, true), None);
        assert_eq!(none.at_or_after(first), None);
    }

    #[test]
    fn 이동_위치는_utf16에서_바이트로_바꾼다() {
        let buffer = Buffer::new("x\n😀가 ok\n");
        // The emoji is two UTF-16 units and four bytes; the syllable one unit and three bytes.
        let jump = Jump {
            line: 1,
            start: 2,
            end: 3,
        };
        assert_eq!(jump.range(&buffer), (Pos::new(1, 4), Pos::new(1, 7)));
        // Past the end clamps to the text.
        let far = Jump {
            line: 9,
            start: 50,
            end: 1,
        };
        assert_eq!(far.range(&buffer), (Pos::new(2, 0), Pos::new(2, 0)));
    }
}
