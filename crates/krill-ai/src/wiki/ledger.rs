//! Wiki ledger: notes, raw captures and change batches kept in the session database.
//!
//! Operations take a [`Transaction`]; use [`Store::write`](krill_core::store::Store::write) for
//! mutations. Timestamps are Unix milliseconds supplied by the caller.
//!
//! Notes and raw captures are *material*. A material row is open while its status is
//! `pending` and no batch cites it. Proposing a batch claims the cited material and the
//! material it dismisses; settling or rejecting the batch marks it `used`, `dropped`, or
//! releases it back to `pending`.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt;
use std::io;
use std::str::FromStr;

use krill_protocol::errors;
use krill_protocol::wiki::MAX_NOTE_BYTES;
use rusqlite::{OptionalExtension, Row, Transaction, ffi, params};

use super::model::{Change, ChangeOp, Decision};
use super::share::format::{OutboxNote, OutboxRaw, ResolvedFile};
use crate::bots::Party;
use krill_core::store::StoreError;

fn rejected(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

fn unknown(what: &str, value: &str) -> StoreError {
    rejected(errors::INVALID_PARAMS, format!("unknown {what} {value}"))
}

/// Where a note or raw capture stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MaterialStatus {
    /// Not yet folded into the wiki; possibly cited by the pending batch.
    Pending,
    /// Cited by an applied change.
    Used,
    /// Cited only by excluded changes or by a rejected batch.
    Dropped,
    /// Stored in the origin host outbox.
    Forwarded,
    /// Removed from the origin host outbox after curation.
    Resolved,
}

impl MaterialStatus {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Used => "used",
            Self::Dropped => "dropped",
            Self::Forwarded => "forwarded",
            Self::Resolved => "resolved",
        }
    }
}

impl FromStr for MaterialStatus {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "pending" => Ok(Self::Pending),
            "used" => Ok(Self::Used),
            "dropped" => Ok(Self::Dropped),
            "forwarded" => Ok(Self::Forwarded),
            "resolved" => Ok(Self::Resolved),
            other => Err(unknown("wiki material status", other)),
        }
    }
}

/// What kind of source the user added.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RawKind {
    /// A file copied into `raw/`.
    File,
    /// A link stored as a small file.
    Url,
    /// A text memo.
    Text,
}

impl RawKind {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::File => "file",
            Self::Url => "url",
            Self::Text => "text",
        }
    }
}

impl FromStr for RawKind {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "file" => Ok(Self::File),
            "url" => Ok(Self::Url),
            "text" => Ok(Self::Text),
            other => Err(unknown("wiki raw kind", other)),
        }
    }
}

/// Where a change batch stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum BatchStatus {
    /// Waiting for the user's review.
    Pending,
    /// Every change was applied.
    Applied,
    /// Some changes were applied and the rest were excluded or conflicted.
    Partial,
    /// Nothing was applied.
    Rejected,
}

impl BatchStatus {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Applied => "applied",
            Self::Partial => "partial",
            Self::Rejected => "rejected",
        }
    }
}

impl FromStr for BatchStatus {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "pending" => Ok(Self::Pending),
            "applied" => Ok(Self::Applied),
            "partial" => Ok(Self::Partial),
            "rejected" => Ok(Self::Rejected),
            other => Err(unknown("wiki batch status", other)),
        }
    }
}

/// An open note.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Note {
    /// Ledger row id.
    pub id: i64,
    /// When the note was left.
    pub at: i64,
    /// Who left it.
    pub actor: Party,
    /// Where it came from, such as a terminal, ticket or job.
    pub source: Option<String>,
    /// The note text.
    pub body: String,
    /// Original host and note ID for replicated material.
    pub origin: Option<(String, i64)>,
    /// Target host ID for a host-scoped note.
    pub target_host: Option<String>,
}

/// An open raw capture whose file is stored.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Raw {
    /// Ledger row id.
    pub id: i64,
    /// Path relative to the wiki root.
    pub path: String,
    /// What was added.
    pub kind: RawKind,
    /// The name the user gave.
    pub name: String,
    /// When it was added.
    pub added_at: i64,
}

/// Open material waiting to be folded into the wiki.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Material {
    /// Open notes, oldest first.
    pub notes: Vec<Note>,
    /// Open raw captures, oldest first.
    pub raw: Vec<Raw>,
}

/// One change of a batch being proposed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewChange<'a> {
    /// Page path relative to the wiki root.
    pub path: &'a str,
    /// What the change does.
    pub op: ChangeOp,
    /// SHA-256 hex of the page the proposal was based on.
    pub base_hash: Option<&'a str>,
    /// New page text for `create` and `update`.
    pub content: Option<&'a str>,
    /// Why the change was proposed.
    pub reason: &'a str,
    /// Ids of the notes the change cites.
    pub notes: &'a [i64],
    /// Ids of the raw captures the change cites.
    pub raw: &'a [i64],
}

/// A batch being proposed: page changes and the material to drop without a page change.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NewBatch<'a> {
    /// Page changes in proposal order.
    pub changes: &'a [NewChange<'a>],
    /// Ids of notes that belong on no page.
    pub dismiss: &'a [i64],
    /// Ids of raw captures that belong on no page.
    pub dismiss_raw: &'a [i64],
}

/// Which material table a row comes from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MaterialKind {
    /// A note.
    Note,
    /// A raw capture.
    Raw,
}

/// A note or raw capture a batch proposes to drop.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Dismissed {
    /// Which table the row is in.
    pub kind: MaterialKind,
    /// Ledger row id.
    pub id: i64,
    /// The note's first line, or the raw capture's name, cut to 200 characters.
    pub first_line: String,
}

/// Longest [`Dismissed::first_line`], in characters.
const FIRST_LINE_CHARS: usize = 200;

/// A stored change batch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Batch {
    /// Ledger row id.
    pub id: i64,
    /// Where the batch stands.
    pub status: BatchStatus,
    /// When the batch was proposed.
    pub created_at: i64,
    /// The Inbox item that announced the batch, once linked.
    pub inbox_id: Option<i64>,
    /// Changes in proposal order.
    pub changes: Vec<Change>,
    /// Decisions recorded for changes, as `(change id, decision)` in proposal order.
    pub decisions: Vec<(i64, Decision)>,
    /// Material the batch proposes to drop, notes first, each in id order.
    pub dismissed: Vec<Dismissed>,
}

/// The two material tables share one claim and settle procedure.
#[derive(Clone, Copy)]
enum Source {
    Note,
    Raw,
}

impl Source {
    const ALL: [Self; 2] = [Self::Note, Self::Raw];

    const fn from_kind(kind: MaterialKind) -> Self {
        match kind {
            MaterialKind::Note => Self::Note,
            MaterialKind::Raw => Self::Raw,
        }
    }

