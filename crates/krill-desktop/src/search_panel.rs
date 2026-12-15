//! Project text search state: request arguments, streamed batches, and result rows.
//!
//! `search.text` answers with an id, and the matches arrive as `search_hits` events
//! on the connection's event subscriptions, sometimes before the answer. Batches of
//! an id not known yet are held for a few ids, as the Flutter app does, and batches
//! of older searches are dropped. Results are kept grouped by file with the path
//! stored once per file, and stop at [`MAX_HITS`] like the daemon's own cap.

use std::ops::Range;
use std::time::Duration;

use krill_client::ClientError;
use krill_protocol::api::Event;
use krill_protocol::editor::{EditKey, SearchEnd, SearchHit, SearchTextParams};
use krill_protocol::errors::{FS_FORBIDDEN, INVALID_PARAMS, NOT_FOUND, SEARCH_TOO_MANY};

use crate::git_panel;
use crate::text;

/// Most matches kept, the same as the daemon's cap.
pub const MAX_HITS: usize = 10_000;
/// How long typing must pause before a search starts.
pub const DEBOUNCE: Duration = Duration::from_millis(300);
/// Searches whose early batches are held while `search.text` has not answered.
const MAX_EARLY_SEARCHES: usize = 4;
/// Characters the daemon keeps before a match in its preview.
const PREVIEW_CONTEXT: usize = 40;

/// Matching rules the user picked.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Options {
    /// Match case.
    pub case: bool,
    /// Match whole words only.
    pub word: bool,
    /// Treat the query as a regular expression.
    pub regex: bool,
}

/// Builds the `search.text` arguments for `query` under `root`.
#[must_use]
pub fn params(root: &str, query: &str, options: Options, request_id: String) -> SearchTextParams {
    SearchTextParams {
        key: EditKey { request_id },
        root: root.to_owned(),
        query: query.to_owned(),
        regex: options.regex,
        case: options.case,
        word: options.word,
        include: Vec::new(),
        exclude: Vec::new(),
        budget_ms: None,
    }
}

/// One match kept for drawing; its path is the file group's.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Hit {
    /// Zero-based line.
    pub line: u32,
    /// Start column in UTF-16 units.
    pub character: u32,
    /// End column in UTF-16 units.
    pub end_character: u32,
    /// The daemon's preview of the line around the match.
    pub preview: String,
}

/// The matches of one file, in the order they came.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FileHits {
    /// Absolute path on the daemon's machine.
    pub path: String,
    /// Matches in this file.
    pub hits: Vec<Hit>,
}

/// One `search_hits` event.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Batch {
    hits: Vec<SearchHit>,
    done: bool,
    truncated: bool,
    incomplete: bool,
    end: Option<SearchEnd>,
}

impl Batch {
    /// Takes the search id and batch out of a `search_hits` event.
    #[must_use]
    pub fn from_event(event: Event) -> Option<(u64, Self)> {
        match event {
            Event::SearchHits {
                id,
                hits,
                done,
                truncated,
                incomplete,
                end,
            } => Some((
                id,
                Self {
                    hits,
                    done,
                    truncated,
                    incomplete,
                    end,
                },
            )),
            _ => None,
        }
    }

    /// Keeps at most `room` hits; dropping any marks the batch truncated.
    fn clip(mut self, room: usize) -> Self {
        if self.hits.len() > room {
            self.hits.truncate(room);
            self.truncated = true;
        }
        self
    }
}

/// Where the search stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Phase {
    /// No query.
    Idle,
    /// Typing; the search starts after a pause.
    Waiting,
    /// `search.text` was sent and has not answered.
    Starting,
    /// Batches of search `id` arrive.
    Running(u64),
    /// The last batch came, or the search was stopped.
    Finished,
    /// The search could not start, with the words to show.
    Failed(String),
}

/// A line of the result list.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Row<'a> {
    /// A file heading.
    File(&'a FileHits),
    /// A match under its file.
    Hit(&'a FileHits, &'a Hit),
}

/// The search of the panel and its results.
#[derive(Debug)]
pub struct TextSearch {
    /// Bumped by each new query, so answers to older ones are recognized.
    generation: u64,
    phase: Phase,
    /// Batches that came before `search.text` answered, by search id.
    early: Vec<(u64, Vec<Batch>)>,
    early_hits: usize,
    files: Vec<FileHits>,
    count: usize,
    truncated: bool,
    incomplete: bool,
    /// Whether events were lost, which stops the search.
    missed: bool,
    end: Option<SearchEnd>,
}

