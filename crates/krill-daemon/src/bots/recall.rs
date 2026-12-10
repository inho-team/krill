//! Bounded, on-demand search of a bot's transcripts and work log.

mod archive;
mod log;
#[cfg(test)]
mod tests;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use krill_core::bots::memory::store::{BotSession, SessionKind};
use krill_core::transcript::{ReadOutcome, Reader};
use krill_protocol::agent::ChatItem;
use krill_protocol::api::AgentKind;
use krill_protocol::bots::{ExpiredSummary, RecallHit, RecallResult};

use self::archive::Archives;

pub(crate) const SESSION_CAP: usize = 200;
const BYTE_CAP: u64 = 256 * 1024 * 1024;
const READ_BATCH: u64 = 64 * 1024;
const RADIUS: usize = 300;
const CONTEXT: usize = 5;

pub(crate) struct Source {
    pub(crate) session: BotSession,
    label: String,
}

impl Source {
    pub(crate) fn new(session: BotSession, job_name: Option<&str>) -> Self {
        let label = match (session.kind, job_name) {
            (SessionKind::Home, _) => "home".into(),
            (SessionKind::Job, Some(name)) => format!("job {name}"),
            (SessionKind::Job, None) => "job".into(),
        };
        Self { session, label }
    }
}

pub(crate) struct Query {
    terms: Vec<String>,
    limit: usize,
    pub(crate) since: Option<i64>,
    pub(crate) session: Option<String>,
    around: Option<i64>,
}

impl Query {
    pub(crate) fn new(
        query: &str,
        limit: Option<u32>,
        since: Option<i64>,
        session: Option<String>,
        around: Option<i64>,
    ) -> Option<Self> {
        let terms: Vec<_> = query.split_whitespace().map(str::to_lowercase).collect();
        if around.is_some() && session.is_none() || (around.is_none() && terms.is_empty()) {
            return None;
        }
        Some(Self {
            terms,
            limit: limit.unwrap_or(10).clamp(1, 50) as usize,
            since,
            session,
            around,
        })
    }
}

pub(crate) struct Relocated {
    pub(crate) id: i64,
    pub(crate) previous: String,
    pub(crate) path: String,
}

pub(crate) struct Search {
    pub(crate) result: RecallResult,
    pub(crate) relocated: Vec<Relocated>,
}

pub(crate) fn recall(
    home: &Path,
    memory_lock: &Mutex<()>,
    sources: &[Source],
    query: &Query,
) -> Search {
    let mut search = Search {
        result: RecallResult {
            hits: Vec::new(),
            expired: None,
            truncated: sources.len() > SESSION_CAP,
        },
        relocated: Vec::new(),
    };
    let mut archives = Archives::default();
    let mut budget = BYTE_CAP;
    let mut hits = Hits::new(query);
    for source in sources.iter().take(SESSION_CAP) {
        if budget == 0 {
            break;
        }
        let Some((mut reader, replaced)) = open(source, &mut archives, sources) else {
            search.expired(source.session.last_seen_at);
            continue;
        };
        if let Some(replaced) = replaced {
            search.relocated.push(replaced);
        }
        if !read(&mut reader, source, &mut budget, &mut hits) {
            search.expired(source.session.last_seen_at);
        }
    }
    if query.session.is_none() && budget > 0 {
        log::read(home, memory_lock, &mut budget, &mut hits);
    }
    search.result.truncated |= budget == 0;
    search.result.hits = hits.finish();
    search
}

impl Search {
    fn expired(&mut self, at: i64) {
        let expired = self.result.expired.get_or_insert(ExpiredSummary {
            sessions: 0,
            latest_at: at,
        });
        expired.sessions += 1;
        expired.latest_at = expired.latest_at.max(at);
    }
}

fn open(
    source: &Source,
    archives: &mut Archives,
    sources: &[Source],
) -> Option<(Reader, Option<Relocated>)> {
    let previous = source.session.transcript.as_deref()?;
    let path = Path::new(previous);
    let agent = match source.session.agent.as_str() {
        "claude" => AgentKind::Claude,
        "codex" => AgentKind::Codex,
        _ => return None,
    };
    if archive::regular_jsonl(path)
        && let Ok(reader) = Reader::open(path, agent, 0)
    {
        return Some((reader, None));
    }
    if agent != AgentKind::Codex {
        return None;
    }
    let moved: PathBuf = archives.find(path, sources)?;
    let reader = Reader::open(&moved, agent, 0).ok()?;
    Some((
        reader,
        Some(Relocated {
            id: source.session.id,
            previous: previous.to_owned(),
            path: moved.to_str()?.to_owned(),
        }),
    ))
}

