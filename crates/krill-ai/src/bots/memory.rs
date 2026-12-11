//! Parses and edits a bot's MEMORY.md.

use std::fmt;

mod edit;
mod parse;

pub mod store;

pub use edit::{fit_line, validate_line};
pub use parse::parse;

/// Combined character limit for preferences and processes.
pub const RULE_LIMIT: usize = 2_200;
/// Number of stamped work log entries retained in the document.
pub const LOG_KEEP: usize = 30;
/// Character limit for the body of a single entry.
pub const LINE_LIMIT: usize = 300;

/// A section of the memory document.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    /// Work preferences.
    Pref,
    /// Work processes.
    Process,
    /// Work log.
    Log,
}

impl Section {
    const ALL: [Self; 3] = [Self::Pref, Self::Process, Self::Log];

    /// Returns the exact Markdown heading.
    pub const fn heading(self) -> &'static str {
        match self {
            Self::Pref => "# 업무 선호도",
            Self::Process => "# 업무 프로세스",
            Self::Log => "# 작업 기록",
        }
    }
}

/// A parsed memory document with its original lines and line endings.
#[derive(Debug)]
pub struct MemoryDoc {
    lines: Vec<String>,
    headings: [(Section, usize); 3],
}

/// Why a memory document or proposed edit could not be accepted.
#[derive(Debug, PartialEq, Eq)]
pub enum MemoryError {
    /// A required heading was absent.
    MissingHeading(Section),
    /// A required heading appeared more than once.
    DuplicateHeading(Section),
    /// An entry or the combined rules exceeded its character limit.
    TooLong {
        /// Maximum Unicode scalar count.
        limit: usize,
    },
    /// The entry was empty or only whitespace.
    EmptyLine,
    /// The entry contained a line break.
    Multiline,
    /// No item has the given one-based index.
    NoSuchItem(usize),
    /// The item at the given index no longer has the expected text.
    Changed,
}

impl fmt::Display for MemoryError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingHeading(section) => write!(
                formatter,
                "MEMORY.md에 '{}' 제목이 없습니다.",
                section.heading()
            ),
            Self::DuplicateHeading(section) => write!(
                formatter,
                "MEMORY.md에 '{}' 제목이 중복되어 있습니다.",
                section.heading()
            ),
            Self::TooLong { limit } => {
                write!(formatter, "메모리 글자 수가 {limit}자 제한을 넘습니다.")
            }
            Self::EmptyLine => formatter.write_str("메모리 항목에 내용을 입력하세요."),
            Self::Multiline => formatter.write_str("메모리 항목은 한 줄로 입력하세요."),
            Self::NoSuchItem(index) => write!(formatter, "메모리에 {index}번 항목이 없습니다."),
            Self::Changed => {
                formatter.write_str("제안 이후 대상 메모리 항목의 내용이 바뀌었습니다.")
            }
        }
    }
}

impl std::error::Error for MemoryError {}

/// A one-line memory edit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum MemoryOp {
    /// Insert an item after existing entries and text in the section.
    Add {
        /// Section to edit.
        section: Section,
        /// New item text without the list marker.
        text: String,
    },
    /// Change an item only if its current text matches.
    Replace {
        /// Section to edit.
        section: Section,
        /// One-based item number.
        index: usize,
        /// Original item text without the list marker.
        expected: String,
        /// New item text without the list marker.
        text: String,
    },
    /// Delete an item only if its current text matches.
    Remove {
        /// Section to edit.
        section: Section,
        /// One-based item number.
        index: usize,
        /// Original item text without the list marker.
        expected: String,
    },
}

/// A work entry that should be written to a monthly archive.
#[derive(Debug, PartialEq, Eq)]
pub struct Archived {
    /// The entry's month in YYYY-MM form.
    pub month: String,
    /// The original entry, including the list marker and excluding the line ending.
    pub line: String,
}

#[cfg(test)]
mod tests {
    use std::fmt::Write as _;

    use super::{MemoryError, MemoryOp, Section, fit_line, parse};

    const HEADINGS: &str = "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n";

    fn add(section: Section, text: &str) -> MemoryOp {
        MemoryOp::Add {
            section,
            text: text.into(),
        }
    }

    fn log_lines(count: usize) -> String {
        let mut lines = String::new();
        for minute in 0..count {
            writeln!(lines, "- 2027-01-01 01:{minute:02} log {minute}").unwrap();
        }
        lines
    }

    #[test]
    fn empty_text_parses_to_three_headings() {
        assert_eq!(parse("").unwrap().render(), HEADINGS);
    }

    #[test]
    fn missing_or_duplicate_heading_is_error() {
        assert_eq!(
            parse("# 업무 선호도\n# 작업 기록").unwrap_err(),
            MemoryError::MissingHeading(Section::Process)
        );
        assert_eq!(
            parse(&format!("{HEADINGS}# 업무 프로세스")).unwrap_err(),
            MemoryError::DuplicateHeading(Section::Process)
        );
    }