impl Default for TextSearch {
    fn default() -> Self {
        Self {
            generation: 0,
            phase: Phase::Idle,
            early: Vec::new(),
            early_hits: 0,
            files: Vec::new(),
            count: 0,
            truncated: false,
            incomplete: false,
            missed: false,
            end: None,
        }
    }
}

impl TextSearch {
    /// Forgets the results for a new query, which waits for a pause unless it is empty.
    ///
    /// Returns the generation to start after the pause and the running search to cancel.
    pub fn restart(&mut self, has_query: bool) -> (u64, Option<u64>) {
        let cancel = self.running();
        *self = Self {
            generation: self.generation.wrapping_add(1),
            phase: if has_query {
                Phase::Waiting
            } else {
                Phase::Idle
            },
            ..Self::default()
        };
        (self.generation, cancel)
    }

    /// Marks generation `generation` as sent; `false` when a newer query replaced it.
    pub fn send(&mut self, generation: u64) -> bool {
        let current = generation == self.generation && self.phase == Phase::Waiting;
        if current {
            self.phase = Phase::Starting;
        }
        current
    }

    /// Takes the answer to `search.text` of `generation`.
    ///
    /// Returns a search id to cancel: one that answers a replaced query, or one
    /// started after events were lost.
    pub fn started(&mut self, generation: u64, answer: Result<u64, String>) -> Option<u64> {
        let current = generation == self.generation && self.phase == Phase::Starting;
        let early = std::mem::take(&mut self.early);
        self.early_hits = 0;
        if !current {
            return answer.ok();
        }
        let id = match answer {
            Ok(id) => id,
            Err(reason) => {
                self.phase = Phase::Failed(reason);
                return None;
            }
        };
        if self.missed {
            self.phase = Phase::Finished;
            return Some(id);
        }
        self.phase = Phase::Running(id);
        let mine = early
            .into_iter()
            .filter(|(early_id, _)| *early_id == id)
            .flat_map(|(_, batches)| batches);
        for batch in mine {
            self.merge(batch);
        }
        None
    }

    /// Takes a batch of search `id`; returns whether the results changed.
    pub fn accept(&mut self, id: u64, batch: Batch) -> bool {
        match self.phase {
            Phase::Running(running) if running == id => {
                self.merge(batch);
                true
            }
            Phase::Starting => {
                self.hold(id, batch);
                false
            }
            _ => false,
        }
    }

    /// Notes that events were lost; returns the running search to cancel.
    pub fn missed(&mut self) -> Option<u64> {
        match self.phase {
            Phase::Running(id) => {
                self.missed = true;
                self.phase = Phase::Finished;
                Some(id)
            }
            Phase::Starting => {
                self.missed = true;
                None
            }
            _ => None,
        }
    }

    /// Stops the search; returns the running search to cancel.
    pub fn stop(&mut self) -> Option<u64> {
        let cancel = self.running();
        if matches!(
            self.phase,
            Phase::Running(_) | Phase::Starting | Phase::Waiting
        ) {
            self.phase = Phase::Finished;
            self.incomplete = true;
        }
        cancel
    }

    fn running(&self) -> Option<u64> {
        match self.phase {
            Phase::Running(id) => Some(id),
            _ => None,
        }
    }

    fn hold(&mut self, id: u64, batch: Batch) {
        let known = self.early.iter().position(|(early, _)| *early == id);
        if known.is_none() && self.early.len() >= MAX_EARLY_SEARCHES {
            return;
        }
        let batch = batch.clip(MAX_HITS.saturating_sub(self.early_hits));
        self.early_hits += batch.hits.len();
        match known.and_then(|index| self.early.get_mut(index)) {
            Some((_, batches)) => batches.push(batch),
            None => self.early.push((id, vec![batch])),
        }
    }

    fn merge(&mut self, batch: Batch) {
        let batch = batch.clip(MAX_HITS.saturating_sub(self.count));
        self.count += batch.hits.len();
        for hit in batch.hits {
            self.add(hit);
        }
        self.truncated |= batch.truncated;
        self.incomplete |= batch.incomplete;
        if batch.done {
            self.phase = Phase::Finished;
            self.end = batch.end;
        }
    }