    const fn table(self) -> &'static str {
        match self {
            Self::Note => "wiki_notes",
            Self::Raw => "wiki_raw",
        }
    }

    const fn column(self) -> &'static str {
        match self {
            Self::Note => "note_id",
            Self::Raw => "raw_id",
        }
    }

    // A raw row without a stored file is not usable material yet.
    const fn ready(self) -> &'static str {
        match self {
            Self::Note => "",
            Self::Raw => " AND path IS NOT NULL",
        }
    }

    const fn label(self) -> &'static str {
        match self {
            Self::Note => "note",
            Self::Raw => "raw source",
        }
    }
}

fn conversion(column: usize, error: &dyn fmt::Display) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        column,
        rusqlite::types::Type::Text,
        Box::new(io::Error::other(error.to_string())),
    )
}

fn parse_column<T>(row: &Row<'_>, column: usize) -> rusqlite::Result<T>
where
    T: FromStr,
    T::Err: fmt::Display,
{
    let text: String = row.get(column)?;
    text.parse()
        .map_err(|error: T::Err| conversion(column, &error))
}

fn batch_not_found(id: i64) -> StoreError {
    rejected(
        errors::WIKI_BATCH_NOT_FOUND,
        format!("wiki batch {id} was not found"),
    )
}

/// Records a note for the next curation.
///
/// # Errors
///
/// Returns `wiki_note_empty` when `body` is blank, `wiki_too_large` when it is longer than
/// [`MAX_NOTE_BYTES`], or a database error.
pub fn add_note(
    tx: &Transaction<'_>,
    actor: &Party,
    source: Option<&str>,
    body: &str,
    now: i64,
) -> Result<i64, StoreError> {
    if body.trim().is_empty() {
        return Err(rejected(errors::WIKI_NOTE_EMPTY, "wiki note is empty"));
    }
    if body.len() > MAX_NOTE_BYTES {
        return Err(rejected(
            errors::WIKI_TOO_LARGE,
            format!("wiki note is longer than {MAX_NOTE_BYTES} bytes"),
        ));
    }
    let _rows = tx.execute(
        "INSERT INTO wiki_notes (at, actor, source, body) VALUES (?1, ?2, ?3, ?4)",
        params![now, actor.to_string(), source, body],
    )?;
    Ok(tx.last_insert_rowid())
}

/// Longest stored name of a raw capture, in characters.
pub const MAX_RAW_NAME_CHARS: usize = 200;

/// Flattens a source name to one line of at most [`MAX_RAW_NAME_CHARS`] characters.
///
/// Control characters, line breaks included, are removed, so a name cannot start a new
/// line in the material the secretary reads. A name with nothing left becomes `source`.
#[must_use]
pub fn one_line_name(name: &str) -> String {
    let kept: String = name
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\u{2028}' | '\u{2029}'))
        .take(MAX_RAW_NAME_CHARS)
        .collect();
    let kept = kept.trim();
    if kept.is_empty() {
        "source".to_owned()
    } else {
        kept.to_owned()
    }
}

/// Records a raw capture whose file is not stored yet.
///
/// The row is not offered as material until [`set_raw_path`] records where the file is.
/// The name is stored through [`one_line_name`].
///
/// # Errors
///
/// Returns a database error.
pub fn add_raw(
    tx: &Transaction<'_>,
    kind: RawKind,
    name: &str,
    now: i64,
) -> Result<i64, StoreError> {
    let _rows = tx.execute(
        "INSERT INTO wiki_raw (kind, name, added_at) VALUES (?1, ?2, ?3)",
        params![kind.as_str(), one_line_name(name), now],
    )?;
    Ok(tx.last_insert_rowid())
}

/// Records where a raw capture's file is stored, relative to the wiki root.
///
/// # Errors
///
/// Returns `wiki_source_invalid` when the capture does not exist, or a database error, for
/// example when another capture already uses `path`.
pub fn set_raw_path(tx: &Transaction<'_>, id: i64, path: &str) -> Result<(), StoreError> {
    let rows = tx.execute(
        "UPDATE wiki_raw SET path = ?1 WHERE id = ?2",
        params![path, id],
    )?;
    if rows == 0 {
        return Err(rejected(
            errors::WIKI_SOURCE_INVALID,
            format!("raw source {id} was not found"),
        ));
    }
    Ok(())
}

/// Returns the status of a note.
///
/// # Errors
///
/// Returns `wiki_source_invalid` when the note does not exist, or a database error.
pub fn note_status(tx: &Transaction<'_>, id: i64) -> Result<MaterialStatus, StoreError> {
    tx.query_row("SELECT status FROM wiki_notes WHERE id = ?1", [id], |row| {
        parse_column(row, 0)
    })
    .optional()?
    .ok_or_else(|| {
        rejected(
            errors::WIKI_SOURCE_INVALID,
            format!("note {id} was not found"),
        )
    })
}

/// Returns the notes and stored raw captures that no batch has claimed yet.
///
/// # Errors
///
/// Returns a database error.
pub fn pending_material(tx: &Transaction<'_>) -> Result<Material, StoreError> {
    let mut query = tx.prepare(
        "SELECT id, at, actor, source, body, origin_host, origin_id FROM wiki_notes
         WHERE status = 'pending' AND batch_id IS NULL ORDER BY id",
    )?;
    let notes = query
        .query_map([], |row| {
            let host: Option<String> = row.get(5)?;
            let origin = host.zip(row.get(6)?);
            let source: Option<String> = row.get(3)?;
            let (target_host, source) = decode_note_source(source.as_deref());
            Ok(Note {
                id: row.get(0)?,
                at: row.get(1)?,
                actor: parse_column(row, 2)?,
                source: source.map(str::to_owned),
                body: row.get(4)?,
                origin,
                target_host: target_host.map(str::to_owned),
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut query = tx.prepare(
        "SELECT id, path, kind, name, added_at FROM wiki_raw
         WHERE status = 'pending' AND batch_id IS NULL AND path IS NOT NULL ORDER BY id",
    )?;
    let raw = query
        .query_map([], |row| {
            Ok(Raw {
                id: row.get(0)?,
                path: row.get(1)?,
                kind: parse_column(row, 2)?,
                name: row.get(3)?,
                added_at: row.get(4)?,
            })
        })?
        .collect::<Result<_, _>>()?;
    Ok(Material { notes, raw })
}

/// Returns the id of the batch waiting for review, if any.
///
/// # Errors
///
/// Returns a database error.
pub fn pending_batch(tx: &Transaction<'_>) -> Result<Option<i64>, StoreError> {
    Ok(tx
        .query_row(
            "SELECT id FROM wiki_batches WHERE status = 'pending'",
            [],
            |row| row.get(0),
        )
        .optional()?)
}

/// Stores a proposed batch and claims the material its changes cite and it dismisses.
///
/// Dismissed material passes the same check as cited material: it must be open. A row may be
/// cited or dismissed, not both. A batch with no changes but some dismissals is allowed.
///
/// # Errors
///
/// Returns `invalid_params` when the batch has neither changes nor dismissals,
/// `wiki_batch_pending` when another batch is waiting for review, `wiki_path_invalid` when a
/// path repeats, `wiki_source_invalid` when a cited or dismissed note or raw capture is
/// missing, no longer pending, or both cited and dismissed, or a database error.
pub fn create_batch(
    tx: &Transaction<'_>,
    by: &Party,
    batch: &NewBatch<'_>,
    now: i64,
) -> Result<i64, StoreError> {
    create_scoped_batch(tx, by, batch, now, |_| None)
}

fn create_scoped_batch<'a>(
    tx: &Transaction<'_>,
    by: &Party,
    batch: &NewBatch<'_>,
    now: i64,
    host_for: impl Fn(&str) -> Option<&'a str>,
) -> Result<i64, StoreError> {
    if batch.changes.is_empty() && batch.dismiss.is_empty() && batch.dismiss_raw.is_empty() {
        return Err(rejected(
            errors::INVALID_PARAMS,
            "a wiki batch needs at least one change or dismissal",
        ));
    }
    if let Some(open) = pending_batch(tx)? {
        return Err(rejected(
            errors::WIKI_BATCH_PENDING,
            format!("wiki batch {open} is waiting for review"),
        ));
    }
    let _rows = tx.execute(
        "INSERT INTO wiki_batches (created_at, created_by) VALUES (?1, ?2)",
        params![now, by.to_string()],
    )?;
    let id = tx.last_insert_rowid();
    for change in batch.changes {
        insert_change(tx, id, change, host_for(change.path))?;
    }
    for (source, ids) in [
        (Source::Note, batch.dismiss),
        (Source::Raw, batch.dismiss_raw),
    ] {
        for &material in ids.iter().collect::<BTreeSet<_>>() {
            dismiss(tx, source, material, id)?;
        }
    }
    Ok(id)
}

// Unlike a citation, a dismissal needs material no change of this batch already claimed.
fn dismiss(tx: &Transaction<'_>, source: Source, id: i64, batch_id: i64) -> Result<(), StoreError> {
    let rows = tx.execute(
        &format!(
            "UPDATE {} SET batch_id = ?1 WHERE id = ?2 AND status = 'pending'
             AND batch_id IS NULL{}",
            source.table(),
            source.ready()
        ),
        params![batch_id, id],
    )?;
    if rows == 0 {
        let cited: bool = tx.query_row(
            &format!(
                "SELECT EXISTS (SELECT 1 FROM {} WHERE id = ?1 AND batch_id = ?2)",
                source.table()
            ),
            params![id, batch_id],
            |row| row.get(0),
        )?;
        let why = if cited {
            "is cited by a change and cannot also be dismissed"
        } else {
            "is not pending material"
        };
        return Err(rejected(
            errors::WIKI_SOURCE_INVALID,
            format!("{} {id} {why}", source.label()),
        ));
    }
    let _rows = tx.execute(
        &format!(
            "INSERT INTO wiki_dismissals (batch_id, {}) VALUES (?1, ?2)",
            source.column()
        ),
        params![batch_id, id],
    )?;
    Ok(())
}

fn insert_change(
    tx: &Transaction<'_>,
    batch_id: i64,
    change: &NewChange<'_>,
    host: Option<&str>,
) -> Result<(), StoreError> {
    let _rows = tx
        .execute(
            "INSERT INTO wiki_changes (batch_id, path, op, base_hash, content, reason, scope, host)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                batch_id,
                change.path,
                change.op.as_str(),
                change.base_hash,
                change.content,
                change.reason,
                if host.is_some() { "host" } else { "shared" },
                host,
            ],
        )
        .map_err(|error| match &error {
            rusqlite::Error::SqliteFailure(failure, _)
                if failure.extended_code == ffi::SQLITE_CONSTRAINT_UNIQUE =>
            {
                rejected(
                    errors::WIKI_PATH_INVALID,
                    format!("wiki batch changes {} more than once", change.path),
                )
            }
            _ => StoreError::Sqlite(error),
        })?;
    let change_id = tx.last_insert_rowid();
    for (source, ids) in [(Source::Note, change.notes), (Source::Raw, change.raw)] {
        for &id in ids.iter().collect::<BTreeSet<_>>() {
            claim(tx, source, id, batch_id)?;
            let _rows = tx.execute(
                &format!(
                    "INSERT INTO wiki_change_sources (change_id, {}) VALUES (?1, ?2)",
                    source.column()
                ),
                params![change_id, id],
            )?;
        }
    }
    Ok(())
}

// Several changes of one batch may cite the same material, so a row already claimed by this
// batch is accepted again.
fn claim(tx: &Transaction<'_>, source: Source, id: i64, batch_id: i64) -> Result<(), StoreError> {
    let rows = tx.execute(
        &format!(
            "UPDATE {} SET batch_id = ?1 WHERE id = ?2 AND status = 'pending'
             AND (batch_id IS NULL OR batch_id = ?1){}",
            source.table(),
            source.ready()
        ),
        params![batch_id, id],
    )?;
    if rows == 0 {
        return Err(rejected(
            errors::WIKI_SOURCE_INVALID,
            format!("{} {id} is not pending material", source.label()),
        ));
    }
    Ok(())
}

/// Returns a batch with its changes and recorded decisions.
///
/// # Errors
///
/// Returns `wiki_batch_not_found` when the batch does not exist, or a database error.
pub fn batch(tx: &Transaction<'_>, id: i64) -> Result<Batch, StoreError> {
    let (status, created_at, inbox_id) = tx
        .query_row(
            "SELECT status, created_at, inbox_id FROM wiki_batches WHERE id = ?1",
            [id],
            |row| Ok((parse_column(row, 0)?, row.get(1)?, row.get(2)?)),
        )
        .optional()?
        .ok_or_else(|| batch_not_found(id))?;
    let mut query = tx.prepare(
        "SELECT id, path, op, base_hash, content, reason, decision, host FROM wiki_changes
         WHERE batch_id = ?1 ORDER BY id",
    )?;
    let rows = query
        .query_map([id], read_change)?
        .collect::<Result<Vec<_>, _>>()?;
    let decisions = rows
        .iter()
        .filter_map(|(change, decision)| decision.map(|decision| (change.id, decision)))
        .collect();
    let changes = rows.into_iter().map(|(change, _)| change).collect();
    Ok(Batch {
        id,
        status,
        created_at,
        inbox_id,
        changes,
        decisions,
        dismissed: dismissed(tx, id)?,
    })
}

fn dismissed(tx: &Transaction<'_>, batch_id: i64) -> Result<Vec<Dismissed>, StoreError> {
    let mut query = tx.prepare(
        "SELECT d.note_id, n.body, d.raw_id, r.name FROM wiki_dismissals d
         LEFT JOIN wiki_notes n ON n.id = d.note_id
         LEFT JOIN wiki_raw r ON r.id = d.raw_id
         WHERE d.batch_id = ?1 ORDER BY d.note_id IS NULL, d.note_id, d.raw_id",
    )?;
    let rows = query.query_map([batch_id], |row| {
        let note: Option<i64> = row.get(0)?;
        Ok(match note {
            Some(id) => (MaterialKind::Note, id, row.get::<_, String>(1)?),
            None => (MaterialKind::Raw, row.get(2)?, row.get::<_, String>(3)?),
        })
    })?;
    rows.map(|row| {
        let (kind, id, text) = row?;
        let line = text.lines().map(str::trim).find(|line| !line.is_empty());
        Ok(Dismissed {
            kind,
            id,
            first_line: line
                .unwrap_or_default()
                .chars()
                .take(FIRST_LINE_CHARS)
                .collect(),
        })
    })
    .collect()
}

fn read_change(row: &Row<'_>) -> rusqlite::Result<(Change, Option<Decision>)> {
    let decision: Option<String> = row.get(6)?;
    let decision = decision
        .map(|text| text.parse().map_err(|error: String| conversion(6, &error)))
        .transpose()?;
    let change = Change {
        id: row.get(0)?,
        path: row.get(1)?,
        op: parse_column(row, 2)?,
        base_hash: row.get(3)?,
        content: row.get(4)?,
        reason: row.get(5)?,
        host: row.get(7)?,
    };
    Ok((change, decision))
}

/// Links a batch to the Inbox item that announced it.
///
/// # Errors
///
/// Returns `wiki_batch_not_found` when the batch does not exist, or a database error.
pub fn set_batch_inbox(tx: &Transaction<'_>, id: i64, inbox_id: i64) -> Result<(), StoreError> {
    let rows = tx.execute(
        "UPDATE wiki_batches SET inbox_id = ?1 WHERE id = ?2",
        params![inbox_id, id],
    )?;
    if rows == 0 {
        return Err(batch_not_found(id));
    }
    Ok(())
}

/// Returns the batch the Inbox item `inbox_id` announced, with its status.
///
/// Returns `None` when no batch names that item.
///
/// # Errors
///
/// Returns a database error.
pub fn batch_by_inbox(
    tx: &Transaction<'_>,
    inbox_id: i64,
) -> Result<Option<(i64, BatchStatus)>, StoreError> {
    Ok(tx
        .query_row(
            "SELECT id, status FROM wiki_batches WHERE inbox_id = ?1",
            [inbox_id],
            |row| Ok((row.get(0)?, parse_column(row, 1)?)),
        )
        .optional()?)
}

/// Returns the batch IDs keyed by the requested Inbox item IDs that announced them.
///
/// # Errors
///
/// Returns an error if the IDs cannot be encoded or the database query fails.
pub fn batches_by_inbox(
    tx: &Transaction<'_>,
    inbox_ids: &[i64],
) -> Result<BTreeMap<i64, i64>, StoreError> {
    if inbox_ids.is_empty() {
        return Ok(BTreeMap::new());
    }
    let ids = serde_json::to_string(inbox_ids)?;
    let mut query = tx.prepare(
        "SELECT inbox_id, id FROM wiki_batches WHERE inbox_id IN (SELECT value FROM json_each(?1))",
    )?;
    let batches = query
        .query_map([ids], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(batches)
}

/// Records the outcome of applying a pending batch.
///
/// Every change must get exactly one decision. Cited material becomes `used` when any applied
/// change cites it, otherwise `pending` again when a conflicting change cites it, otherwise
/// `dropped`. Dismissed material becomes `dropped`. The batch becomes `applied` when every
/// change was applied (or it has none), `rejected` when it has changes and none was applied,
/// and `partial` otherwise.
///
/// # Errors
///
/// Returns `wiki_batch_not_found` or `wiki_batch_closed` when the batch is missing or no
/// longer pending, `invalid_params` when `decisions` names a foreign or repeated change or
/// leaves one out, or a database error.
pub fn settle(
    tx: &Transaction<'_>,
    id: i64,
    decisions: &[(i64, Decision)],
    commit: Option<&str>,
    now: i64,
) -> Result<BatchStatus, StoreError> {
    ensure_open(tx, id)?;
    let mut applied = 0_usize;
    for &(change, decision) in decisions {
        let rows = tx.execute(
            "UPDATE wiki_changes SET decision = ?1
             WHERE id = ?2 AND batch_id = ?3 AND decision IS NULL",
            params![decision.as_str(), change, id],
        )?;
        if rows == 0 {
            return Err(rejected(
                errors::INVALID_PARAMS,
                format!("change {change} is not an undecided change of wiki batch {id}"),
            ));
        }
        applied += usize::from(matches!(decision, Decision::Applied | Decision::Forwarded));
    }
    let undecided: i64 = tx.query_row(
        "SELECT COUNT(*) FROM wiki_changes WHERE batch_id = ?1 AND decision IS NULL",
        [id],
        |row| row.get(0),
    )?;
    if undecided > 0 {
        return Err(rejected(
            errors::INVALID_PARAMS,
            format!("{undecided} changes of wiki batch {id} have no decision"),
        ));
    }
    let status = if applied == 0 && !decisions.is_empty() {
        BatchStatus::Rejected
    } else if applied == decisions.len() {
        BatchStatus::Applied
    } else {
        BatchStatus::Partial
    };
    close(tx, id, status, commit, now)?;
    Ok(status)
}

/// Rejects a pending batch: every change is excluded and all cited material is dropped.
///
/// Dismissed material returns to `pending`: the user refused to drop it, so the next
/// curation decides about it again.
///
/// # Errors
///
/// Returns `wiki_batch_not_found` or `wiki_batch_closed` when the batch is missing or no
/// longer pending, or a database error.
pub fn reject(tx: &Transaction<'_>, id: i64, now: i64) -> Result<(), StoreError> {
    ensure_open(tx, id)?;
    for source in Source::ALL {
        let _rows = tx.execute(
            &format!(
                "UPDATE {table} SET batch_id = NULL WHERE batch_id = ?1 AND id IN
                     (SELECT {column} FROM wiki_dismissals WHERE batch_id = ?1)",
                table = source.table(),
                column = source.column()
            ),
            [id],
        )?;
    }
    let _rows = tx.execute(
        "UPDATE wiki_changes SET decision = ?1 WHERE batch_id = ?2",
        params![Decision::Excluded.as_str(), id],
    )?;
    close(tx, id, BatchStatus::Rejected, None, now)
}

fn ensure_open(tx: &Transaction<'_>, id: i64) -> Result<(), StoreError> {
    let status: BatchStatus = tx
        .query_row(
            "SELECT status FROM wiki_batches WHERE id = ?1",
            [id],
            |row| parse_column(row, 0),
        )
        .optional()?
        .ok_or_else(|| batch_not_found(id))?;
    if status != BatchStatus::Pending {
        return Err(rejected(
            errors::WIKI_BATCH_CLOSED,
            format!("wiki batch {id} is already {}", status.as_str()),
        ));
    }
    Ok(())
}

// Material keeps its batch_id once used or dropped so the batch that consumed it stays known.
fn close(
    tx: &Transaction<'_>,
    id: i64,
    status: BatchStatus,
    commit: Option<&str>,
    now: i64,
) -> Result<(), StoreError> {
    update_material_decisions(tx, id)?;
    let _rows = tx.execute(
        "UPDATE wiki_batches SET status = ?1, commit_sha = ?2, decided_at = ?3 WHERE id = ?4",
        params![status.as_str(), commit, now, id],
    )?;
    Ok(())
}

fn update_material_decisions(tx: &Transaction<'_>, id: i64) -> Result<(), StoreError> {
    for source in Source::ALL {
        let table = source.table();
        let column = source.column();
        let _rows = tx.execute(
            &format!(
                "UPDATE {table} SET status = CASE
                     WHEN EXISTS ({cited} AND c.decision = 'forwarded') THEN 'pending'
                     WHEN EXISTS ({cited} AND c.decision = 'applied') THEN 'used'
                     WHEN EXISTS ({cited} AND c.decision = 'conflict') THEN 'pending'
                     ELSE 'dropped' END
                 WHERE batch_id = ?1",
                cited = format_args!(
                    "SELECT 1 FROM wiki_change_sources s JOIN wiki_changes c ON c.id = s.change_id
                     WHERE s.{column} = {table}.id AND c.batch_id = ?1"
                ),
            ),
            [id],
        )?;
        let _rows = tx.execute(
            &format!(
                "UPDATE {table} SET batch_id = NULL WHERE batch_id = ?1 AND status = 'pending'
                 AND NOT EXISTS (SELECT 1 FROM wiki_change_sources s
                     JOIN wiki_changes c ON c.id = s.change_id
                     WHERE s.{column} = {table}.id AND c.batch_id = ?1
                     AND c.decision = 'forwarded')"
            ),
            [id],
        )?;
    }
    Ok(())
}

/// Checks whether this curator has already proposed a batch since the start of the local day.
///
/// # Errors
///
/// Returns a database error.
pub fn proposed_since(tx: &Transaction<'_>, day_start: i64) -> Result<bool, StoreError> {
    Ok(tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM wiki_batches WHERE created_at >= ?1 AND handed_over_at IS NULL)",
        [day_start],
        |row| row.get(0),
    )?)
}

/// Stores one shared wiki batch per day, including batches which have already closed.
///
/// # Errors
///
/// Returns `wiki_batch_pending` when a batch has already been proposed today, or the
/// errors documented by [`create_batch`].
pub fn create_daily_batch<'a>(
    tx: &Transaction<'_>,
    by: &Party,
    batch: &NewBatch<'_>,
    now: i64,
    day_start: i64,
    host_for: impl Fn(&str) -> Option<&'a str>,
) -> Result<i64, StoreError> {
    if proposed_since(tx, day_start)? {
        return Err(rejected(
            errors::WIKI_BATCH_PENDING,
            "a wiki batch was already proposed today",
        ));
    }
    create_scoped_batch(tx, by, batch, now, host_for)
}

fn encode_note_source(target: Option<&str>, source: Option<&str>) -> Option<String> {
    match target {
        Some(host) => Some(format!("host:{host}|{}", source.unwrap_or_default())),
        None => source.map(str::to_owned),
    }
}

fn decode_note_source(source: Option<&str>) -> (Option<&str>, Option<&str>) {
    if let Some((host, rest)) = source
        .and_then(|text| text.strip_prefix("host:"))
        .and_then(|text| text.split_once('|'))
    {
        (Some(host), (!rest.is_empty()).then_some(rest))
    } else {
        (None, source)
    }
}

/// Keeps local IDs above items durably recorded in Git even after a database rollback.
///
/// # Errors
///
/// Returns a database error while updating the sequence for the material table.
pub fn reserve_origin_floor(
    tx: &Transaction<'_>,
    kind: MaterialKind,
    floor: i64,
) -> Result<(), StoreError> {
    if floor <= 0 {
        return Ok(());
    }
    let table = Source::from_kind(kind).table();
    let updated = tx.execute(
        "UPDATE sqlite_sequence SET seq = MAX(seq, ?1) WHERE name = ?2",
        params![floor, table],
    )?;
    if updated == 0 {
        let _rows = tx.execute(
            "INSERT INTO sqlite_sequence (name, seq) VALUES (?1, ?2)",
            params![table, floor],
        )?;
    }
    Ok(())
}

/// Records the source identity and outbox status of a locally created item.
///
/// # Errors
///
/// Returns a database error.
pub fn mark_forwarded(
    tx: &Transaction<'_>,
    kind: MaterialKind,
    id: i64,
    host: &str,
) -> Result<(), StoreError> {
    let table = Source::from_kind(kind).table();
    let _rows = tx.execute(
        &format!("UPDATE {table} SET status = 'forwarded', origin_host = ?1, origin_id = id WHERE id = ?2"),
        params![host, id],
    )?;
    Ok(())
}

/// Returns the local ID and status for one origin, if already known.
///
/// # Errors
///
/// Returns a database error.
pub fn material_origin(
    tx: &Transaction<'_>,
    kind: MaterialKind,
    host: &str,
    origin: i64,
) -> Result<Option<(i64, MaterialStatus)>, StoreError> {
    let table = Source::from_kind(kind).table();
    Ok(tx
        .query_row(
            &format!("SELECT id, status FROM {table} WHERE origin_host = ?1 AND origin_id = ?2"),
            params![host, origin],
            |row| Ok((row.get(0)?, parse_column(row, 1)?)),
        )
        .optional()?)
}

/// Ingests a note once per origin, or promotes the curator's own forwarded row.
///
/// # Errors
///
/// Returns the errors documented by [`add_note`] or a database error.
pub fn ingest_note(
    tx: &Transaction<'_>,
    host: &str,
    note: &OutboxNote,
) -> Result<bool, StoreError> {
    let target = note
        .target_host
        .as_deref()
        .or(note.host_hint.then_some(host));
    let source = encode_note_source(target, note.source.as_deref());
    if let Some((id, status)) = material_origin(tx, MaterialKind::Note, host, note.id)? {
        if status != MaterialStatus::Forwarded {
            return Ok(false);
        }
        let _rows = tx.execute(
            "UPDATE wiki_notes SET status = 'pending', source = ?1 WHERE id = ?2",
            params![source, id],
        )?;
    } else {
        let id = add_note(tx, &note.actor, source.as_deref(), &note.body, note.at)?;
        let _rows = tx.execute(
            "UPDATE wiki_notes SET origin_host = ?1, origin_id = ?2 WHERE id = ?3",
            params![host, note.id, id],
        )?;
    }
    Ok(true)
}

/// Ingests a raw capture once per origin, or promotes the curator's own forwarded row.
///
/// # Errors
///
/// Returns the errors documented by [`set_raw_path`] or a database error.
pub fn ingest_raw(
    tx: &Transaction<'_>,
    host: &str,
    raw: &OutboxRaw,
    path: &str,
) -> Result<bool, StoreError> {
    let id = match material_origin(tx, MaterialKind::Raw, host, raw.id)? {
        Some((id, MaterialStatus::Forwarded)) => id,
        Some(_) => return Ok(false),
        None => add_raw(tx, raw.kind, &raw.name, raw.added_at)?,
    };
    set_raw_path(tx, id, path)?;
    let _rows = tx.execute(
        "UPDATE wiki_raw SET status = 'pending', origin_host = ?1, origin_id = ?2 WHERE id = ?3",
        params![host, raw.id, id],
    )?;
    Ok(true)
}

/// Lists origin IDs whose material has been used or dropped.
///
/// # Errors
///
/// Returns a database error.
pub fn resolved(tx: &Transaction<'_>, host: &str) -> Result<ResolvedFile, StoreError> {
    let ids = |source: Source| {
        let mut sql = tx.prepare(&format!(
            "SELECT origin_id FROM {} WHERE origin_host = ?1 AND status IN ('used', 'dropped') ORDER BY origin_id",
            source.table()
        ))?;
        sql.query_map([host], |row| row.get(0))?
            .collect::<Result<Vec<i64>, _>>()
    };
    Ok(ResolvedFile {
        notes: ids(Source::Note)?,
        raw: ids(Source::Raw)?,
    })
}

/// Marks acknowledged items at their origin; curator rows retain their decisions.
///
/// # Errors
///
/// Returns a database error.
pub fn mark_resolved(
    tx: &Transaction<'_>,
    host: &str,
    file: &ResolvedFile,
) -> Result<(), StoreError> {
    for (source, ids) in [(Source::Note, &file.notes), (Source::Raw, &file.raw)] {
        let mut change = tx.prepare(&format!(
            "UPDATE {} SET status = 'resolved' WHERE origin_host = ?1 AND origin_id = ?2 AND status = 'forwarded'",
            source.table()
        ))?;
        for id in ids {
            let _rows = change.execute(params![host, id])?;
        }
    }
    Ok(())
}

/// Replaces a host's forwarded decisions and releases any conflicting material.
///
/// # Errors
///
/// Returns `invalid_params` for an unknown or repeated change, or a database error.
pub fn reconcile_forwarded(
    tx: &Transaction<'_>,
    batch: i64,
    host: &str,
    decisions: &[(i64, Decision)],
) -> Result<(), StoreError> {
    for &(id, decision) in decisions {
        let rows = tx.execute(
            "UPDATE wiki_changes SET decision = ?1 WHERE id = ?2 AND batch_id = ?3 AND host = ?4
             AND decision IN ('forwarded', ?1) AND ?1 IN ('applied', 'conflict')",
            params![decision.as_str(), id, batch, host],
        )?;
        if rows != 1 {
            return Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown forwarded change {id}"),
            ));
        }
    }
    update_material_decisions(tx, batch)
}

