//! Hover Markdown made into short plain lines for a popover.
//!
//! Code blocks keep their text and draw in the code font; other lines lose the
//! Markdown marks that would show as noise (headings, bold, backticks, link
//! targets, escapes). The popover is capped so a huge doc comment stays small.

/// Lines a popover shows.
pub(crate) const MAX_LINES: usize = 40;
/// Characters a line shows before `…`.
const MAX_LINE_CHARS: usize = 240;

/// One line of a popover.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Line {
    pub(crate) text: String,
    /// Whether the line is code and draws in the code font.
    pub(crate) code: bool,
}

/// Turns hover Markdown into at most [`MAX_LINES`] lines without blank runs.
pub(crate) fn lines(markdown: &str) -> Vec<Line> {
    let mut out: Vec<Line> = Vec::new();
    let mut in_code = false;
    for raw in markdown.lines() {
        let trimmed = raw.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_code = !in_code;
            continue;
        }
        let line = if in_code {
            Line {
                text: cap(raw.trim_end()),
                code: true,
            }
        } else if is_rule(trimmed) {
            Line {
                text: String::new(),
                code: false,
            }
        } else {
            Line {
                text: cap(&plain(trimmed)),
                code: false,
            }
        };
        let blank = line.text.trim().is_empty();
        if blank && out.last().is_none_or(|last| last.text.trim().is_empty()) {
            continue;
        }
        out.push(line);
        if out.len() > MAX_LINES {
            break;
        }
    }
    while out.last().is_some_and(|last| last.text.trim().is_empty()) {
        drop(out.pop());
    }
    if out.len() > MAX_LINES {
        out.truncate(MAX_LINES);
        if let Some(last) = out.last_mut() {
            last.text.push('…');
        }
    }
    out
}

fn is_rule(line: &str) -> bool {
    let line = line.trim_end();
    line.len() >= 3 && (line.chars().all(|ch| ch == '-') || line.chars().all(|ch| ch == '*'))
}

/// Drops Markdown marks from one prose line.
fn plain(line: &str) -> String {
    let line = line.trim_start_matches('#').trim_start();
    let line = line.strip_prefix("> ").unwrap_or(line);
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(ch) = chars.next() {
        match ch {
            '\\' if chars.peek().is_some_and(char::is_ascii_punctuation) => {
                out.extend(chars.next());
            }
            '`' | '[' => {}
            // Only `**`: doubled underscores are common in names such as `__init__`.
            '*' if chars.peek() == Some(&'*') => {
                let _double = chars.next();
            }
            // A link keeps its words and drops its target.
            ']' if chars.peek() == Some(&'(') => skip_past(&mut chars, ')'),
            other => out.push(other),
        }
    }
    out
}

/// Drops characters up to and including `end`.
fn skip_past(chars: &mut impl Iterator<Item = char>, end: char) {
    for skipped in chars.by_ref() {
        if skipped == end {
            return;
        }
    }
}

fn cap(text: &str) -> String {
    match text.char_indices().nth(MAX_LINE_CHARS) {
        Some((at, _)) => {
            let mut short = text.get(..at).unwrap_or_default().to_owned();
            short.push('…');
            short
        }
        None => text.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn texts(markdown: &str) -> Vec<(String, bool)> {
        lines(markdown)
            .into_iter()
            .map(|line| (line.text, line.code))
            .collect()
    }

    #[test]
    fn 코드_블록은_그대로_두고_글의_표시는_걷어낸다() {
        let markdown = "```rust\nfn 더하기(a: i32) -> i32\n```\n\n---\n\n# 제목\n**굵게** `코드` [링크](https://x) \\*별\\*\n\n\n끝";
        assert_eq!(
            texts(markdown),
            [
                ("fn 더하기(a: i32) -> i32".to_owned(), true),
                (String::new(), false),
                ("제목".to_owned(), false),
                ("굵게 코드 링크 *별*".to_owned(), false),
                (String::new(), false),
                ("끝".to_owned(), false),
            ]
        );
    }

    #[test]
    fn 긴_설명은_줄과_글자_수를_자른다() {
        let many = "줄\n".repeat(100);
        let shown = lines(&many);
        assert_eq!(shown.len(), MAX_LINES);
        assert_eq!(shown.last().unwrap().text, "줄…");
        let long = "가".repeat(300);
        assert_eq!(lines(&long)[0].text.chars().count(), MAX_LINE_CHARS + 1);
        assert_eq!(lines("\n\n"), []);
    }
}
