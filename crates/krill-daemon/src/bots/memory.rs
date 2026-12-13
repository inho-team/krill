//! Bot memory documents and queued work entries.

mod db;
mod file;
#[cfg(test)]
mod tests;

use std::collections::{BTreeMap, BTreeSet, btree_map::Entry};
use std::io;
use std::path::{Path, PathBuf};
use std::sync::MutexGuard;

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_ai::bots::memory::store::{NewSession, SessionKind, upsert_session};
use krill_ai::bots::memory::{self, Archived, MemoryDoc, MemoryError, MemoryOp, Section};
use krill_ai::bots::registry::{self, Bot};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::agent::AgentSession;
use krill_protocol::api::AgentKind;
use krill_protocol::bots::MemoryLogResult;
use sha2::{Digest, Sha256};

pub(crate) use db::sync_proposal_item;
pub(crate) use file::Published;
use file::{FileChange, archives, contains_line, read_archive, read_file};

use crate::runtime::{DomainEvent, diagnostic};
use crate::server::Server;
use crate::store_handle::StoreHandle;

const QUEUE_KEEP: usize = 500;

pub(crate) enum MemoryWriteError {
    Broken(MemoryError),
    Item(MemoryError),
    Io(io::Error),
    Db(StoreError),
}

impl From<io::Error> for MemoryWriteError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<StoreError> for MemoryWriteError {
    fn from(error: StoreError) -> Self {
        Self::Db(error)
    }
}

impl std::fmt::Display for MemoryWriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Broken(error) | Self::Item(error) => error.fmt(f),
            Self::Io(error) => error.fmt(f),
            Self::Db(error) => error.fmt(f),
        }
    }
}

impl std::fmt::Debug for MemoryWriteError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        std::fmt::Display::fmt(self, f)
    }
}

pub(crate) struct Snapshot {
    path: PathBuf,
    bytes: Option<Vec<u8>>,
}

impl Snapshot {
    pub(crate) fn read(bot: &Bot) -> io::Result<Self> {
        let path = bot.home.join("MEMORY.md");
        let bytes = read_file(&path)?;
        Ok(Self { path, bytes })
    }

    pub(crate) fn text(&self) -> io::Result<&str> {
        std::str::from_utf8(self.bytes.as_deref().unwrap_or_default()).map_err(|error| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("MEMORY.md의 UTF-8 인코딩이 잘못되었습니다. {error}"),
            )
        })
    }

    pub(crate) fn parse(&self) -> Result<MemoryDoc, MemoryWriteError> {
        memory::parse(self.text()?).map_err(MemoryWriteError::Broken)
    }
}

enum Queue {
    Keep,
    Drain,
    Add {
        line: String,
        reason: String,
        trim: bool,
    },
}

pub(crate) struct Changes<'a> {
    bot: &'a Bot,
    now: i64,
    queue: Queue,
    hash: Option<(String, String)>,
    files: Vec<FileChange>,
}

pub(crate) fn lock(server: &Server) -> MutexGuard<'_, ()> {
    server
        .bot_memory
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// A committed change to the Inbox that memory operations report.
pub(crate) enum InboxChange {
    /// A new item needs a push and a domain event.
    Created(i64),
    /// An existing item only needs a domain event.
    Updated(i64),
}

