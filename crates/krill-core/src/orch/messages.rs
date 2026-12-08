//! Addressed message storage and FIFO terminal mailboxes.

use std::{fmt, str::FromStr};

use krill_protocol::api::TermId;
use rusqlite::types::ValueRef;
use rusqlite::{OptionalExtension, Row, Transaction, params};
use serde_json::Value;

use super::{collect, invalid, missing};
use crate::store::StoreError;

const COLUMNS: &str = "sequence, sender, recipient, recipient_terminal_id, run_id, type,
    subject, body, thread, payload, read, created_at, delivered_at";

/// A terminal or a logical orchestration address.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Address {
    /// Direct terminal address.
    Terminal(TermId),
    /// Dispatch worker address.
    Dispatch(i64),
    /// Run coordinator address.
    Run(i64),
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Terminal(id) => write!(f, "term:{id}"),
            Self::Dispatch(id) => write!(f, "dispatch:{id}"),
            Self::Run(id) => write!(f, "run:{id}"),
        }
    }
}

impl FromStr for Address {
    type Err = StoreError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let parse_error = || invalid(format!("invalid orchestration address: {text}"));
        let (kind, id) = text.split_once(':').ok_or_else(parse_error)?;
        match kind {
            "term" => id.parse().ok().filter(|&n| n > 0).map(Self::Terminal),
            "dispatch" => id.parse().ok().filter(|&n| n > 0).map(Self::Dispatch),
            "run" => id.parse().ok().filter(|&n| n > 0).map(Self::Run),
            _ => None,
        }
        .ok_or_else(parse_error)
    }
}

/// A message ready to store.
pub struct NewMessage<'a> {
    /// Logical sender.
    pub sender: Address,
    /// Logical recipient.
    pub recipient: Address,
    /// Explicit run for direct mail, or none to infer it from the addresses.
    pub run_id: Option<i64>,
    /// Message type used by mailbox filters.
    pub kind: &'a str,
    /// Short subject.
    pub subject: &'a str,
    /// Message body.
    pub body: &'a str,
    /// Sequence of the parent message, for replies.
    pub thread: Option<i64>,
    /// Optional structured payload.
    pub payload: Option<&'a Value>,
}

/// A persisted message and its read and delivery state.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Message {
    /// Stable FIFO sequence.
    pub sequence: i64,
    /// Original sender address.
    pub sender: String,
    /// Original recipient address.
    pub recipient: String,
    /// Terminal mailbox selected at insert time.
    pub recipient_terminal_id: TermId,
    /// Associated run, if any.
    pub run_id: Option<i64>,
    /// Message type.
    #[serde(rename = "type")]
    pub kind: String,
    /// Short subject.
    pub subject: String,
    /// Message body.
    pub body: String,
    /// Parent message sequence.
    pub thread: Option<i64>,
    /// Optional structured payload.
    pub payload: Option<Value>,
    /// Whether a consumer has taken the message.
    pub read: bool,
    /// Creation timestamp.
    pub created_at: i64,
    /// Timestamp of the pointer that announced this message.
    pub delivered_at: Option<i64>,
}

fn read(row: &Row<'_>) -> rusqlite::Result<Message> {
    Ok(Message {
        sequence: row.get(0)?,
        sender: row.get(1)?,
        recipient: row.get(2)?,
        recipient_terminal_id: row.get(3)?,
        run_id: row.get(4)?,
        kind: row.get(5)?,
        subject: row.get(6)?,
        body: row.get(7)?,
        thread: row.get(8)?,
        payload: if matches!(row.get_ref(9)?, ValueRef::Null) {
            None
        } else {
            Some(super::json(row, 9)?)
        },
        read: row.get(10)?,
        created_at: row.get(11)?,
        delivered_at: row.get(12)?,
    })
}

fn resolve(
    tx: &Transaction<'_>,
    address: Address,
) -> Result<(Option<TermId>, Option<i64>), StoreError> {
    match address {
        Address::Terminal(id) if id != 0 => Ok((Some(id), None)),
        Address::Terminal(_) => Err(invalid("terminal address must be positive")),
        Address::Dispatch(id) => tx
            .query_row(
                "SELECT terminal_id, run_id FROM dispatches WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, Some(row.get(1)?))),
            )
            .optional()?
            .ok_or_else(|| missing("dispatch", id)),
        Address::Run(id) => tx
            .query_row(
                "SELECT coordinator_terminal_id FROM runs WHERE id = ?1",
                [id],
                |row| Ok((Some(row.get(0)?), Some(id))),
            )
            .optional()?
            .ok_or_else(|| missing("run", id)),
    }
}

/// Resolves an address to a terminal ID.
///
/// # Errors
///
/// Rejects invalid addresses and absent or unbound targets, or returns a database error.
pub fn resolve_address(tx: &Transaction<'_>, address: Address) -> Result<TermId, StoreError> {
    resolve(tx, address)?
        .0
        .ok_or_else(|| invalid(format!("{address} has no terminal yet")))
}

