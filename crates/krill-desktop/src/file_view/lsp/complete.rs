//! The completion list: which candidates match what was typed, and what choosing one edits.
//!
//! A list from the server is kept while the caret stays in the word it was asked
//! for, and typing more of that word filters it here instead of asking again,
//! unless the server said the list is incomplete. Matching uses the same fuzzy
//! scores as Go to and the Flutter editor.

use std::ops::Range;

use krill_editor::lsp::response::{CompletionItem, CompletionList};
use krill_protocol::text::{Position, Range as TextRange};

use super::snippet;
use crate::fuzzy::fuzzy_match;

/// Candidates shown after filtering; the server's list is capped at 1,000 by `krill-editor`.
pub(crate) const MAX_SHOWN: usize = 200;
/// Rows the popup shows at once.
pub(crate) const VISIBLE_ROWS: usize = 10;

/// Whether `ch` belongs to an identifier, for the word completion filters by.
pub(crate) fn is_word_char(ch: char) -> bool {
    ch.is_alphanumeric() || ch == '_' || ch == '$'
}

/// Byte column where the word ending at `col` of `line` starts.
pub(crate) fn word_start(line: &str, col: usize) -> usize {
    let before = line.get(..col).unwrap_or(line);
    before
        .char_indices()
        .rev()
        .take_while(|(_, ch)| is_word_char(*ch))
        .last()
        .map_or(before.len(), |(at, _)| at)
}

/// Byte column where the word going on at `col` of `line` ends.
pub(crate) fn word_end(line: &str, col: usize) -> usize {
    let Some(after) = line.get(col..) else {
        return line.len();
    };
    col + after
        .char_indices()
        .find(|(_, ch)| !is_word_char(*ch))
        .map_or(after.len(), |(at, _)| at)
}

/// Indices of `items` matching `query`, best first, at most [`MAX_SHOWN`].
pub(crate) fn rank(items: &[CompletionItem], query: &str) -> Vec<usize> {
    let mut ranked: Vec<(i32, usize)> = items
        .iter()
        .enumerate()
        .filter_map(|(index, item)| {
            fuzzy_match(query, &item.filter_text).map(|found| (found.score, index))
        })
        .collect();
    // Items arrive in sort-text order, so the index breaks ties the server's way.
    ranked.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.cmp(&b.1)));
    ranked.truncate(MAX_SHOWN);
    ranked.into_iter().map(|(_, index)| index).collect()
}

/// An open completion popup.
#[derive(Debug)]
pub(crate) struct Session {
    list: CompletionList,
    /// Indices into the list's items, best match first.
    shown: Vec<usize>,
    selected: usize,
    /// Line of the word being completed.
    pub(crate) line: usize,
    /// Byte column where the word starts.
    pub(crate) word_start: usize,
    /// Indices into the list's items that the server already resolved.
    resolved: Vec<usize>,
}

impl Session {
    /// Opens on `list` for the word at `word_start` typed up to `query`; `None` when nothing matches.
    pub(crate) fn new(
        list: CompletionList,
        line: usize,
        word_start: usize,
        query: &str,
    ) -> Option<Self> {
        let mut session = Self {
            list,
            shown: Vec::new(),
            selected: 0,
            line,
            word_start,
            resolved: Vec::new(),
        };
        session.filter(query).then_some(session)
    }

    /// Filters again for `query`; returns `false` when nothing matches any more.
    pub(crate) fn filter(&mut self, query: &str) -> bool {
        self.shown = rank(&self.list.items, query);
        let preselect = self.shown.iter().position(|&index| {
            self.list
                .items
                .get(index)
                .is_some_and(|item| item.preselect)
        });
        self.selected = preselect.unwrap_or(0);
        !self.shown.is_empty()
    }

    /// Whether typing more must ask the server again rather than filter this list.
    pub(crate) fn incomplete(&self) -> bool {
        self.list.incomplete
    }

    /// Number of candidates shown.
    #[cfg(test)]
    pub(crate) fn len(&self) -> usize {
        self.shown.len()
    }

    /// Index of the selected row.
    pub(crate) fn selected(&self) -> usize {
        self.selected
    }