/// Checks whether selected notes explicitly reference a forwarded path.
///
/// # Errors
///
/// Returns a database error.
pub fn notes_mentioning(
    tx: &Transaction<'_>,
    ids: &BTreeSet<i64>,
    paths: &BTreeSet<String>,
) -> Result<bool, StoreError> {
    let mut statement = tx.prepare("SELECT body FROM wiki_notes WHERE id = ?1")?;
    for id in ids {
        let body: Option<String> = statement.query_row([id], |row| row.get(0)).optional()?;
        if body.is_some_and(|body| paths.iter().any(|path| body.contains(path))) {
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use krill_protocol::errors;

    use super::*;
    use crate::bots::Party;
    use crate::wiki::model::{ChangeOp, Decision};
    use krill_core::store::{Store, StoreError};

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-wiki-ledger-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("session.db")).unwrap();
        (TempDb(dir), store)
    }

    fn sec() -> Party {
        Party::Bot("sec".to_owned())
    }

    fn code(error: &StoreError) -> &'static str {
        match error {
            StoreError::Orchestration { code, .. } => code,
            other => panic!("unexpected error {other:?}"),
        }
    }

    fn create<'a>(path: &'a str, notes: &'a [i64], raw: &'a [i64]) -> NewChange<'a> {
        NewChange {
            path,
            op: ChangeOp::Create,
            base_hash: None,
            content: Some("+++\ntitle = \"x\"\n+++\nbody\n"),
            reason: "new fact",
            notes,
            raw,
        }
    }

    fn note(store: &mut Store, body: &str) -> i64 {
        store
            .write(|tx| add_note(tx, &sec(), Some("term:3"), body, 10))
            .unwrap()
    }

    fn raw(store: &mut Store) -> i64 {
        store
            .write(|tx| {
                let id = add_raw(tx, RawKind::Text, "memo", 11)?;
                set_raw_path(tx, id, &format!("raw/2026/12/{id}-memo.md"))?;
                Ok(id)
            })
            .unwrap()
    }

    fn only<'a>(changes: &'a [NewChange<'a>]) -> NewBatch<'a> {
        NewBatch {
            changes,
            dismiss: &[],
            dismiss_raw: &[],
        }
    }

    fn change_ids(store: &mut Store, batch_id: i64) -> Vec<i64> {
        let found = store.tx(|tx| batch(tx, batch_id)).unwrap();
        found.changes.iter().map(|change| change.id).collect()
    }

    #[test]
    fn forwarded_host_change_and_origin_status_load_from_schema() {
        let (_dir, mut store) = setup();
        let note = note(&mut store, "waiting host");
        let batch = store
            .write(|tx| create_batch(tx, &sec(), &only(&[create("pages/a.md", &[note], &[])]), 0))
            .unwrap();
        store
            .write(|tx| {
                let _rows = tx.execute("UPDATE wiki_notes SET status = 'forwarded', origin_host = 'h_a', origin_id = id WHERE id = ?1", [note])?;
                let _rows = tx.execute("UPDATE wiki_changes SET decision = 'forwarded', scope = 'host', host = 'h_b' WHERE batch_id = ?1", [batch])?;
                Ok(())
            })
            .unwrap();
        store
            .tx(|tx| {
                assert_eq!(note_status(tx, note)?.as_str(), "forwarded");
                assert_eq!(
                    super::batch(tx, batch)?.decisions[0].1.as_str(),
                    "forwarded"
                );
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn only_one_pending_batch() {
        let (_dir, mut store) = setup();
        let first = note(&mut store, "likes tea");
        let second = note(&mut store, "lives in Seoul");
        let id = store
            .write(|tx| {
                create_batch(
                    tx,
                    &sec(),
                    &only(&[create("pages/a.md", &[first], &[])]),
                    20,
                )
            })
            .unwrap();
        assert_eq!(store.tx(pending_batch).unwrap(), Some(id));
        let error = store
            .write(|tx| {
                create_batch(
                    tx,
                    &sec(),
                    &only(&[create("pages/b.md", &[second], &[])]),
                    21,
                )
            })
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_BATCH_PENDING);
    }

    #[test]
    fn batch_found_by_its_inbox_item() {
        let (_dir, mut store) = setup();
        let first = note(&mut store, "likes tea");
        let (id, item) = store
            .write(|tx| {
                let id = create_batch(
                    tx,
                    &sec(),
                    &only(&[create("pages/a.md", &[first], &[])]),
                    20,
                )?;
                let item = crate::bots::inbox::push(
                    tx,
                    &crate::bots::inbox::NewInbox {
                        decision_id: None,
                        kind: crate::bots::inbox::InboxKind::WikiBatch,
                        title: "wiki",
                        body: "",
                        ticket_id: None,
                        job_id: None,
                        agenda_id: None,
                        message_id: None,
                        bot: Some("sec"),
                    },
                    20,
                )?;
                set_batch_inbox(tx, id, item.id)?;
                Ok((id, item.id))
            })
            .unwrap();
        let found = store.tx(|tx| batch_by_inbox(tx, item)).unwrap();
        assert_eq!(found, Some((id, BatchStatus::Pending)));
        assert_eq!(store.tx(|tx| batch_by_inbox(tx, item + 1)).unwrap(), None);
    }

    #[test]
    fn applied_wins_over_excluded_for_shared_note() {
        let (_dir, mut store) = setup();
        let shared = [note(&mut store, "likes tea")];
        let changes = [
            create("pages/a.md", &shared, &[]),
            create("pages/b.md", &shared, &[]),
        ];
        let id = store
            .write(|tx| create_batch(tx, &sec(), &only(&changes), 20))
            .unwrap();
        let ids = change_ids(&mut store, id);
        let decisions = [(ids[0], Decision::Applied), (ids[1], Decision::Excluded)];
        let status = store
            .write(|tx| settle(tx, id, &decisions, Some("abc123"), 30))
            .unwrap();
        assert_eq!(status, BatchStatus::Partial);
        assert_eq!(
            store.tx(|tx| note_status(tx, shared[0])).unwrap(),
            MaterialStatus::Used
        );
        let settled = store.tx(|tx| batch(tx, id)).unwrap();
        assert_eq!(settled.status, BatchStatus::Partial);
        assert_eq!(settled.decisions, decisions);
        assert_eq!(store.tx(pending_batch).unwrap(), None);
    }

    #[test]
    fn conflict_returns_material_to_pending() {
        let (_dir, mut store) = setup();
        let fact = note(&mut store, "likes tea");
        let (facts, captures) = ([fact], [raw(&mut store)]);
        let changes = [
            create("pages/a.md", &facts, &[]),
            create("pages/b.md", &[], &captures),
        ];
        let id = store
            .write(|tx| create_batch(tx, &sec(), &only(&changes), 20))
            .unwrap();
        let claimed = store.tx(pending_material).unwrap();
        assert!(claimed.notes.is_empty() && claimed.raw.is_empty());
        let ids = change_ids(&mut store, id);
        let decisions = [(ids[0], Decision::Conflict), (ids[1], Decision::Applied)];
        let status = store
            .write(|tx| settle(tx, id, &decisions, Some("abc123"), 30))
            .unwrap();
        assert_eq!(status, BatchStatus::Partial);
        let material = store.tx(pending_material).unwrap();
        let notes: Vec<i64> = material.notes.iter().map(|item| item.id).collect();
        assert_eq!(notes, [fact]);
        assert_eq!(material.notes[0].actor, sec());
        assert_eq!(material.raw, []);
        let next = store
            .write(|tx| create_batch(tx, &sec(), &only(&[create("pages/a.md", &[fact], &[])]), 40))
            .unwrap();
        assert_ne!(next, id);
    }

    #[test]
    fn reject_drops_all_sources() {
        let (_dir, mut store) = setup();
        let fact = note(&mut store, "likes tea");
        let capture = raw(&mut store);
        let id = store
            .write(|tx| {
                create_batch(
                    tx,
                    &sec(),
                    &only(&[create("pages/a.md", &[fact], &[capture])]),
                    20,
                )
            })
            .unwrap();
        store.write(|tx| reject(tx, id, 30)).unwrap();
        assert_eq!(
            store.tx(|tx| note_status(tx, fact)).unwrap(),
            MaterialStatus::Dropped
        );
        let raw_status: String = store
            .tx(|tx| {
                Ok(tx.query_row(
                    "SELECT status FROM wiki_raw WHERE id = ?1",
                    [capture],
                    |row| row.get(0),
                )?)
            })
            .unwrap();
        assert_eq!(raw_status, "dropped");
        assert_eq!(
            store.tx(|tx| batch(tx, id)).unwrap().status,
            BatchStatus::Rejected
        );
        let material = store.tx(pending_material).unwrap();
        assert!(material.notes.is_empty() && material.raw.is_empty());
        let again = store.write(|tx| reject(tx, id, 31)).unwrap_err();
        assert_eq!(code(&again), errors::WIKI_BATCH_CLOSED);
        let missing = store.write(|tx| reject(tx, id + 100, 31)).unwrap_err();
        assert_eq!(code(&missing), errors::WIKI_BATCH_NOT_FOUND);
    }

    #[test]
    fn used_note_cannot_be_reproposed() {
        let (_dir, mut store) = setup();
        let fact = note(&mut store, "likes tea");
        let id = store
            .write(|tx| create_batch(tx, &sec(), &only(&[create("pages/a.md", &[fact], &[])]), 20))
            .unwrap();
        let ids = change_ids(&mut store, id);
        let status = store
            .write(|tx| settle(tx, id, &[(ids[0], Decision::Applied)], Some("abc123"), 30))
            .unwrap();
        assert_eq!(status, BatchStatus::Applied);
        let error = store
            .write(|tx| create_batch(tx, &sec(), &only(&[create("pages/b.md", &[fact], &[])]), 40))
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_SOURCE_INVALID);
        assert_eq!(store.tx(pending_batch).unwrap(), None);
    }

    #[test]
    fn repeated_path_is_path_invalid() {
        let (_dir, mut store) = setup();
        let changes = [
            create("pages/a.md", &[], &[]),
            create("pages/a.md", &[], &[]),
        ];
        let error = store
            .write(|tx| create_batch(tx, &sec(), &only(&changes), 20))
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_PATH_INVALID);
    }

    #[test]
    fn op_fields_are_checked_by_schema() {
        let (_dir, mut store) = setup();
        let mut based = create("pages/a.md", &[], &[]);
        based.base_hash = Some("abc");
        let error = store
            .write(|tx| create_batch(tx, &sec(), &only(&[based]), 20))
            .unwrap_err();
        assert!(matches!(error, StoreError::Sqlite(_)), "{error:?}");
        let mut delete = create("pages/a.md", &[], &[]);
        delete.op = ChangeOp::Delete;
        delete.base_hash = Some("abc");
        let error = store
            .write(|tx| create_batch(tx, &sec(), &only(&[delete]), 20))
            .unwrap_err();
        assert!(matches!(error, StoreError::Sqlite(_)), "{error:?}");
        delete.content = None;
        assert!(
            store
                .write(|tx| create_batch(tx, &sec(), &only(&[delete]), 20))
                .is_ok()
        );
    }

    #[test]
    fn empty_note_is_rejected() {
        let (_dir, mut store) = setup();
        let error = store
            .write(|tx| add_note(tx, &Party::Me, None, "  \n", 10))
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_NOTE_EMPTY);
    }

    fn raw_status(store: &mut Store, id: i64) -> String {
        store
            .tx(|tx| {
                Ok(
                    tx.query_row("SELECT status FROM wiki_raw WHERE id = ?1", [id], |row| {
                        row.get(0)
                    })?,
                )
            })
            .unwrap()
    }

    #[test]
    fn applied_batch_drops_dismissed_material() {
        let (_dir, mut store) = setup();
        let kept = note(&mut store, "likes tea");
        let noise = note(&mut store, "  \nok, thanks\nsecond line");
        let capture = raw(&mut store);
        let cited = [kept];
        let changes = [create("pages/a.md", &cited, &[])];
        let id = store
            .write(|tx| {
                create_batch(
                    tx,
                    &sec(),
                    &NewBatch {
                        changes: &changes,
                        dismiss: &[noise, noise],
                        dismiss_raw: &[capture],
                    },
                    20,
                )
            })
            .unwrap();
        // Dismissed material is claimed like cited material.
        let open = store.tx(pending_material).unwrap();
        assert!(open.notes.is_empty() && open.raw.is_empty());
        let shown = store.tx(|tx| batch(tx, id)).unwrap();
        assert_eq!(
            shown.dismissed,
            [
                Dismissed {
                    kind: MaterialKind::Note,
                    id: noise,
                    first_line: "ok, thanks".into(),
                },
                Dismissed {
                    kind: MaterialKind::Raw,
                    id: capture,
                    first_line: "memo".into(),
                },
            ]
        );
        let ids = change_ids(&mut store, id);
        let status = store
            .write(|tx| settle(tx, id, &[(ids[0], Decision::Applied)], Some("abc"), 30))
            .unwrap();
        assert_eq!(status, BatchStatus::Applied);
        assert_eq!(
            store.tx(|tx| note_status(tx, kept)).unwrap(),
            MaterialStatus::Used
        );
        assert_eq!(
            store.tx(|tx| note_status(tx, noise)).unwrap(),
            MaterialStatus::Dropped
        );
        assert_eq!(raw_status(&mut store, capture), "dropped");
    }

    #[test]
    fn dismiss_only_batch_is_applied() {
        let (_dir, mut store) = setup();
        let noise = note(&mut store, "ok");
        let id = store
            .write(|tx| {
                create_batch(
                    tx,
                    &sec(),
                    &NewBatch {
                        changes: &[],
                        dismiss: &[noise],
                        dismiss_raw: &[],
                    },
                    20,
                )
            })
            .unwrap();
        let status = store.write(|tx| settle(tx, id, &[], None, 30)).unwrap();
        assert_eq!(status, BatchStatus::Applied);
        assert_eq!(
            store.tx(|tx| note_status(tx, noise)).unwrap(),
            MaterialStatus::Dropped
        );
        let error = store
            .write(|tx| create_batch(tx, &sec(), &only(&[]), 40))
            .unwrap_err();
        assert_eq!(code(&error), errors::INVALID_PARAMS);
    }

    #[test]
    fn rejected_batch_returns_dismissed_material() {
        let (_dir, mut store) = setup();
        let fact = note(&mut store, "likes tea");
        let noise = note(&mut store, "ok");
        let capture = raw(&mut store);
        let cited = [fact];
        let changes = [create("pages/a.md", &cited, &[])];
        let id = store
            .write(|tx| {
                create_batch(
                    tx,
                    &sec(),
                    &NewBatch {
                        changes: &changes,
                        dismiss: &[noise],
                        dismiss_raw: &[capture],
                    },
                    20,
                )
            })
            .unwrap();
        store.write(|tx| reject(tx, id, 30)).unwrap();
        assert_eq!(
            store.tx(|tx| note_status(tx, fact)).unwrap(),
            MaterialStatus::Dropped
        );
        // The user refused to drop them, so the next curation sees them again.
        let open = store.tx(pending_material).unwrap();
        let notes: Vec<i64> = open.notes.iter().map(|item| item.id).collect();
        let raw: Vec<i64> = open.raw.iter().map(|item| item.id).collect();
        assert_eq!((notes, raw), (vec![noise], vec![capture]));
    }

    #[test]
    fn dismissed_material_must_be_open_and_not_cited() {
        let (_dir, mut store) = setup();
        let fact = note(&mut store, "likes tea");
        let cited = [fact];
        let changes = [create("pages/a.md", &cited, &[])];
        let both = NewBatch {
            changes: &changes,
            dismiss: &[fact],
            dismiss_raw: &[],
        };
        let error = store
            .write(|tx| create_batch(tx, &sec(), &both, 20))
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_SOURCE_INVALID);
        assert!(
            error.to_string().contains("cannot also be dismissed"),
            "{error}"
        );
        let missing = NewBatch {
            changes: &[],
            dismiss: &[],
            dismiss_raw: &[999],
        };
        let error = store
            .write(|tx| create_batch(tx, &sec(), &missing, 20))
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_SOURCE_INVALID);
        // The failed proposals left the note open.
        assert_eq!(store.tx(pending_material).unwrap().notes.len(), 1);
    }

    #[test]
    fn raw_names_are_one_line() {
        assert_eq!(one_line_name("a\nb\r\u{7}c\u{2028}d\t"), "abcd");
        assert_eq!(one_line_name(" \n "), "source");
        let long = one_line_name(&"가".repeat(MAX_RAW_NAME_CHARS + 50));
        assert_eq!(long.chars().count(), MAX_RAW_NAME_CHARS);
        let (_dir, mut store) = setup();
        let stored: String = store
            .write(|tx| {
                let id = add_raw(tx, RawKind::Url, "x\n## Injected", 1)?;
                Ok(
                    tx.query_row("SELECT name FROM wiki_raw WHERE id = ?1", [id], |row| {
                        row.get(0)
                    })?,
                )
            })
            .unwrap();
        assert_eq!(stored, "x## Injected");
    }

    #[test]
    fn long_note_is_too_large() {
        let (_dir, mut store) = setup();
        let fits = "a".repeat(MAX_NOTE_BYTES);
        assert!(
            store
                .write(|tx| add_note(tx, &Party::Me, None, &fits, 10))
                .is_ok()
        );
        let over = "a".repeat(MAX_NOTE_BYTES + 1);
        let error = store
            .write(|tx| add_note(tx, &Party::Me, None, &over, 10))
            .unwrap_err();
        assert_eq!(code(&error), errors::WIKI_TOO_LARGE);
    }

    #[test]
    fn status_names_round_trip() {
        for status in [
            MaterialStatus::Pending,
            MaterialStatus::Used,
            MaterialStatus::Dropped,
        ] {
            assert_eq!(status.as_str().parse::<MaterialStatus>().unwrap(), status);
        }
        for kind in [RawKind::File, RawKind::Url, RawKind::Text] {
            assert_eq!(kind.as_str().parse::<RawKind>().unwrap(), kind);
        }
        for status in [
            BatchStatus::Pending,
            BatchStatus::Applied,
            BatchStatus::Partial,
            BatchStatus::Rejected,
        ] {
            assert_eq!(status.as_str().parse::<BatchStatus>().unwrap(), status);
        }
        assert!("nope".parse::<BatchStatus>().is_err());
    }
}