/// Inserts a message into the recipient's resolved terminal mailbox and returns its sequence.
///
/// # Errors
///
/// Rejects unresolved addresses and returns database errors.
pub fn insert(tx: &Transaction<'_>, message: &NewMessage<'_>, now: i64) -> Result<i64, StoreError> {
    let (_, sender_run) = resolve(tx, message.sender)?;
    let (terminal, recipient_run) = resolve(tx, message.recipient)?;
    let terminal =
        terminal.ok_or_else(|| invalid(format!("{} has no terminal yet", message.recipient)))?;
    let run_id = message.run_id.or(recipient_run).or(sender_run);
    let payload = message.payload.map(serde_json::to_string).transpose()?;
    Ok(tx.query_row(
        "INSERT INTO messages (sender, recipient, recipient_terminal_id, run_id, type,
                               subject, body, thread, payload, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING sequence",
        params![
            message.sender.to_string(),
            message.recipient.to_string(),
            terminal,
            run_id,
            message.kind,
            message.subject,
            message.body,
            message.thread,
            payload,
            now
        ],
        |row| row.get(0),
    )?)
}

/// Selects message types and bounds a FIFO batch. An empty type list matches all types.
pub struct Batch<'a> {
    /// Allowed message types.
    pub types: &'a [&'a str],
    /// Maximum number of messages to return.
    pub limit: u32,
}

const TYPE_FILTER: &str =
    "(json_array_length(?2) = 0 OR type IN (SELECT value FROM json_each(?2)))";

/// Consumes one FIFO batch and marks it read in the same transaction.
///
/// # Errors
///
/// Returns a database error if the selection or update fails.
pub fn check(
    tx: &Transaction<'_>,
    terminal: TermId,
    batch: &Batch<'_>,
) -> Result<Vec<Message>, StoreError> {
    let mut query = tx.prepare(&format!(
        "UPDATE messages SET read = 1 WHERE sequence IN (
            SELECT sequence FROM messages WHERE recipient_terminal_id = ?1 AND read = 0
                AND {TYPE_FILTER} ORDER BY sequence LIMIT ?3
        ) RETURNING {COLUMNS}"
    ))?;
    let mut rows = collect(
        &mut query,
        params![terminal, serde_json::to_string(batch.types)?, batch.limit],
        read,
    )?;
    // SQLite does not order RETURNING rows even when the selection is ordered.
    rows.sort_unstable_by_key(|message| message.sequence);
    Ok(rows)
}

/// Reads one FIFO batch of unread messages without consuming it.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn peek(
    tx: &Transaction<'_>,
    terminal: TermId,
    batch: &Batch<'_>,
) -> Result<Vec<Message>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM messages WHERE recipient_terminal_id = ?1 AND read = 0
         AND {TYPE_FILTER} ORDER BY sequence LIMIT ?3"
    ))?;
    collect(
        &mut query,
        params![terminal, serde_json::to_string(batch.types)?, batch.limit],
        read,
    )
}

/// Lists mailbox history including read mail, starting after the given sequence.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn inbox(
    tx: &Transaction<'_>,
    terminal: TermId,
    after: i64,
    limit: u32,
) -> Result<Vec<Message>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM messages WHERE recipient_terminal_id = ?1 AND sequence > ?2
         ORDER BY sequence LIMIT ?3"
    ))?;
    collect(&mut query, (terminal, after, limit), read)
}

/// Returns the number of unread messages in a terminal mailbox.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn unread_count(tx: &Transaction<'_>, terminal: TermId) -> Result<u64, StoreError> {
    Ok(tx.query_row(
        "SELECT COUNT(*) FROM messages WHERE recipient_terminal_id = ?1 AND read = 0",
        [terminal],
        |row| unsigned(row, 0),
    )?)
}

/// A snapshot allowing a waker to suppress redundant pointers.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct PointerState {
    /// Number of unread messages.
    pub unread: u64,
    /// Whether any unread message has already been announced by a pointer.
    pub pointer_outstanding: bool,
    /// The largest unread sequence in this snapshot, or zero if empty.
    pub through: u64,
}

/// Returns the unread count, outstanding flag and sequence watermark together.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn pointer_state(tx: &Transaction<'_>, terminal: TermId) -> Result<PointerState, StoreError> {
    Ok(tx.query_row(
        "SELECT COUNT(*), COALESCE(MAX(delivered_at IS NOT NULL), 0), COALESCE(MAX(sequence), 0)
         FROM messages WHERE recipient_terminal_id = ?1 AND read = 0",
        [terminal],
        |row| {
            Ok(PointerState {
                unread: unsigned(row, 0)?,
                pointer_outstanding: row.get(1)?,
                through: unsigned(row, 2)?,
            })
        },
    )?)
}

/// Records successful pointer delivery for unread messages through a snapshot watermark.
///
/// The wake engine serializes pointer submission per terminal. Mail that arrives
/// later remains undelivered and already announced mail keeps its original timestamp.
///
/// # Errors
///
/// Returns a database error if the update fails.
pub fn mark_pointer_delivered(
    tx: &Transaction<'_>,
    terminal: TermId,
    through: u64,
    now: i64,
) -> Result<usize, StoreError> {
    let through = i64::try_from(through).map_err(|_| invalid("invalid mailbox sequence"))?;
    Ok(tx.execute(
        "UPDATE messages SET delivered_at = ?3 WHERE recipient_terminal_id = ?1
         AND sequence <= ?2 AND read = 0 AND delivered_at IS NULL",
        (terminal, through, now),
    )?)
}

fn unsigned(row: &Row<'_>, index: usize) -> rusqlite::Result<u64> {
    let value: i64 = row.get(index)?;
    u64::try_from(value).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(index, value))
}

/// Reads a message by its sequence for a reply.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, sequence: i64) -> Result<Option<Message>, StoreError> {
    Ok(tx.query_row(
        &format!("SELECT {COLUMNS} FROM messages WHERE sequence = ?1 AND recipient_terminal_id IS NOT NULL"),
        [sequence], read,
    ).optional()?)
}
