use super::parse::{line_content, log_month};
use super::{
    Archived, LINE_LIMIT, LOG_KEEP, MemoryDoc, MemoryError, MemoryOp, RULE_LIMIT, Section,
};

/// Folds line breaks to spaces and truncates an automatic entry to the character limit.
pub fn fit_line(text: &str) -> String {
    text.replace("\r\n", "\n")
        .chars()
        .map(|ch| if matches!(ch, '\r' | '\n') { ' ' } else { ch })
        .take(LINE_LIMIT)
        .collect()
}

/// Checks that an item body is nonempty, fits the character limit, and has no line break.
///
/// # Errors
///
/// Returns the validation error when the body cannot be stored.
pub fn validate_line(text: &str) -> Result<usize, MemoryError> {
    if text.contains(['\r', '\n']) {
        return Err(MemoryError::Multiline);
    }
    if text.trim().is_empty() {
        return Err(MemoryError::EmptyLine);
    }
    let size = text.chars().count();
    if size > LINE_LIMIT {
        return Err(MemoryError::TooLong { limit: LINE_LIMIT });
    }
    Ok(size)
}

impl MemoryDoc {
    /// Appends a stamped work entry and returns the oldest excess entries in document order.
    ///
    /// Supply a local timestamp in YYYY-MM-DD HH:MM format. The caller validates command text
    /// or prepares automatic text with [`fit_line`].
    pub fn append_log(&mut self, stamp: &str, text: &str) -> Vec<Archived> {
        self.insert(Section::Log, &format!("{stamp} {text}"));
        let overflow = self
            .numbered_items(Section::Log)
            .count()
            .saturating_sub(LOG_KEEP);
        let outgoing: Vec<_> = self
            .numbered_items(Section::Log)
            .take(overflow)
            .filter_map(|(index, text)| Some((index, log_month(text)?.to_owned())))
            .collect();
        let mut archived = Vec::with_capacity(outgoing.len());
        for (index, month) in outgoing.into_iter().rev() {
            let line = self.remove(index);
            archived.push(Archived {
                month,
                line: line_content(&line).to_owned(),
            });
        }
        archived.reverse();
        archived
    }

    /// Applies a one-line edit, checking its precondition and the applicable character limits.
    ///
    /// # Errors
    ///
    /// Returns an error and leaves the document unchanged if new text is invalid, a limit
    /// is exceeded, or the specified item is absent or has changed.
    pub fn apply(&mut self, op: &MemoryOp) -> Result<(), MemoryError> {
        match op {
            MemoryOp::Add { section, text } => {
                self.validate_text(*section, text, 0)?;
                self.insert(*section, text);
            }
            MemoryOp::Replace {
                section,
                index,
                expected,
                text,
            } => {
                let line = self.resolve(*section, *index, expected)?;
                self.validate_text(*section, text, expected.chars().count())?;
                let entry = self
                    .lines
                    .get_mut(line)
                    .ok_or(MemoryError::NoSuchItem(*index))?;
                let ending = entry.strip_prefix(line_content(entry)).unwrap_or_default();
                *entry = format!("- {text}{ending}");
            }
            MemoryOp::Remove {
                section,
                index,
                expected,
            } => {
                let line = self.resolve(*section, *index, expected)?;
                drop(self.remove(line));
            }
        }
        Ok(())
    }

    fn validate_text(
        &self,
        section: Section,
        text: &str,
        replaced: usize,
    ) -> Result<(), MemoryError> {
        let size = validate_line(text)?;
        if section != Section::Log && self.rule_chars().saturating_sub(replaced) + size > RULE_LIMIT
        {
            return Err(MemoryError::TooLong { limit: RULE_LIMIT });
        }
        Ok(())
    }

    fn resolve(
        &self,
        section: Section,
        index: usize,
        expected: &str,
    ) -> Result<usize, MemoryError> {
        let (line, current) = index
            .checked_sub(1)
            .and_then(|offset| self.numbered_items(section).nth(offset))
            .ok_or(MemoryError::NoSuchItem(index))?;
        if current != expected {
            return Err(MemoryError::Changed);
        }
        Ok(line)
    }

    fn insert(&mut self, section: Section, text: &str) {
        let range = self.section_lines(section);
        let at = range
            .clone()
            .rev()
            .find(|&index| {
                self.lines
                    .get(index)
                    .is_some_and(|line| !line_content(line).trim().is_empty())
            })
            .map_or(range.start, |index| index + 1);
        let ending = self
            .lines
            .get_mut(at.saturating_sub(1))
            .map_or("\n", |line| {
                if line.ends_with("\r\n") {
                    return "\r\n";
                }
                if !line.ends_with('\n') {
                    line.push('\n');
                }
                "\n"
            });
        self.lines.insert(at, format!("- {text}{ending}"));
        for (_, index) in &mut self.headings {
            *index += usize::from(*index >= at);
        }
    }

    fn remove(&mut self, at: usize) -> String {
        let line = self.lines.remove(at);
        for (_, index) in &mut self.headings {
            *index -= usize::from(*index > at);
        }
        line
    }
}