pub(crate) fn notify(server: &Server, changes: impl IntoIterator<Item = InboxChange>) {
    for change in changes {
        let id = match change {
            InboxChange::Created(id) => {
                server.schedule_inbox(id);
                id
            }
            InboxChange::Updated(id) => id,
        };
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
}

fn hash(bytes: &[u8]) -> String {
    STANDARD.encode(Sha256::digest(bytes))
}

impl<'a> Changes<'a> {
    fn new(bot: &'a Bot, now: i64, queue: Queue) -> Self {
        Self {
            bot,
            now,
            queue,
            hash: None,
            files: Vec::new(),
        }
    }

    fn rendered(&mut self, snapshot: Snapshot, doc: &MemoryDoc) {
        let replacement = doc.render().into_bytes();
        let original = snapshot.bytes.as_deref().unwrap_or_default();
        if original != replacement {
            self.hash = Some((hash(original), hash(&replacement)));
            self.files.push(FileChange {
                path: snapshot.path,
                original: snapshot.bytes,
                replacement,
            });
        }
    }

    pub(crate) fn publish<'b>(
        &'b self,
        published: &mut Published<'b>,
    ) -> Result<(), MemoryWriteError> {
        Ok(published.extend(&self.files)?)
    }

    pub(crate) fn finish(&self, tx: &Transaction<'_>) -> Result<Vec<InboxChange>, StoreError> {
        db::finish(self, tx)
    }

    /// Exports published memory files after their transaction commits.
    #[cfg(unix)]
    pub(crate) fn export(&self, server: &Server) {
        if !self.files.is_empty() {
            crate::share::host_ref::report_bot_export(server, self.bot);
        }
    }

    /// Exports each bot whose memory was published by the same transaction.
    #[cfg(unix)]
    pub(crate) fn export_all(server: &Server, changes: &[Self]) {
        for change in changes {
            change.export(server);
        }
    }
}

fn commit(
    store: &StoreHandle,
    changes: &Changes<'_>,
) -> Result<Vec<InboxChange>, MemoryWriteError> {
    let mut published = Published::default();
    changes.publish(&mut published)?;
    let inbox = store.with(|db| db.write(|tx| changes.finish(tx)))?;
    published.confirm();
    Ok(inbox)
}

fn split_line(line: &str) -> io::Result<(&str, &str)> {
    if let Some((stamp, body)) = line
        .strip_prefix("- ")
        .and_then(|text| text.split_at_checked(16))
        && let Some(body) = body.strip_prefix(' ')
        && let Some(month) = stamp.get(..7)
        && matches!(
            month.as_bytes(),
            [
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'-',
                b'0'..=b'9',
                b'0'..=b'9'
            ]
        )
    {
        return Ok((stamp, body));
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidData,
        "대기 중인 작업 기록의 시각을 읽을 수 없습니다.",
    ))
}

fn collect_queue(home: &Path, doc: &mut MemoryDoc, queued: &[String]) -> io::Result<Vec<Archived>> {
    let mut archived = Vec::new();
    if queued.is_empty() {
        return Ok(archived);
    }
    let mut present: BTreeSet<_> = doc
        .items(Section::Log)
        .into_iter()
        .map(str::to_owned)
        .collect();
    let mut months = BTreeMap::new();
    for line in queued {
        let (stamp, text) = split_line(line)?;
        if !present.insert(format!("{stamp} {text}")) {
            continue;
        }
        let month = stamp.get(..7).ok_or(io::ErrorKind::InvalidData)?;
        let bytes = match months.entry(month) {
            Entry::Occupied(entry) => entry.into_mut(),
            Entry::Vacant(entry) => entry.insert(read_archive(home, month)?),
        };
        if !contains_line(bytes.as_deref().unwrap_or_default(), line) {
            archived.extend(doc.append_log(stamp, text));
        }
    }
    Ok(archived)
}

pub(crate) fn stamp() -> String {
    jiff::tz::TimeZone::system()
        .to_datetime(jiff::Timestamp::now())
        .strftime("%Y-%m-%d %H:%M")
        .to_string()
}

pub(crate) fn prepare_log<'a>(
    store: &StoreHandle,
    bot: &'a Bot,
    stamp: &str,
    text: &str,
    now: i64,
) -> Result<(Changes<'a>, MemoryLogResult), MemoryWriteError> {
    let _ = memory::validate_line(text).map_err(MemoryWriteError::Item)?;
    prepare_log_entry(store, bot, stamp, text, now)
}

