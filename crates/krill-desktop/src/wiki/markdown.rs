//! Wiki Markdown made into lightly styled lines for reading.
//!
//! This follows the hover tidying of the editor (code blocks keep their text in
//! the code font; backticks, bold marks, and escapes go) but keeps headings,
//! list markers, and link targets, so a page reads like a page and its links can
//! be followed. Each source line becomes one block; a block wraps on screen.

use std::ops::Range;

/// Blocks a page shows; the rest of a longer page is cut.
pub const MAX_BLOCKS: usize = 2000;
/// Bytes of a page body read; the rest is cut.
pub const MAX_BYTES: usize = 256 << 10;
/// Characters one line keeps before `…`.
const MAX_LINE_CHARS: usize = 2000;
/// Spaces one tab stands for when measuring list indentation.
const TAB_WIDTH: usize = 4;

/// What a block is, which picks how it is drawn.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Kind {
    /// A heading of level 1 to 6.
    Heading(u8),
    /// A line of prose.
    Text,
    /// A list item: its nesting depth from 0 and the marker drawn before it.
    Item {
        /// Nesting depth, 0 for a top-level item.
        depth: usize,
        /// `•`, `1.`, `☐`, or `☑`.
        marker: String,
    },
    /// A quoted line.
    Quote,
    /// A line inside a fenced code block, drawn in the code font as written.
    Code,
    /// A horizontal rule.
    Rule,
    /// A gap between paragraphs; runs of blank lines become one.
    Blank,
}

/// How a run of a block's text is styled.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Style {
    /// Bold text.
    Bold,
    /// Inline code.
    Code,
    /// A link and its target as written.
    Link(String),
}

/// A styled run: a byte range of the block's text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Mark {
    /// Byte range in [`Block::text`].
    pub range: Range<usize>,
    /// The style of the run.
    pub style: Style,
}

/// One drawn line of a page.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Block {
    /// What the line is.
    pub kind: Kind,
    /// The words shown, with Markdown marks removed.
    pub text: String,
    /// Styled runs; they may nest (a link inside bold) but never cross.
    pub marks: Vec<Mark>,
}

/// A page made into blocks.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Doc {
    /// The blocks in page order.
    pub blocks: Vec<Block>,
    /// Whether the page was longer than [`MAX_BLOCKS`] or [`MAX_BYTES`] and was cut.
    pub cut: bool,
}

/// Makes `body` into at most [`MAX_BLOCKS`] blocks without leading, trailing, or doubled gaps.
#[must_use]
pub fn parse(body: &str) -> Doc {
    let (body, mut cut) = clip(body);
    let mut blocks: Vec<Block> = Vec::new();
    let mut in_code = false;
    for raw in body.lines() {
        let trimmed = raw.trim_start();
        if trimmed.starts_with("```") || trimmed.starts_with("~~~") {
            in_code = !in_code;
            continue;
        }
        let block = if in_code {
            plain(Kind::Code, cap(raw.trim_end()))
        } else {
            prose(raw)
        };
        if block.kind == Kind::Blank && blocks.last().is_none_or(|last| last.kind == Kind::Blank) {
            continue;
        }
        if blocks.len() == MAX_BLOCKS {
            cut = true;
            break;
        }
        blocks.push(block);
    }
    while blocks.last().is_some_and(|last| last.kind == Kind::Blank) {
        drop(blocks.pop());
    }
    Doc { blocks, cut }
}

/// The first [`MAX_BYTES`] of `body`, cut at a character boundary, and whether it was cut.
fn clip(body: &str) -> (&str, bool) {
    if body.len() <= MAX_BYTES {
        return (body, false);
    }
    let mut end = MAX_BYTES;
    while !body.is_char_boundary(end) {
        end -= 1;
    }
    (body.get(..end).unwrap_or_default(), true)
}

fn plain(kind: Kind, text: String) -> Block {
    Block {
        kind,
        text,
        marks: Vec::new(),
    }
}

/// Reads one line outside a code block.
fn prose(raw: &str) -> Block {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return plain(Kind::Blank, String::new());
    }
    if is_rule(trimmed) {
        return plain(Kind::Rule, String::new());
    }
    let (kind, rest) = line_kind(raw);
    let mut text = String::new();
    let mut marks = Vec::new();
    inline(&cap(rest), &mut text, &mut marks);
    Block { kind, text, marks }
}