fn read(reader: &mut Reader, source: &Source, budget: &mut u64, hits: &mut Hits<'_>) -> bool {
    while *budget > 0 {
        let max_bytes = (*budget).min(READ_BATCH);
        let (batch, read) = reader.read_available_bounded(max_bytes);
        *budget -= read;
        let Ok(batch) = batch else {
            return false;
        };
        let ReadOutcome::Entries(entries) = batch else {
            return false;
        };
        for entry in entries {
            if let ChatItem::Message { text, .. } = entry.item {
                let at = entry
                    .at
                    .as_deref()
                    .and_then(|at| at.parse::<jiff::Timestamp>().ok())
                    .map_or(source.session.started_at, jiff::Timestamp::as_millisecond);
                hits.consider(at, &source.label, Some(&source.session.session_id), &text);
            }
        }
        if read < max_bytes {
            break;
        }
    }
    true
}

fn matches(text: &str, terms: &[String]) -> bool {
    let lowercase_text = text.to_lowercase();
    terms.iter().all(|term| lowercase_text.contains(term))
}

fn excerpt(text: &str, at: usize, radius: usize) -> String {
    let at = text.floor_char_boundary(at.min(text.len()));
    let (before, after) = text.split_at(at);
    let first = before.char_indices().rev().nth(radius.saturating_sub(1));
    let start = if radius == 0 {
        at
    } else {
        first.map_or(0, |(index, _)| index)
    };
    let end = after
        .char_indices()
        .nth(radius)
        .map_or(text.len(), |(index, _)| at + index);
    text.get(start..end).unwrap_or_default().to_owned()
}

fn center(text: &str, term: &str) -> usize {
    let Some(found) = text.to_lowercase().find(term) else {
        return 0;
    };
    let mut offset = 0;
    for (at, ch) in text.char_indices() {
        offset += ch.to_lowercase().map(char::len_utf8).sum::<usize>();
        if offset > found {
            return at;
        }
    }
    0
}

struct Hits<'a> {
    query: &'a Query,
    before: Vec<RecallHit>,
    anchor: Option<RecallHit>,
    after: Vec<RecallHit>,
}

impl<'a> Hits<'a> {
    fn new(query: &'a Query) -> Self {
        Self {
            query,
            before: Vec::new(),
            anchor: None,
            after: Vec::new(),
        }
    }

    fn consider(&mut self, at: i64, kind: &str, session: Option<&str>, text: &str) {
        if self.query.since.is_some_and(|since| at < since) {
            return;
        }
        if let Some(around) = self.query.around {
            self.context(around, at, kind, session, text);
        } else if matches(text, &self.query.terms) {
            let center = self
                .query
                .terms
                .first()
                .map_or(0, |term| center(text, term));
            let hit = hit(at, kind, session, excerpt(text, center, RADIUS));
            retain(&mut self.before, hit, self.query.limit, true);
        }
    }

    fn context(&mut self, around: i64, at: i64, kind: &str, session: Option<&str>, text: &str) {
        let hit = hit(at, kind, session, excerpt(text, 0, 2 * RADIUS));
        match at.cmp(&around) {
            std::cmp::Ordering::Less => retain(&mut self.before, hit, CONTEXT, true),
            std::cmp::Ordering::Greater => retain(&mut self.after, hit, CONTEXT, false),
            std::cmp::Ordering::Equal if self.anchor.is_some() => {
                retain(&mut self.after, hit, CONTEXT, false);
            }
            std::cmp::Ordering::Equal => self.anchor = Some(hit),
        }
    }

    fn finish(mut self) -> Vec<RecallHit> {
        self.before.extend(self.anchor);
        self.before.extend(self.after);
        self.before.sort_by_key(|hit| std::cmp::Reverse(hit.at));
        self.before
    }
}

fn hit(at: i64, kind: &str, session: Option<&str>, excerpt: String) -> RecallHit {
    RecallHit {
        at,
        kind: kind.into(),
        session: session.map(str::to_owned),
        excerpt,
    }
}

fn retain(hits: &mut Vec<RecallHit>, hit: RecallHit, limit: usize, newest: bool) {
    let position = hits.partition_point(|other| {
        if newest {
            other.at >= hit.at
        } else {
            other.at <= hit.at
        }
    });
    if position < limit {
        hits.insert(position, hit);
        hits.truncate(limit);
    }
}