fn prepare_log_entry<'a>(
    store: &StoreHandle,
    bot: &'a Bot,
    stamp: &str,
    text: &str,
    now: i64,
) -> Result<(Changes<'a>, MemoryLogResult), MemoryWriteError> {
    let snapshot = Snapshot::read(bot)?;
    let mut doc = snapshot.parse()?;
    let queued = db::queued(store, bot.id)?;
    let mut archived = collect_queue(&bot.home, &mut doc, &queued)?;
    archived.extend(doc.append_log(stamp, text));
    let count = archive_count(&archived);
    let mut changes = Changes::new(bot, now, Queue::Drain);
    changes.files = archives(&bot.home, archived)?;
    changes.rendered(snapshot, &doc);
    Ok((
        changes,
        MemoryLogResult {
            line: format!("- {stamp} {text}"),
            archived: count,
        },
    ))
}

fn archive_count(lines: &[Archived]) -> u32 {
    u32::try_from(lines.len()).unwrap_or(u32::MAX)
}

fn spill_queue(bot: &Bot, queued: &[String]) -> io::Result<Vec<FileChange>> {
    let overflow = (queued.len() + 1).saturating_sub(QUEUE_KEEP);
    let archived = queued
        .iter()
        .take(overflow)
        .map(|queued_line| {
            let (stamp, _) = split_line(queued_line)?;
            let month = stamp.get(..7).ok_or(io::ErrorKind::InvalidData)?.to_owned();
            Ok(Archived {
                month,
                line: queued_line.clone(),
            })
        })
        .collect::<io::Result<Vec<_>>>()?;
    archives(&bot.home, archived)
}

fn prepare_flush<'a>(
    store: &StoreHandle,
    bot: &'a Bot,
    now: i64,
) -> Result<Option<Changes<'a>>, MemoryWriteError> {
    let queued = db::queued(store, bot.id)?;
    if queued.is_empty() {
        return Ok(None);
    }
    let snapshot = Snapshot::read(bot)?;
    let mut doc = match snapshot.parse() {
        Ok(doc) => doc,
        Err(MemoryWriteError::Broken(_)) => return Ok(None),
        Err(error) => return Err(error),
    };
    let archived = collect_queue(&bot.home, &mut doc, &queued)?;
    let mut changes = Changes::new(bot, now, Queue::Drain);
    changes.files = archives(&bot.home, archived)?;
    changes.rendered(snapshot, &doc);
    Ok(Some(changes))
}

pub(crate) fn prepare_ops<'a, E>(
    store: &StoreHandle,
    bot: &'a Bot,
    snapshot: Snapshot,
    ops: &[MemoryOp],
    apply: fn(&mut MemoryDoc, &MemoryOp) -> Result<(), E>,
    now: i64,
) -> Result<(Changes<'a>, Vec<Result<(), E>>), MemoryWriteError> {
    let mut doc = snapshot.parse()?;
    let results: Vec<_> = ops.iter().map(|op| apply(&mut doc, op)).collect();
    if !results.iter().any(Result::is_ok) {
        return Ok((Changes::new(bot, now, Queue::Keep), results));
    }
    let queued = db::queued(store, bot.id)?;
    let archived = collect_queue(&bot.home, &mut doc, &queued)?;
    let mut changes = Changes::new(bot, now, Queue::Drain);
    changes.files = archives(&bot.home, archived)?;
    changes.rendered(snapshot, &doc);
    Ok((changes, results))
}

fn now() -> i64 {
    jiff::Timestamp::now().as_millisecond()
}

/// Records a session for recall, or updates the time it was last seen.
pub(super) fn record_session(
    tx: &Transaction<'_>,
    bot_id: i64,
    session: &AgentSession,
    job_run_id: Option<i64>,
) -> Result<(), StoreError> {
    let new = NewSession {
        bot_id,
        agent: match session.agent {
            AgentKind::Claude => "claude",
            AgentKind::Codex => "codex",
        },
        session_id: &session.session_id,
        transcript: session.transcript.as_deref(),
        kind: if job_run_id.is_some() {
            SessionKind::Job
        } else {
            SessionKind::Home
        },
        job_run_id,
    };
    upsert_session(tx, &new, now()).map(drop)
}