/// The kind of a prose line and the text after its marker.
fn line_kind(raw: &str) -> (Kind, &str) {
    let trimmed = raw.trim_start();
    if let Some(level) = heading_level(trimmed) {
        let text = trimmed.get(usize::from(level)..).unwrap_or_default();
        return (
            Kind::Heading(level),
            text.trim().trim_end_matches('#').trim_end(),
        );
    }
    if let Some(rest) = trimmed.strip_prefix('>') {
        let rest = rest.trim_start_matches(['>', ' ']);
        return (Kind::Quote, rest);
    }
    if let Some((marker, rest)) = list_marker(trimmed) {
        let depth = indent_width(raw) / 2;
        return (Kind::Item { depth, marker }, rest);
    }
    (Kind::Text, trimmed)
}

/// The level of an ATX heading (`#` to `######` and a space), if `line` is one.
fn heading_level(line: &str) -> Option<u8> {
    let hashes = line.chars().take_while(|&ch| ch == '#').count();
    let after = line.get(hashes..)?;
    let level = u8::try_from(hashes)
        .ok()
        .filter(|level| (1..=6).contains(level))?;
    (after.is_empty() || after.starts_with(' ')).then_some(level)
}

/// The marker drawn for a list item and the text after it, if `line` is an item.
fn list_marker(line: &str) -> Option<(String, &str)> {
    let bullet = ["- ", "* ", "+ "]
        .iter()
        .find_map(|marker| line.strip_prefix(marker));
    if let Some(rest) = bullet {
        let task = [("[ ] ", "☐"), ("[x] ", "☑"), ("[X] ", "☑")]
            .iter()
            .find_map(|(box_mark, shown)| rest.strip_prefix(box_mark).map(|rest| (*shown, rest)));
        let (marker, rest) = task.unwrap_or(("•", rest));
        return Some((marker.to_owned(), rest));
    }
    let digits = line.chars().take_while(char::is_ascii_digit).count();
    if digits == 0 || digits > 9 {
        return None;
    }
    let number = line.get(..digits)?;
    let rest = line.get(digits..)?;
    let rest = rest
        .strip_prefix(". ")
        .or_else(|| rest.strip_prefix(") "))?;
    Some((format!("{number}."), rest))
}

/// Leading whitespace width of `line`, a tab counting as [`TAB_WIDTH`] spaces.
fn indent_width(line: &str) -> usize {
    line.chars()
        .take_while(|ch| *ch == ' ' || *ch == '\t')
        .map(|ch| if ch == '\t' { TAB_WIDTH } else { 1 })
        .sum()
}

fn is_rule(line: &str) -> bool {
    let compact: String = line.chars().filter(|ch| !ch.is_whitespace()).collect();
    compact.len() >= 3
        && ['-', '*', '_']
            .iter()
            .any(|&mark| compact.chars().all(|ch| ch == mark))
}

/// Appends the words of `source` to `out`, recording bold, code, and link runs in `marks`.
fn inline(source: &str, out: &mut String, marks: &mut Vec<Mark>) {
    let mut rest = source;
    while let Some(ch) = rest.chars().next() {
        rest = match ch {
            '\\' => escaped(rest, out),
            '`' => code_span(rest, out, marks),
            '*' if rest.starts_with("**") => bold(rest, out, marks),
            '!' if rest.starts_with("![") => image(rest, out),
            '[' => link(rest, out, marks),
            '<' => autolink(rest, out, marks),
            'h' if starts_web(rest) && at_word_start(out) => bare_url(rest, out, marks),
            other => {
                out.push(other);
                rest.get(other.len_utf8()..).unwrap_or_default()
            }
        };
    }
}

/// `\` and a punctuation mark: the mark as a literal.
fn escaped<'a>(rest: &'a str, out: &mut String) -> &'a str {
    let after = rest.get(1..).unwrap_or_default();
    match after.chars().next() {
        Some(next) if next.is_ascii_punctuation() => {
            out.push(next);
            after.get(next.len_utf8()..).unwrap_or_default()
        }
        _ => {
            out.push('\\');
            after
        }
    }
}

/// `` `code` ``: the code without its backticks; a lone backtick is kept.
fn code_span<'a>(rest: &'a str, out: &mut String, marks: &mut Vec<Mark>) -> &'a str {
    let ticks = rest.chars().take_while(|&ch| ch == '`').count();
    let fence = rest.get(..ticks).unwrap_or_default();
    let after = rest.get(ticks..).unwrap_or_default();
    let Some(end) = after.find(fence) else {
        out.push_str(fence);
        return after;
    };
    let code = after.get(..end).unwrap_or_default();
    let start = out.len();
    out.push_str(code);
    push_mark(marks, start..out.len(), Style::Code);
    after.get(end + ticks..).unwrap_or_default()
}

/// `**bold**`: the inner words in bold; an unclosed `**` is dropped.
fn bold<'a>(rest: &'a str, out: &mut String, marks: &mut Vec<Mark>) -> &'a str {
    let after = rest.get(2..).unwrap_or_default();
    let Some(end) = after.find("**") else {
        return after;
    };
    let start = out.len();
    inline(after.get(..end).unwrap_or_default(), out, marks);
    push_mark(marks, start..out.len(), Style::Bold);
    after.get(end + 2..).unwrap_or_default()
}