    fn add(&mut self, hit: SearchHit) {
        let SearchHit {
            path,
            line,
            character,
            end_character,
            preview,
        } = hit;
        let hit = Hit {
            line,
            character,
            end_character,
            preview,
        };
        // The daemon reads one file at a time, so a file's matches are almost always together.
        let index = match self.files.last() {
            Some(last) if last.path == path => Some(self.files.len() - 1),
            _ => self.files.iter().position(|file| file.path == path),
        };
        match index.and_then(|index| self.files.get_mut(index)) {
            Some(file) => file.hits.push(hit),
            None => self.files.push(FileHits {
                path,
                hits: vec![hit],
            }),
        }
    }

    /// Where the search stands.
    #[must_use]
    pub const fn phase(&self) -> &Phase {
        &self.phase
    }

    /// Whether a search is on its way or running.
    #[must_use]
    pub const fn busy(&self) -> bool {
        matches!(
            self.phase,
            Phase::Waiting | Phase::Starting | Phase::Running(_)
        )
    }

    /// Number of matches kept.
    #[must_use]
    pub const fn count(&self) -> usize {
        self.count
    }

    /// Number of files with matches.
    #[must_use]
    pub fn file_count(&self) -> usize {
        self.files.len()
    }

    /// Whether matches were left out at a cap.
    #[must_use]
    pub const fn truncated(&self) -> bool {
        self.truncated
    }

    /// Whether some files may not have been searched.
    #[must_use]
    pub const fn incomplete(&self) -> bool {
        self.incomplete
    }

    /// Whether lost events stopped the search.
    #[must_use]
    pub const fn was_missed(&self) -> bool {
        self.missed
    }

    /// How the search ended, once its last batch came.
    #[must_use]
    pub const fn end(&self) -> Option<&SearchEnd> {
        self.end.as_ref()
    }

    /// Number of rows in the result list: a heading per file and a row per match.
    #[must_use]
    pub fn row_count(&self) -> usize {
        self.files.len() + self.count
    }

    /// The rows at `range`, found in one walk over the files.
    #[must_use]
    pub fn rows(&self, range: Range<usize>) -> Vec<Row<'_>> {
        let mut rows = Vec::with_capacity(range.len());
        let mut first = 0;
        for file in &self.files {
            let next = first + 1 + file.hits.len();
            if next <= range.start {
                first = next;
                continue;
            }
            if first >= range.end {
                break;
            }
            if range.contains(&first) {
                rows.push(Row::File(file));
            }
            let from = range.start.saturating_sub(first + 1);
            let to = range.end.saturating_sub(first + 1).min(file.hits.len());
            rows.extend(
                file.hits
                    .get(from..to)
                    .unwrap_or_default()
                    .iter()
                    .map(|hit| Row::Hit(file, hit)),
            );
            first = next;
        }
        rows
    }
}

/// Returns the preview with leading blanks cut and the byte range of the match in it.
///
/// The daemon starts a preview up to forty characters before the match. When the
/// match's UTF-16 column is reached within those characters the preview starts
/// at the line's start; otherwise the match starts at the fortieth character.
#[must_use]
pub fn preview_match(hit: &Hit) -> (&str, Range<usize>) {
    let preview = hit.preview.as_str();
    let mut units = 0_u32;
    let mut start = None;
    for (index, (at, ch)) in preview.char_indices().enumerate() {
        if units == hit.character {
            start = Some(at);
            break;
        }
        if index + 1 > PREVIEW_CONTEXT {
            break;
        }
        units += u32::try_from(ch.len_utf16()).unwrap_or(2);
    }
    let start = start.unwrap_or_else(|| {
        if units == hit.character {
            preview.len()
        } else {
            preview
                .char_indices()
                .nth(PREVIEW_CONTEXT)
                .map_or(preview.len(), |(at, _)| at)
        }
    });
    let wanted = hit.end_character.saturating_sub(hit.character);
    let mut end = start;
    let mut taken = 0_u32;
    for ch in preview.get(start..).unwrap_or_default().chars() {
        if taken >= wanted {
            break;
        }
        taken += u32::try_from(ch.len_utf16()).unwrap_or(2);
        end += ch.len_utf8();
    }
    let trimmed = preview.trim_start();
    let cut = preview.len() - trimmed.len();
    let range = start.saturating_sub(cut)..end.saturating_sub(cut);
    (trimmed, range)
}