    /// The candidate of row `row`.
    pub(crate) fn item(&self, row: usize) -> Option<&CompletionItem> {
        self.list.items.get(*self.shown.get(row)?)
    }

    /// Moves the selection by `delta` rows, wrapping around.
    pub(crate) fn step(&mut self, delta: isize) {
        let len = isize::try_from(self.shown.len()).unwrap_or(isize::MAX);
        if len == 0 {
            return;
        }
        let current = isize::try_from(self.selected).unwrap_or(0);
        self.selected = usize::try_from((current + delta).rem_euclid(len)).unwrap_or(0);
    }

    /// Selects row `row` if it exists.
    pub(crate) fn select(&mut self, row: usize) {
        if row < self.shown.len() {
            self.selected = row;
        }
    }

    /// Whether the candidate of row `row` has not been resolved yet.
    pub(crate) fn needs_resolve(&self, row: usize) -> bool {
        self.shown
            .get(row)
            .is_some_and(|index| !self.resolved.contains(index))
    }

    /// Puts the resolved form of row `row` in place of what the list had.
    ///
    /// Returns `false` when the row now holds another candidate.
    pub(crate) fn resolved(&mut self, row: usize, item: CompletionItem) -> bool {
        let Some(&index) = self.shown.get(row) else {
            return false;
        };
        let Some(slot) = self.list.items.get_mut(index) else {
            return false;
        };
        if slot.label != item.label {
            return false;
        }
        *slot = item;
        self.resolved.push(index);
        true
    }

    /// The rows on screen: a window of [`VISIBLE_ROWS`] that holds the selection.
    pub(crate) fn window(&self) -> Range<usize> {
        let len = self.shown.len();
        let start = self
            .selected
            .saturating_sub(VISIBLE_ROWS - 1)
            .min(len.saturating_sub(VISIBLE_ROWS));
        start..(start + VISIBLE_ROWS).min(len)
    }
}

/// What choosing a candidate does to the text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Accept {
    /// Replacements in the text before the change: the candidate's own first, then its extra edits.
    pub(crate) edits: Vec<(TextRange, String)>,
    /// Caret offset in the first edit's text, when a snippet places it.
    pub(crate) caret: Option<usize>,
}

/// The edits that put `item` in, for the word from `word_start` typed up to `caret`.
///
/// Without an edit of its own the candidate replaces the typed word. The
/// server's range was worked out when the list was asked for, so it is stretched
/// to the caret over what was typed since.
pub(crate) fn accept(item: &CompletionItem, word_start: Position, caret: Position) -> Accept {
    let mut range = item.edit.as_ref().map_or(
        TextRange {
            start: word_start,
            end: caret,
        },
        |edit| edit.range,
    );
    if range.end.line == caret.line && range.end < caret {
        range.end = caret;
    }
    let text = item
        .edit
        .as_ref()
        .map_or(item.insert_text.as_str(), |edit| edit.new_text.as_str());
    let (text, caret) = if item.is_snippet {
        let (text, caret) = snippet::expand(text);
        (text, Some(caret))
    } else {
        (text.to_owned(), None)
    };
    let mut edits = Vec::with_capacity(1 + item.additional_edits.len());
    edits.push((range, text));
    edits.extend(
        item.additional_edits
            .iter()
            .map(|edit| (edit.range, edit.new_text.clone())),
    );
    Accept { edits, caret }
}

#[cfg(test)]
mod tests {
    use krill_editor::lsp::response::parse_completion;
    use serde_json::json;

    use super::*;

    fn list(items: &serde_json::Value) -> CompletionList {
        parse_completion(&json!({"result": items}).to_string()).unwrap()
    }

    fn labels(session: &Session) -> Vec<&str> {
        (0..session.len())
            .map(|row| session.item(row).unwrap().label.as_str())
            .collect()
    }

    fn pos(line: u32, character: u32) -> Position {
        Position { line, character }
    }

    #[test]
    fn 낱말은_한글과_밑줄을_포함한다() {
        assert_eq!(word_start("let 한글_x = y", 12), 4);
        assert_eq!(word_end("let 한글_x = y", 4), 12);
        assert_eq!(word_start("a.b", 2), 2);
        assert_eq!(word_start("", 0), 0);
        assert_eq!(word_end("ab", 9), 2);
    }