/// `![alt](src)`: only the alt words; images are not drawn.
fn image<'a>(rest: &'a str, out: &mut String) -> &'a str {
    let after = rest.get(1..).unwrap_or_default();
    if let Some((label, _, remaining)) = bracketed(after) {
        out.push_str(label);
        remaining
    } else {
        out.push('!');
        after
    }
}

/// `[words](target)`: the words, marked as a link to the target.
fn link<'a>(rest: &'a str, out: &mut String, marks: &mut Vec<Mark>) -> &'a str {
    let Some((label, target, remaining)) = bracketed(rest) else {
        out.push('[');
        return rest.get(1..).unwrap_or_default();
    };
    let start = out.len();
    inline(label, out, marks);
    if out.len() == start {
        out.push_str(target);
    }
    push_mark(marks, start..out.len(), Style::Link(target.to_owned()));
    remaining
}

/// Splits `[label](target)rest` at the start of `text`.
fn bracketed(text: &str) -> Option<(&str, &str, &str)> {
    let inner = text.strip_prefix('[')?;
    let close = inner.find("](")?;
    let label = inner.get(..close)?;
    let after = inner.get(close + 2..)?;
    let end = after.find(')')?;
    let target = after.get(..end)?.trim();
    // A title after the target, as in `[a](b "title")`, is not part of the target.
    let target = target.split_once(' ').map_or(target, |(target, _)| target);
    Some((
        label,
        target.trim_matches(['<', '>']),
        after.get(end + 1..)?,
    ))
}

/// `<https://…>`: the address as a link; any other `<` is kept.
fn autolink<'a>(rest: &'a str, out: &mut String, marks: &mut Vec<Mark>) -> &'a str {
    let after = rest.get(1..).unwrap_or_default();
    let target = after
        .find('>')
        .and_then(|end| after.get(..end).map(|target| (end, target)))
        .filter(|(_, target)| starts_web(target) && !target.contains(char::is_whitespace));
    let Some((end, target)) = target else {
        out.push('<');
        return after;
    };
    let start = out.len();
    out.push_str(target);
    push_mark(marks, start..out.len(), Style::Link(target.to_owned()));
    after.get(end + 1..).unwrap_or_default()
}

/// A bare `http(s)://` address up to the next space, without closing punctuation.
fn bare_url<'a>(rest: &'a str, out: &mut String, marks: &mut Vec<Mark>) -> &'a str {
    let end = rest.find(char::is_whitespace).unwrap_or(rest.len());
    let word = rest.get(..end).unwrap_or_default();
    let url = word.trim_end_matches(['.', ',', ';', ':', '!', '?', ')', '"', '\'']);
    let start = out.len();
    out.push_str(url);
    push_mark(marks, start..out.len(), Style::Link(url.to_owned()));
    rest.get(url.len()..).unwrap_or_default()
}

fn starts_web(text: &str) -> bool {
    text.starts_with("https://") || text.starts_with("http://")
}

fn at_word_start(out: &str) -> bool {
    out.chars()
        .next_back()
        .is_none_or(|last| last.is_whitespace() || "([\"'".contains(last))
}

fn push_mark(marks: &mut Vec<Mark>, range: Range<usize>, style: Style) {
    if !range.is_empty() {
        marks.push(Mark { range, style });
    }
}

/// Cuts `text` after [`MAX_LINE_CHARS`] characters, marking the cut with `…`.
fn cap(text: &str) -> String {
    match text.char_indices().nth(MAX_LINE_CHARS) {
        Some((at, _)) => format!("{}…", text.get(..at).unwrap_or_default()),
        None => text.to_owned(),
    }
}

/// The styles that apply on one stretch of a block's text.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Styles {
    /// Inside a bold run.
    pub bold: bool,
    /// Inside a code run.
    pub code: bool,
    /// Index into the block's marks of the innermost link, if inside one.
    pub link: Option<usize>,
}

