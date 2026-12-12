use std::fs::File;
use std::io::{self, Read};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use grep_matcher::{LineTerminator, Match, Matcher};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use krill_protocol::editor::SearchHit;
use krill_protocol::text::{LineIndex, byte_to_utf16};

use super::{
    BATCH_HITS, BATCH_INTERVAL, MAX_HITS, PREVIEW_CHARS, SKIP_FILE_BYTES, SearchError, TextQuery,
    is_file, walk,
};

/// Flags reported when the search ends.
#[derive(Debug)]
pub struct TextEnd {
    /// At least one extra hit was omitted at the limit.
    pub truncated: bool,
    /// Whether a filesystem or ignore-rule error prevented full coverage.
    pub incomplete: bool,
    /// The cancel flag was set or the result sink stopped accepting batches.
    pub cancelled: bool,
}

/// Check that a search has valid filters and a compilable expression.
///
/// # Errors
/// Returns an error on an invalid expression, filters, or search root.
pub fn validate(query: &TextQuery) -> Result<(), SearchError> {
    let _matcher = matcher(query)?;
    let _walk = walk(&query.root, &query.include, &query.exclude)?;
    Ok(())
}

/// Find text matches and send them in bounded batches until the search ends.
///
/// # Errors
/// Returns an error for an invalid search or a failed initialization.
pub fn text(
    query: &TextQuery,
    cancel: &AtomicBool,
    sink: &mut dyn FnMut(Vec<SearchHit>) -> bool,
) -> Result<TextEnd, SearchError> {
    let matcher = matcher(query)?;
    let mut searcher = SearcherBuilder::new()
        .line_number(true)
        .multi_line(true)
        .line_terminator(LineTerminator::crlf())
        .bom_sniffing(false)
        .binary_detection(BinaryDetection::quit(0))
        .build();
    let mut batch = Batch::new(cancel, sink);
    let mut incomplete = false;
    for entry in walk(&query.root, &query.include, &query.exclude)? {
        if !batch.running() {
            break;
        }
        let Ok(entry) = entry else {
            incomplete = true;
            continue;
        };
        incomplete |= entry.error().is_some();
        if is_file(&entry) {
            incomplete |= scan(&mut searcher, &matcher, entry.path(), &mut batch).is_err();
            batch.maybe_flush();
        }
    }
    if !batch.cancelled() {
        batch.flush();
    }
    Ok(TextEnd {
        truncated: batch.truncated,
        incomplete,
        cancelled: batch.cancelled(),
    })
}

fn matcher(query: &TextQuery) -> Result<RegexMatcher, SearchError> {
    if query.query.is_empty() {
        return Err(SearchError::Invalid("search query is empty".into()));
    }
    RegexMatcherBuilder::new()
        .case_insensitive(!query.case)
        .multi_line(true)
        .crlf(true)
        .line_terminator(None)
        .word(query.word)
        .fixed_strings(!query.regex)
        .build(&query.query)
        .map_err(|error| SearchError::Invalid(error.to_string()))
}

fn scan(
    searcher: &mut Searcher,
    matcher: &RegexMatcher,
    path: &Path,
    batch: &mut Batch<'_>,
) -> io::Result<()> {
    if path.metadata()?.len() > SKIP_FILE_BYTES {
        return Ok(());
    }
    let mut bytes = Vec::new();
    let size = File::open(path)?
        .take(SKIP_FILE_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if size as u64 > SKIP_FILE_BYTES || bytes.contains(&0) {
        return Ok(());
    }
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return Ok(());
    };
    let path = path
        .to_str()
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "search path is not UTF-8"))?;
    let index = LineIndex::new(text);
    searcher.search_slice(
        matcher,
        &bytes,
        Matches {
            matcher,
            path,
            text,
            index: &index,
            batch,
        },
    )
}

struct Matches<'a, 'b> {
    matcher: &'a RegexMatcher,
    path: &'a str,
    text: &'a str,
    index: &'a LineIndex,
    batch: &'a mut Batch<'b>,
}

impl Sink for Matches<'_, '_> {
    type Error = io::Error;

    fn matched(&mut self, _searcher: &Searcher, group: &SinkMatch<'_>) -> io::Result<bool> {
        let offset = usize::try_from(group.absolute_byte_offset()).map_err(io::Error::other)?;
        let range = group.bytes_range_in_buffer();
        let mut running = self.batch.running();
        self.matcher
            .find_iter_at(group.buffer(), range.start, |hit| {
                if !running
                    || hit.start() > range.end
                    || (hit.start() == range.end && range.end < group.buffer().len())
                {
                    return false;
                }
                let start = offset + hit.start() - range.start;
                let end = offset + hit.end().min(range.end) - range.start;
                let hit = make_hit(self.path, self.text, self.index, Match::new(start, end));
                running = hit.is_none_or(|hit| self.batch.push(hit));
                running
            })
            .map_err(io::Error::other)?;
        Ok(running)
    }
}

fn make_hit(path: &str, text: &str, index: &LineIndex, hit: Match) -> Option<SearchHit> {
    let position = index.position(text, hit.start());
    let span = index.line_span(text, position.line)?;
    let line = text.get(span.clone())?;
    let start = hit.start().saturating_sub(span.start).min(line.len());
    let end = hit.end().saturating_sub(span.start).min(line.len());
    Some(SearchHit {
        path: path.into(),
        line: position.line,
        character: position.character,
        end_character: byte_to_utf16(line, end),
        preview: preview(line, start),
    })
}

fn preview(line: &str, start: usize) -> String {
    let before = line
        .get(..line.floor_char_boundary(start))
        .unwrap_or_default();
    let offset = before
        .char_indices()
        .rev()
        .nth(39)
        .map_or(0, |(offset, _)| offset);
    line.get(offset..)
        .unwrap_or_default()
        .chars()
        .take(PREVIEW_CHARS)
        .collect()
}

struct Batch<'a> {
    cancel: &'a AtomicBool,
    sink: &'a mut dyn FnMut(Vec<SearchHit>) -> bool,
    hits: Vec<SearchHit>,
    total: usize,
    last_sent: Instant,
    truncated: bool,
    blocked: bool,
}

impl<'a> Batch<'a> {
    fn new(cancel: &'a AtomicBool, sink: &'a mut dyn FnMut(Vec<SearchHit>) -> bool) -> Self {
        Self {
            cancel,
            sink,
            hits: Vec::new(),
            total: 0,
            last_sent: Instant::now(),
            truncated: false,
            blocked: false,
        }
    }

    fn cancelled(&self) -> bool {
        self.blocked || self.cancel.load(Ordering::Acquire)
    }

    fn running(&self) -> bool {
        !self.truncated && !self.cancelled()
    }

    fn push(&mut self, hit: SearchHit) -> bool {
        if self.cancelled() {
            return false;
        }
        if self.total == MAX_HITS {
            self.truncated = true;
            return false;
        }
        self.total += 1;
        self.hits.push(hit);
        self.maybe_flush();
        self.running()
    }

    fn maybe_flush(&mut self) {
        if !self.cancelled()
            && (self.hits.len() == BATCH_HITS || self.last_sent.elapsed() >= BATCH_INTERVAL)
        {
            self.flush();
        }
    }

    fn flush(&mut self) {
        if !self.hits.is_empty() {
            self.blocked = !(self.sink)(std::mem::take(&mut self.hits));
            self.last_sent = Instant::now();
        }
    }
}