    #[test]
    fn 친_글자로_거르고_서버_순서로_동점을_가른다() {
        let items = list(&json!([
            {"label": "print", "sortText": "2"},
            {"label": "println", "sortText": "1"},
            {"label": "eprint", "sortText": "0"},
            {"label": "other", "sortText": "3"},
        ]));
        let mut session = Session::new(items, 0, 0, "pri").unwrap();
        // Matches at the start beat later ones; equal scores keep sort-text order.
        assert_eq!(labels(&session), ["println", "print", "eprint"]);
        assert!(session.filter("prl"));
        assert_eq!(labels(&session), ["println"]);
        assert!(!session.filter("zzz"));
        assert!(Session::new(list(&json!([{"label": "a"}])), 0, 0, "b").is_none());
    }

    #[test]
    fn 선택은_돌고_미리_고른_항목에서_시작한다() {
        let items = list(&json!([
            {"label": "a1"}, {"label": "a2", "preselect": true}, {"label": "a3"},
        ]));
        let mut session = Session::new(items, 0, 0, "a").unwrap();
        assert_eq!(session.selected(), 1);
        session.step(2);
        assert_eq!(session.selected(), 0);
        session.step(-1);
        assert_eq!(session.selected(), 2);
        session.select(9);
        assert_eq!(session.selected(), 2);
        assert_eq!(session.window(), 0..3);
        // A resolved candidate replaces its row once; another label is refused.
        assert!(session.needs_resolve(2));
        let mut resolved = session.item(2).unwrap().clone();
        resolved.detail = Some("자세히".to_owned());
        let mut other = resolved.clone();
        other.label = "zz".to_owned();
        assert!(!session.resolved(2, other));
        assert!(session.resolved(2, resolved));
        assert!(!session.needs_resolve(2));
        assert_eq!(session.item(2).unwrap().detail.as_deref(), Some("자세히"));
    }

    #[test]
    fn 창은_선택을_따라_내려간다() {
        let many: Vec<_> = (0..30)
            .map(|n| json!({"label": format!("x{n:02}")}))
            .collect();
        let mut session = Session::new(list(&json!(many)), 0, 0, "x").unwrap();
        assert_eq!(session.window(), 0..VISIBLE_ROWS);
        session.select(15);
        assert_eq!(session.window(), 6..16);
        session.step(-16);
        assert_eq!(session.selected(), 29);
        assert_eq!(session.window(), 20..30);
    }

    #[test]
    fn 받아들이면_친_낱말을_바꾸고_추가_편집을_붙인다() {
        let items = list(&json!([
            {"label": "HashMap", "additionalTextEdits": [
                {"range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 0}},
                 "newText": "use std::collections::HashMap;\n"}
            ]},
        ]));
        // `😀 Has|` : the emoji is two UTF-16 units, so the word starts at 3.
        let accept = accept(&items.items[0], pos(2, 3), pos(2, 6));
        assert_eq!(accept.caret, None);
        assert_eq!(accept.edits.len(), 2);
        assert_eq!(
            accept.edits[0].0,
            TextRange {
                start: pos(2, 3),
                end: pos(2, 6)
            }
        );
        assert_eq!(accept.edits[0].1, "HashMap");
        assert_eq!(accept.edits[1].1, "use std::collections::HashMap;\n");
    }

    #[test]
    fn 서버_범위는_그_뒤에_친_글자까지_늘린다() {
        let items = list(&json!([
            {"label": "length", "textEdit": {
                "range": {"start": {"line": 1, "character": 4}, "end": {"line": 1, "character": 5}},
                "newText": "length()$0"}, "insertTextFormat": 2},
        ]));
        let accept = accept(&items.items[0], pos(1, 4), pos(1, 7));
        assert_eq!(
            accept.edits[0].0,
            TextRange {
                start: pos(1, 4),
                end: pos(1, 7)
            }
        );
        assert_eq!(accept.edits[0].1, "length()");
        assert_eq!(accept.caret, Some(8));
    }
}