fn append_auto(
    store: &StoreHandle,
    bot: &Bot,
    stamp: &str,
    text: &str,
    now: i64,
) -> Result<Vec<InboxChange>, MemoryWriteError> {
    let text = memory::fit_line(text);
    let result = prepare_log_entry(store, bot, stamp, &text, now)
        .and_then(|(changes, _)| commit(store, &changes));
    let reason = match result {
        Ok(ids) => return Ok(ids),
        Err(error @ MemoryWriteError::Db(_)) => return Err(error),
        Err(error) => error.to_string(),
    };
    let queued = db::queued(store, bot.id)?;
    let mut changes = Changes::new(
        bot,
        now,
        Queue::Add {
            line: format!("- {stamp} {text}"),
            reason,
            trim: true,
        },
    );
    let spill = spill_queue(bot, &queued)
        .map_err(MemoryWriteError::Io)
        .and_then(|files| {
            changes.files = files;
            commit(store, &changes)
        });
    match spill {
        Ok(ids) => Ok(ids),
        Err(error @ MemoryWriteError::Db(_)) => Err(error),
        Err(error) => {
            if let Queue::Add { reason, trim, .. } = &mut changes.queue {
                *reason = format!("{reason} 보관 파일도 갱신할 수 없습니다. {error}");
                *trim = false;
            }
            changes.files.clear();
            commit(store, &changes)
        }
    }
}

/// Records a committed ticket or job change without affecting its outcome.
pub(crate) fn record_auto(server: &Server, name: &str, text: &str) {
    match server.store.with(|db| db.tx(|tx| registry::get(tx, name))) {
        Ok(Some(bot)) => {
            let _guard = lock(server);
            match append_auto(&server.store, &bot, &stamp(), text, now()) {
                Ok(ids) => {
                    #[cfg(unix)]
                    crate::share::host_ref::report_bot_export(server, &bot);
                    notify(server, ids);
                }
                Err(error) => {
                    diagnostic(format_args!("cannot record work for bot {name}: {error}"));
                }
            }
        }
        Ok(None) => diagnostic(format_args!("cannot record work for missing bot {name}")),
        Err(error) => diagnostic(format_args!(
            "cannot load bot {name} to record its work: {error}"
        )),
    }
}

/// Recovers pending work on startup, visiting only bots with queued entries.
pub(crate) fn recover(server: &Server) {
    match db::queued_bots(&server.store) {
        Ok(bots) => {
            for bot in &bots {
                flush_queue(server, bot);
            }
        }
        Err(error) => diagnostic(format_args!("cannot read bot memory queues: {error}")),
    }
}

/// Flushes queued entries into a repaired document.
fn flush_queue(server: &Server, bot: &Bot) {
    let _guard = lock(server);
    let result = prepare_flush(&server.store, bot, now()).and_then(|changes| {
        if let Some(changes) = changes {
            let inbox = commit(&server.store, &changes)?;
            #[cfg(unix)]
            changes.export(server);
            notify(server, inbox);
        }
        Ok(())
    });
    if let Err(error) = result {
        diagnostic(format_args!(
            "cannot flush memory queue for {}: {error}",
            bot.name
        ));
    }
}

/// Applies memory edits and returns each operation's result in the original order.
#[expect(
    dead_code,
    reason = "RPCs stage operations separately to commit their receipts with the database changes"
)]
pub(crate) fn apply_ops(
    server: &Server,
    bot: &Bot,
    ops: &[MemoryOp],
) -> Result<Vec<Result<(), MemoryError>>, MemoryWriteError> {
    let _guard = lock(server);
    let (changes, results) = prepare_ops(
        &server.store,
        bot,
        Snapshot::read(bot)?,
        ops,
        MemoryDoc::apply,
        now(),
    )?;
    let inbox = commit(&server.store, &changes)?;
    #[cfg(unix)]
    changes.export(server);
    notify(server, inbox);
    Ok(results)
}
