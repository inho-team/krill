use std::ops::Range;

use super::{MemoryDoc, MemoryError, Section};

const EMPTY: &str = "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n";

/// Parses a memory document, preserving every line verbatim.
///
/// An empty string initializes a document with all three required headings.
///
/// # Errors
///
/// Returns the missing or duplicate heading if any required heading does not occur exactly once.
pub fn parse(text: &str) -> Result<MemoryDoc, MemoryError> {
    let text = if text.is_empty() { EMPTY } else { text };
    let lines: Vec<_> = text.split_inclusive('\n').map(str::to_owned).collect();
    let [pref, process, log] = Section::ALL;
    let mut headings = [
        find_heading(&lines, pref)?,
        find_heading(&lines, process)?,
        find_heading(&lines, log)?,
    ];
    headings.sort_unstable_by_key(|&(_, index)| index);
    Ok(MemoryDoc { lines, headings })
}

fn find_heading(lines: &[String], section: Section) -> Result<(Section, usize), MemoryError> {
    let mut matches = lines
        .iter()
        .enumerate()
        .filter(|(_, line)| line_content(line) == section.heading());
    let (index, _) = matches.next().ok_or(MemoryError::MissingHeading(section))?;
    if matches.next().is_some() {
        return Err(MemoryError::DuplicateHeading(section));
    }
    Ok((section, index))
}

pub(super) fn line_content(line: &str) -> &str {
    line.strip_suffix("\r\n")
        .or_else(|| line.strip_suffix('\n'))
        .unwrap_or(line)
}

pub(super) fn log_month(text: &str) -> Option<&str> {
    let (stamp, _) = text.split_at_checked(16)?;
    let bytes = stamp.as_bytes();
    if !text.get(16..)?.starts_with(' ')
        || !matches!(
            bytes,
            [
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'-',
                b'0'..=b'9',
                b'0'..=b'9',
                b'-',
                b'0'..=b'9',
                b'0'..=b'9',
                b' ',
                b'0'..=b'9',
                b'0'..=b'9',
                b':',
                b'0'..=b'9',
                b'0'..=b'9'
            ]
        )
    {
        return None;
    }
    let _ = jiff::civil::DateTime::strptime("%Y-%m-%d %H:%M", stamp).ok()?;
    stamp.get(..7)
}

impl MemoryDoc {
    /// Returns the complete Markdown document.
    pub fn render(&self) -> String {
        self.lines.concat()
    }

    /// Lists the bodies of numbered items in a section, in document order.
    ///
    /// Log items must start with a valid local date and time.
    pub fn items(&self, section: Section) -> Vec<&str> {
        self.numbered_items(section).map(|(_, text)| text).collect()
    }

    /// Counts Unicode scalars in the preference and process item bodies.
    pub fn rule_chars(&self) -> usize {
        [Section::Pref, Section::Process]
            .into_iter()
            .flat_map(|section| self.numbered_items(section))
            .map(|(_, text)| text.chars().count())
            .sum()
    }

    pub(super) fn section_lines(&self, section: Section) -> Range<usize> {
        let mut headings = self.headings.iter();
        for &(name, start) in headings.by_ref() {
            if name == section {
                let end = headings
                    .next()
                    .map_or(self.lines.len(), |&(_, index)| index);
                return start + 1..end;
            }
        }
        0..0
    }

    pub(super) fn numbered_items(&self, section: Section) -> impl Iterator<Item = (usize, &str)> {
        self.section_lines(section).filter_map(move |index| {
            let text = line_content(self.lines.get(index)?).strip_prefix("- ")?;
            if section == Section::Log {
                let _ = log_month(text)?;
            }
            Some((index, text))
        })
    }
}
