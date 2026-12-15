//! Quick open: reading what was typed and listing the files the daemon ranked.
//!
//! The daemon walks the folder and ranks the paths (`search.files` with a query),
//! so the picker only keeps the newest answer and draws it. A typed `path:line`
//! or `path:line:column` opens the file at that place.

use std::time::Duration;

use crate::file_view::Jump;
use crate::fuzzy;
use crate::picker::{Command, Item, Row};
use crate::text;

/// Paths asked of the daemon for one query.
pub const LIMIT: usize = 50;
/// How long typing must pause before the daemon is asked.
pub const DEBOUNCE: Duration = Duration::from_millis(80);

/// What was typed: the name to look for and an optional place in the file.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Input<'a> {
    /// Text matched against paths.
    pub query: &'a str,
    /// One-based line.
    pub line: Option<u32>,
    /// One-based column.
    pub column: Option<u32>,
}

impl Input<'_> {
    /// The place to show in the opened file, zero-based, when a line was typed.
    #[must_use]
    pub fn jump(&self) -> Option<Jump> {
        let line = self.line?.checked_sub(1)?;
        let column = self
            .column
            .and_then(|column| column.checked_sub(1))
            .unwrap_or(0);
        Some(Jump {
            line,
            start: column,
            end: column,
        })
    }
}

/// Splits `typed` into the name and a trailing `:line` or `:line:column`.
///
/// Zero numbers are ignored, like the Flutter app's quick open.
#[must_use]
pub fn parse(typed: &str) -> Input<'_> {
    let typed = typed.trim();
    let whole = Input {
        query: typed,
        line: None,
        column: None,
    };
    let positive = |value: u32| (value > 0).then_some(value);
    let Some((head, last)) = typed.rsplit_once(':') else {
        return whole;
    };
    let Some(last) = digits(last) else {
        return whole;
    };
    if let Some((name, line)) = head.rsplit_once(':')
        && let Some(line) = digits(line)
        && !name.is_empty()
    {
        return Input {
            query: name,
            line: positive(line),
            column: positive(last),
        };
    }
    if head.is_empty() {
        return whole;
    }
    Input {
        query: head,
        line: positive(last),
        column: None,
    }
}

/// Reads `text` as a number when it is only ASCII digits.
fn digits(text: &str) -> Option<u32> {
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

/// Joins the daemon's relative `path` to `root` with the root's own separator.
#[must_use]
pub fn join(root: &str, path: &str) -> String {
    let windows = root.contains('\\') && !root.contains('/');
    let separator = if windows { '\\' } else { '/' };
    let path = if windows {
        path.replace('/', "\\")
    } else {
        path.to_owned()
    };
    if root.ends_with(['/', '\\']) {
        format!("{root}{path}")
    } else {
        format!("{root}{separator}{path}")
    }
}

/// The newest answer of the daemon and where the next one stands.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct QuickOpen {
    /// Folder searched: the selected space's.
    pub root: Option<String>,
    /// Bumped by each query sent, so older answers are dropped.
    pub seq: u64,
    /// The query the daemon was last asked about.
    pub asked: String,
    /// Paths relative to the root, best first.
    pub paths: Vec<String>,
    /// Whether more paths matched than were listed.
    pub truncated: bool,
    /// Whether an answer is awaited.
    pub searching: bool,
    /// Why the last search failed.
    pub error: Option<String>,
}

impl QuickOpen {
    /// Starts a search of `root`.
    #[must_use]
    pub fn new(root: Option<String>) -> Self {
        Self {
            root,
            ..Self::default()
        }
    }

    /// Notes that `query` is about to be asked; returns its sequence number, or `None`
    /// when it was asked already or there is nothing to ask.
    pub fn ask(&mut self, query: &str) -> Option<u64> {
        if query == self.asked {
            return None;
        }
        query.clone_into(&mut self.asked);
        self.seq += 1;
        self.error = None;
        if query.is_empty() || self.root.is_none() {
            self.paths.clear();
            self.truncated = false;
            self.searching = false;
            return None;
        }
        self.searching = true;
        Some(self.seq)
    }

    /// Takes the answer to query `seq`; returns whether it was the newest.
    pub fn answer(&mut self, seq: u64, answer: Result<(Vec<String>, bool), String>) -> bool {
        if seq != self.seq {
            return false;
        }
        self.searching = false;
        match answer {
            Ok((paths, truncated)) => {
                self.paths = paths;
                self.truncated = truncated;
            }
            Err(reason) => {
                self.paths.clear();
                self.error = Some(reason);
            }
        }
        true
    }