/// Splits `block` into stretches that do not overlap, each with the styles covering it.
///
/// Drawing needs runs that do not overlap, while marks nest; stretches without
/// any style are left out.
#[must_use]
pub fn stretches(block: &Block) -> Vec<(Range<usize>, Styles)> {
    let mut cuts: Vec<usize> = block
        .marks
        .iter()
        .flat_map(|mark| [mark.range.start, mark.range.end])
        .collect();
    cuts.sort_unstable();
    cuts.dedup();
    cuts.windows(2)
        .filter_map(|pair| {
            let (&start, &end) = (pair.first()?, pair.get(1)?);
            let mut styles = Styles::default();
            for (index, mark) in block.marks.iter().enumerate() {
                if mark.range.start <= start && end <= mark.range.end {
                    match mark.style {
                        Style::Bold => styles.bold = true,
                        Style::Code => styles.code = true,
                        Style::Link(_) => styles.link = Some(index),
                    }
                }
            }
            (styles != Styles::default()).then_some((start..end, styles))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn kinds(body: &str) -> Vec<(Kind, String)> {
        parse(body)
            .blocks
            .into_iter()
            .map(|block| (block.kind, block.text))
            .collect()
    }

    #[test]
    fn 줄_종류를_가린다() {
        let body = "\n# 제목 #\n본문\n\n\n- 하나\n  * 둘\n3. 셋\n- [x] 끝냄\n> 인용\n---\n```rust\nlet a = 1;\n```\n#해시태그";
        assert_eq!(
            kinds(body),
            [
                (Kind::Heading(1), "제목".to_owned()),
                (Kind::Text, "본문".to_owned()),
                (Kind::Blank, String::new()),
                (
                    Kind::Item {
                        depth: 0,
                        marker: "•".to_owned()
                    },
                    "하나".to_owned()
                ),
                (
                    Kind::Item {
                        depth: 1,
                        marker: "•".to_owned()
                    },
                    "둘".to_owned()
                ),
                (
                    Kind::Item {
                        depth: 0,
                        marker: "3.".to_owned()
                    },
                    "셋".to_owned()
                ),
                (
                    Kind::Item {
                        depth: 0,
                        marker: "☑".to_owned()
                    },
                    "끝냄".to_owned()
                ),
                (Kind::Quote, "인용".to_owned()),
                (Kind::Rule, String::new()),
                (Kind::Code, "let a = 1;".to_owned()),
                (Kind::Text, "#해시태그".to_owned()),
            ]
        );
    }

    #[test]
    fn 글_안의_표시를_걷고_범위를_남긴다() {
        let doc = parse("**굵게** `코드` [링크](pages/a.md \"제목\") \\*별\\* ![그림](x.png)");
        let block = &doc.blocks[0];
        assert_eq!(block.text, "굵게 코드 링크 *별* 그림");
        let marked: Vec<(&str, &Style)> = block
            .marks
            .iter()
            .map(|mark| (&block.text[mark.range.clone()], &mark.style))
            .collect();
        assert_eq!(
            marked,
            [
                ("굵게", &Style::Bold),
                ("코드", &Style::Code),
                ("링크", &Style::Link("pages/a.md".to_owned())),
            ]
        );
    }

    #[test]
    fn 주소는_링크가_되고_닫히지_않은_표시는_글로_남는다() {
        let doc = parse("보기: https://example.com/a. 와 <http://x.org> [미완 `틱");
        let block = &doc.blocks[0];
        assert_eq!(
            block.text,
            "보기: https://example.com/a. 와 http://x.org [미완 `틱"
        );
        let targets: Vec<&Style> = block.marks.iter().map(|mark| &mark.style).collect();
        assert_eq!(
            targets,
            [
                &Style::Link("https://example.com/a".to_owned()),
                &Style::Link("http://x.org".to_owned()),
            ]
        );
        // A label-less link shows its target.
        assert_eq!(parse("[](pages/b.md)").blocks[0].text, "pages/b.md");
    }

    #[test]
    fn 겹친_표시는_겹치지_않는_구간으로_나눈다() {
        let block = &parse("**굵은 [링크](a.md) 끝**").blocks[0];
        assert_eq!(block.text, "굵은 링크 끝");
        let stretches = stretches(block);
        let shown: Vec<(&str, bool, bool)> = stretches
            .iter()
            .map(|(range, styles)| {
                (
                    &block.text[range.clone()],
                    styles.bold,
                    styles.link.is_some(),
                )
            })
            .collect();
        assert_eq!(
            shown,
            [
                ("굵은 ", true, false),
                ("링크", true, true),
                (" 끝", true, false)
            ]
        );
    }

    #[test]
    fn 긴_페이지와_긴_줄은_자른다() {
        let many = "줄\n".repeat(MAX_BLOCKS + 10);
        let doc = parse(&many);
        assert_eq!(doc.blocks.len(), MAX_BLOCKS);
        assert!(doc.cut);
        let long = "가".repeat(MAX_LINE_CHARS + 5);
        let doc = parse(&long);
        assert_eq!(doc.blocks[0].text.chars().count(), MAX_LINE_CHARS + 1);
        assert!(!doc.cut);
        let huge = "가".repeat(MAX_BYTES);
        let doc = parse(&huge);
        assert!(doc.cut);
        assert_eq!(parse("\n\n").blocks, []);
    }
}