    #[test]
    fn edits_preserve_foreign_lines() {
        let original = "Preface\r\n\r\n# 업무 선호도\r\n- old\r\n  - nested\n\t\r\n# 업무 프로세스\n## Notes\nParagraph\n\n# 작업 기록\nLog notes\n\n";
        let mut doc = parse(original).unwrap();
        assert_eq!(doc.render(), original);
        doc.apply(&add(Section::Pref, "new")).unwrap();
        assert_eq!(doc.items(Section::Pref), ["old", "new"]);
        assert_eq!(doc.append_log("2026-12-10 14:02", "done"), []);
        assert_eq!(
            doc.render(),
            original
                .replace("  - nested\n", "  - nested\n- new\n")
                .replace("Log notes\n", "Log notes\n- 2026-12-10 14:02 done\n")
        );
        let no_final_break = "# 업무 선호도\n# 업무 프로세스\n# 작업 기록\nText";
        assert_eq!(parse(no_final_break).unwrap().render(), no_final_break);
    }

    #[test]
    fn log_keeps_last_30_and_archives_oldest() {
        let mut doc = parse(&format!("{HEADINGS}{}", log_lines(30))).unwrap();
        let archived = doc.append_log("2027-01-01 02:00", "x");
        assert_eq!(archived.len(), 1);
        assert_eq!(archived[0].line, "- 2027-01-01 01:00 log 0");
        assert_eq!(doc.items(Section::Log).len(), 30);
    }

    #[test]
    fn rotation_splits_by_line_month() {
        let mut doc = parse(&format!(
            "{HEADINGS}- 2026-12-31 23:59 old\n- 2027-01-01 00:01 next\n{}",
            log_lines(29)
        ))
        .unwrap();
        let archived = doc.append_log("2027-01-01 02:00", "x");
        assert_eq!(
            archived
                .iter()
                .map(|row| row.month.as_str())
                .collect::<Vec<_>>(),
            ["2026-12", "2027-01"]
        );
    }

    #[test]
    fn unstamped_log_lines_are_kept_and_not_counted() {
        let manually_added =
            "- old note\r\n- 2026-02-30 23:59 bad date\n- 2026-12-01 24:00 bad time\n";
        let mut doc = parse(&format!("{HEADINGS}{manually_added}{}", log_lines(29))).unwrap();
        assert_eq!(doc.append_log("2027-01-01 02:00", "x"), []);
        assert_eq!(doc.items(Section::Log).len(), 30);
        assert!(doc.render().contains(manually_added));
    }

    #[test]
    fn rules_cap_is_2200_chars() {
        let mut doc = parse("").unwrap();
        for _ in 0..7 {
            doc.apply(&add(Section::Pref, &"가".repeat(300))).unwrap();
        }
        doc.apply(&add(Section::Process, &"나".repeat(100)))
            .unwrap();
        assert_eq!(doc.rule_chars(), 2200);
        let before = doc.render();
        assert_eq!(
            doc.apply(&add(Section::Process, "다")),
            Err(MemoryError::TooLong { limit: 2200 })
        );
        assert_eq!(doc.render(), before);
    }

    #[test]
    fn replace_and_remove_check_expected_text() {
        let mut doc = parse("# 업무 선호도\n- old\n# 업무 프로세스\n# 작업 기록\n").unwrap();
        let replace = |expected: &str| MemoryOp::Replace {
            section: Section::Pref,
            index: 1,
            expected: expected.into(),
            text: "new".into(),
        };
        let remove = |index, expected: &str| MemoryOp::Remove {
            section: Section::Pref,
            index,
            expected: expected.into(),
        };
        assert_eq!(doc.apply(&replace("changed")), Err(MemoryError::Changed));
        assert_eq!(doc.apply(&remove(1, "changed")), Err(MemoryError::Changed));
        assert_eq!(
            doc.apply(&remove(2, "old")),
            Err(MemoryError::NoSuchItem(2))
        );
        doc.apply(&replace("old")).unwrap();
        doc.apply(&remove(1, "new")).unwrap();
        assert_eq!(doc.items(Section::Pref), Vec::<&str>::new());
    }

    #[test]
    fn multiline_or_long_command_text_is_rejected() {
        let mut doc = parse("").unwrap();
        for text in ["a\nb", "a\rb"] {
            assert_eq!(
                doc.apply(&add(Section::Pref, text)),
                Err(MemoryError::Multiline)
            );
        }
        assert_eq!(
            doc.apply(&add(Section::Pref, &"가".repeat(301))),
            Err(MemoryError::TooLong { limit: 300 })
        );
        assert_eq!(
            doc.apply(&add(Section::Pref, " \t")),
            Err(MemoryError::EmptyLine)
        );
        assert_eq!(doc.render(), HEADINGS);
    }

    #[test]
    fn auto_line_truncates_on_char_boundary() {
        assert_eq!(fit_line(&"가".repeat(400)), "가".repeat(300));
        assert_eq!(fit_line("a\r\nb\nc\rd"), "a b c d");
    }
}