    /// Builds the picker rows for `typed`.
    #[must_use]
    pub fn rows(&self, typed: &str) -> Vec<Row> {
        let input = parse(typed);
        let Some(root) = &self.root else {
            return vec![Row::Header(text::search::NO_SPACE.get().to_owned())];
        };
        let notice = if input.query.is_empty() {
            Some(text::search::OPEN_FILE_HINT.get().to_owned())
        } else if let Some(error) = &self.error {
            Some(error.clone())
        } else if self.paths.is_empty() && self.searching {
            Some(text::search::SEARCHING.get().to_owned())
        } else if self.paths.is_empty() {
            Some(text::search::NO_FILES.get().to_owned())
        } else {
            None
        };
        if let Some(notice) = notice {
            return vec![Row::Header(notice)];
        }
        let jump = input.jump();
        let mut rows = Vec::with_capacity(self.paths.len() + 1);
        rows.push(Row::Header(text::search::FILES.get().to_owned()));
        rows.extend(self.paths.iter().map(|path| {
            Row::Item(Item {
                title: path.clone(),
                positions: fuzzy::fuzzy_match(input.query, path)
                    .map_or_else(Vec::new, |found| found.positions),
                state: None,
                engine: None,
                command: Command::OpenFile {
                    path: join(root, path),
                    jump,
                },
                recent_id: None,
            })
        }));
        rows
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 입력에서_줄과_열을_읽는다() {
        let input = parse(" src/main.rs:12:3 ");
        assert_eq!(
            (input.query, input.line, input.column),
            ("src/main.rs", Some(12), Some(3))
        );
        assert_eq!(
            input.jump(),
            Some(Jump {
                line: 11,
                start: 2,
                end: 2
            })
        );
        let line_only = parse("main.rs:7");
        assert_eq!((line_only.query, line_only.line), ("main.rs", Some(7)));
        assert_eq!(line_only.jump().map(|jump| jump.start), Some(0));
        assert_eq!(parse("main.rs").jump(), None);
        // Zero lines are ignored, and text after a colon is part of the name.
        assert_eq!(parse("main.rs:0").line, None);
        assert_eq!(parse("a:b").query, "a:b");
        assert_eq!(parse(":5").query, ":5");
        assert_eq!(parse("한글.md:3").query, "한글.md");
    }

    #[test]
    fn 경로는_뿌리의_구분자로_잇는다() {
        assert_eq!(join("/r", "src/a.rs"), "/r/src/a.rs");
        assert_eq!(join("/r/", "src/a.rs"), "/r/src/a.rs");
        assert_eq!(join("C:\\r", "src/a.rs"), "C:\\r\\src\\a.rs");
    }

    #[test]
    fn 늦게_온_답은_버린다() {
        let mut open = QuickOpen::new(Some("/r".to_owned()));
        let first = open.ask("ma").unwrap();
        let second = open.ask("main").unwrap();
        assert_eq!(open.ask("main"), None);
        assert!(!open.answer(first, Ok((vec!["old".to_owned()], false))));
        assert!(open.searching);
        assert!(open.answer(second, Ok((vec!["src/main.rs".to_owned()], true))));
        assert!(!open.searching && open.truncated);
        assert_eq!(open.paths, ["src/main.rs"]);
        // Clearing the query clears the list without asking.
        assert_eq!(open.ask(""), None);
        assert_eq!(open.paths.len(), 0);
        assert_eq!(QuickOpen::new(None).ask("x"), None);
    }

    #[test]
    fn 행은_안내_또는_파일을_보인다() {
        let mut open = QuickOpen::new(Some("/r".to_owned()));
        assert!(matches!(open.rows("").as_slice(), [Row::Header(_)]));
        let seq = open.ask("main").unwrap();
        assert_eq!(open.rows("main"), [Row::Header("찾는 중…".to_owned())]);
        assert!(open.answer(seq, Ok((vec!["src/main.rs".to_owned()], false))));
        let rows = open.rows("main:4");
        let Some(Row::Item(item)) = rows.get(1) else {
            panic!("a file row");
        };
        assert_eq!(item.positions, vec![4, 5, 6, 7]);
        assert_eq!(
            item.command,
            Command::OpenFile {
                path: "/r/src/main.rs".to_owned(),
                jump: Some(Jump {
                    line: 3,
                    start: 0,
                    end: 0
                }),
            }
        );
        let seq = open.ask("zzz").unwrap();
        assert!(open.answer(seq, Err("실패".to_owned())));
        assert_eq!(open.rows("zzz"), [Row::Header("실패".to_owned())]);
        assert_eq!(
            QuickOpen::new(None).rows("a"),
            [Row::Header("공간을 먼저 고르세요".to_owned())]
        );
    }
}
