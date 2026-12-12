use std::fs::File;
use std::io::{self, Read};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use grep_matcher::{LineTerminator, Match, Matcher};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::{BinaryDetection, Searcher, SearcherBuilder, Sink, SinkMatch};
use krill_protocol::editor::{SearchEnd, SearchEndStatus, SearchHit, SearchSkipped};
use krill_protocol::text::{LineIndex, byte_to_utf16};

use super::{
    BATCH_HITS, BATCH_INTERVAL, MAX_HITS, PREVIEW_CHARS, SKIP_FILE_BYTES, SearchError, TEXT_BUDGET,
    TextQuery, is_file, walk,
};

mod ignored;

use ignored::Ignored;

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
) -> Result<SearchEnd, SearchError> {
    text_with_budget(query, cancel, sink, TEXT_BUDGET)
}

/// Stream text matches and report why the run stopped.
///
/// The budget is checked during traversal and between matches, so an in-flight
/// filesystem operation can run past the deadline.
///
/// # Errors
/// Returns an error when the search cannot be initialized.
pub fn text_with_budget(
    query: &TextQuery,
    cancel: &AtomicBool,
    sink: &mut dyn FnMut(Vec<SearchHit>) -> bool,
    budget: Duration,
) -> Result<SearchEnd, SearchError> {
    let mut batch = Batch::new(cancel, sink, budget);
    let matcher = matcher(query)?;
    let mut searcher = SearcherBuilder::new()
        .line_number(true)
        .multi_line(true)
        .line_terminator(LineTerminator::crlf())
        .bom_sniffing(false)
        .binary_detection(BinaryDetection::quit(0))
        .build();
    let mut skipped = SearchSkipped::default();
    let mut ignored = Ignored::default();
    let mut failure = None;
    let mut entries = walk(&query.root, &query.include, &query.exclude)?;
    while batch.running() {
        let Some(item) = entries.next() else {
            ignored.finish_dirs(0, &batch);
            break;
        };
        let entry = match item {
            Ok(entry) => entry,
            Err(error) => {
                skipped.unreadable += 1;
                let _reason = failure.get_or_insert_with(|| error.to_string());
                continue;
            }
        };
        ignored.observe(&entry, &batch);
        if let Some(error) = entry.error() {
            let _reason = failure.get_or_insert_with(|| error.to_string());
        }
        if is_file(&entry) && batch.running() {
            match scan(&mut searcher, &matcher, entry.path(), &mut batch) {
                Ok(Scanned::TooLarge) => skipped.too_large += 1,
                Ok(Scanned::Binary) => skipped.binary += 1,
                Err(_) => skipped.unreadable += 1,
                Ok(Scanned::Text) => {}
            }
            batch.maybe_flush();
        }
    }
    skipped.ignored = ignored.files;
    skipped.ignored_directories = ignored.directories;
    let status = batch.stop_status();
    if !batch.cancelled() {
        batch.flush();
    }
    let status = if batch.cancelled() {
        SearchEndStatus::Cancelled
    } else {
        status.unwrap_or(if failure.is_some() {
            SearchEndStatus::Failed
        } else {
            SearchEndStatus::Completed
        })
    };
    Ok(SearchEnd {
        status,
        reason: failure,
        skipped,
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

enum Scanned {
    Text,
    TooLarge,
    Binary,
}

fn scan(
    searcher: &mut Searcher,
    matcher: &RegexMatcher,
    path: &Path,
    batch: &mut Batch<'_>,
) -> io::Result<Scanned> {
    if path.metadata()?.len() > SKIP_FILE_BYTES {
        return Ok(Scanned::TooLarge);
    }
    let mut bytes = Vec::new();
    let size = File::open(path)?
        .take(SKIP_FILE_BYTES + 1)
        .read_to_end(&mut bytes)?;
    if size as u64 > SKIP_FILE_BYTES {
        return Ok(Scanned::TooLarge);
    }
    if bytes.contains(&0) {
        return Ok(Scanned::Binary);
    }
    let Ok(text) = std::str::from_utf8(&bytes) else {
        return Ok(Scanned::Binary);
    };
    if !batch.running() {
        return Ok(Scanned::Text);
    }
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
    )?;
    Ok(Scanned::Text)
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
    started: Instant,
    budget: Duration,
    truncated: bool,
    blocked: bool,
}

impl<'a> Batch<'a> {
    fn new(
        cancel: &'a AtomicBool,
        sink: &'a mut dyn FnMut(Vec<SearchHit>) -> bool,
        budget: Duration,
    ) -> Self {
        let started = Instant::now();
        Self {
            cancel,
            sink,
            hits: Vec::new(),
            total: 0,
            last_sent: started,
            started,
            budget,
            truncated: false,
            blocked: false,
        }
    }

    fn cancelled(&self) -> bool {
        self.blocked || self.cancel.load(Ordering::Acquire)
    }

    fn running(&self) -> bool {
        self.stop_status().is_none()
    }

    fn stop_status(&self) -> Option<SearchEndStatus> {
        if self.cancelled() {
            Some(SearchEndStatus::Cancelled)
        } else if self.truncated {
            Some(SearchEndStatus::ResultCap)
        } else if self.started.elapsed() >= self.budget {
            Some(SearchEndStatus::TimedOut)
        } else {
            None
        }
    }

    fn push(&mut self, hit: SearchHit) -> bool {
        if !self.running() {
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