/// Words for a failed `search.text` or `search.files`.
#[must_use]
pub fn search_error(error: &ClientError) -> String {
    let ClientError::Rpc(rpc) = error else {
        return text::search::search_failed(git_panel::error_text(error));
    };
    let detail = rpc
        .data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or(rpc.message.as_str());
    match rpc.message.as_str() {
        SEARCH_TOO_MANY => text::search::TOO_MANY.get().to_owned(),
        INVALID_PARAMS => text::search::invalid_query(detail),
        FS_FORBIDDEN => text::editor::FORBIDDEN.get().to_owned(),
        NOT_FOUND => text::search::search_failed(text::editor::NOT_FOUND.get()),
        _ => text::search::search_failed(git_panel::error_text(error)),
    }
}

/// Returns `path` relative to `root` when it lies under it, else the whole path.
#[must_use]
pub fn relative<'a>(root: &str, path: &'a str) -> &'a str {
    let root = root.trim_end_matches(['/', '\\']);
    path.strip_prefix(root)
        .and_then(|rest| rest.strip_prefix(['/', '\\']))
        .filter(|rest| !rest.is_empty())
        .unwrap_or(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hit(path: &str, line: u32) -> SearchHit {
        SearchHit {
            path: path.to_owned(),
            line,
            character: 0,
            end_character: 1,
            preview: "x".to_owned(),
        }
    }

    fn batch(hits: Vec<SearchHit>, done: bool) -> Batch {
        Batch {
            hits,
            done,
            truncated: false,
            incomplete: false,
            end: None,
        }
    }

    fn running(search: &mut TextSearch, id: u64) {
        let (generation, _) = search.restart(true);
        assert!(search.send(generation));
        assert_eq!(search.started(generation, Ok(id)), None);
    }

    #[test]
    fn 검색어는_요청_인자로_바뀐다() {
        let options = Options {
            case: true,
            word: false,
            regex: true,
        };
        let params = params("/r", "fn \\w+", options, "k1".to_owned());
        assert_eq!(params.key.request_id, "k1");
        assert_eq!(params.root, "/r");
        assert_eq!(params.query, "fn \\w+");
        assert!(params.case && params.regex && !params.word);
        assert!(params.include.is_empty() && params.exclude.is_empty());
        assert_eq!(params.budget_ms, None);
    }

    #[test]
    fn 결과는_파일별로_묶고_행으로_편다() {
        let mut search = TextSearch::default();
        running(&mut search, 7);
        let hits = vec![hit("/r/a", 1), hit("/r/a", 4), hit("/r/b", 2)];
        assert!(search.accept(7, batch(hits, false)));
        assert!(search.accept(7, batch(vec![hit("/r/a", 9)], true)));
        assert_eq!(search.phase(), &Phase::Finished);
        assert_eq!((search.count(), search.file_count()), (4, 2));
        assert_eq!(search.row_count(), 6);
        let lines: Vec<String> = search
            .rows(0..6)
            .into_iter()
            .map(|row| match row {
                Row::File(file) => file.path.clone(),
                Row::Hit(_, hit) => hit.line.to_string(),
            })
            .collect();
        assert_eq!(lines, ["/r/a", "1", "4", "9", "/r/b", "2"]);
        // A window in the middle starts inside a file.
        assert_eq!(search.rows(2..5).len(), 3);
        assert!(matches!(search.rows(4..5).first(), Some(Row::File(file)) if file.path == "/r/b"));
        assert_eq!(search.rows(9..12).len(), 0);
    }

    #[test]
    fn 결과는_상한에서_자르고_잘림을_알린다() {
        let mut search = TextSearch::default();
        running(&mut search, 1);
        let many: Vec<SearchHit> = (0..u32::try_from(MAX_HITS).unwrap() + 3)
            .map(|line| hit("/r/a", line))
            .collect();
        assert!(search.accept(1, batch(many, false)));
        assert_eq!(search.count(), MAX_HITS);
        assert!(search.truncated());
        assert!(search.accept(1, batch(vec![hit("/r/b", 0)], true)));
        assert_eq!(search.count(), MAX_HITS);
        assert_eq!(search.file_count(), 1);
    }

    #[test]
    fn 답보다_먼저_온_묶음은_그_검색의_것만_쓴다() {
        let mut search = TextSearch::default();
        let (generation, _) = search.restart(true);
        assert!(search.send(generation));
        // A late batch of an older search and the first batch of this one.
        assert!(!search.accept(3, batch(vec![hit("/r/old", 0)], true)));
        assert!(!search.accept(4, batch(vec![hit("/r/new", 0)], false)));
        assert_eq!(search.started(generation, Ok(4)), None);
        assert_eq!(search.phase(), &Phase::Running(4));
        assert_eq!(search.count(), 1);
        assert!(!search.accept(3, batch(vec![hit("/r/old", 1)], false)));
        assert_eq!(search.count(), 1);
    }

    #[test]
    fn 새_검색어는_이전_검색을_취소한다() {
        let mut search = TextSearch::default();
        running(&mut search, 5);
        assert!(search.busy());
        let (next, cancel) = search.restart(true);
        assert_eq!(cancel, Some(5));
        assert_eq!(search.count(), 0);
        // The answer to a replaced query is cancelled at once.
        let (newest, _) = search.restart(true);
        assert!(!search.send(next));
        assert_eq!(search.started(next, Ok(6)), Some(6));
        assert!(search.send(newest));
        assert_eq!(search.started(newest, Err("bad".to_owned())), None);
        assert_eq!(search.phase(), &Phase::Failed("bad".to_owned()));
        let (_, cancel) = search.restart(false);
        assert_eq!(cancel, None);
        assert_eq!(search.phase(), &Phase::Idle);
    }

    #[test]
    fn 이벤트를_놓치면_검색을_멈춘다() {
        let mut search = TextSearch::default();
        running(&mut search, 2);
        assert_eq!(search.missed(), Some(2));
        assert!(search.was_missed());
        assert_eq!(search.phase(), &Phase::Finished);
        assert!(!search.accept(2, batch(vec![hit("/r/a", 0)], false)));
        // Lost before the answer: the search is cancelled when it answers.
        let (generation, _) = search.restart(true);
        assert!(search.send(generation));
        assert_eq!(search.missed(), None);
        assert_eq!(search.started(generation, Ok(8)), Some(8));
        assert_eq!(search.phase(), &Phase::Finished);
        assert_eq!(search.stop(), None);
    }

    fn preview(preview: &str, character: u32, end_character: u32) -> (String, String) {
        let hit = Hit {
            line: 0,
            character,
            end_character,
            preview: preview.to_owned(),
        };
        let (text, range) = preview_match(&hit);
        (text.to_owned(), text.get(range).unwrap_or("?").to_owned())
    }

    #[test]
    fn 미리보기에서_찾은_부분을_가리킨다() {
        // A preview that starts at the line's start, with indentation cut.
        assert_eq!(
            preview("    let 값 = 1;", 8, 9),
            ("let 값 = 1;".to_owned(), "값".to_owned())
        );
        // An emoji before the match counts two UTF-16 units.
        assert_eq!(preview("😀ab", 2, 4).1, "ab");
        assert_eq!(preview("ab😀", 2, 4).1, "😀");
        // Exactly forty characters before the match: the preview is the whole line.
        let whole = format!("{}{}", "가".repeat(40), "찾기 끝");
        assert_eq!(preview(&whole, 40, 42).1, "찾기");
        // A longer line: the daemon kept only forty characters before the match.
        let cut = format!("{}{}", "a".repeat(40), "찾기 끝");
        assert_eq!(preview(&cut, 50, 52).1, "찾기");
        // A match at the very start.
        assert_eq!(preview("abc", 0, 1).1, "a");
    }

    #[test]
    fn 검색_오류는_원인을_말한다() {
        let rpc = |message: &str, detail: Option<&str>| {
            ClientError::Rpc(krill_protocol::rpc::RpcError {
                code: -32602,
                message: message.to_owned(),
                data: detail.map(|detail| serde_json::json!({ "detail": detail })),
            })
        };
        assert_eq!(
            search_error(&rpc(INVALID_PARAMS, Some("regex parse error"))),
            "검색어를 쓸 수 없어요: regex parse error"
        );
        assert_eq!(
            search_error(&rpc(SEARCH_TOO_MANY, None)),
            text::search::TOO_MANY.ko
        );
        assert_eq!(
            search_error(&rpc(FS_FORBIDDEN, None)),
            text::editor::FORBIDDEN.ko
        );
        assert!(search_error(&ClientError::Timeout).starts_with("찾지 못했어요"));
    }

    #[test]
    fn 경로는_뿌리_아래로_줄인다() {
        assert_eq!(relative("/r/", "/r/src/a.rs"), "src/a.rs");
        assert_eq!(relative("/r", "/r/src/a.rs"), "src/a.rs");
        assert_eq!(relative("C:\\r", "C:\\r\\a.rs"), "a.rs");
        assert_eq!(relative("/r", "/rx/a.rs"), "/rx/a.rs");
        assert_eq!(relative("/r", "/r"), "/r");
    }
}
