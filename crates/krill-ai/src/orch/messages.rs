//! Addressed message storage and FIFO terminal mailboxes.

use std::{fmt, str::FromStr};

use krill_protocol::api::TermId;
use rusqlite::types::ValueRef;
use rusqlite::{OptionalExtension, Row, Transaction, params};
use serde_json::Value;

use super::{collect, invalid, missing};
use krill_core::store::StoreError;

const COLUMNS: &str = "sequence, sender, recipient, recipient_terminal_id, run_id, type,
    subject, body, thread, payload, read, created_at, delivered_at";

/// A terminal or a logical orchestration address.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Address {
    /// Direct terminal address.
    Terminal(TermId),
    /// Dispatch worker address.
    Dispatch(i64),
    /// Run coordinator address.
    Run(i64),
    /// A bot's mailbox, resolved to its Home Chat terminal.
    Bot(String),
    /// The human user, who has no mailbox and only appears as a sender.
    User,
}

impl fmt::Display for Address {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Terminal(id) => write!(f, "term:{id}"),
            Self::Dispatch(id) => write!(f, "dispatch:{id}"),
            Self::Run(id) => write!(f, "run:{id}"),
            Self::Bot(name) => write!(f, "bot:{name}"),
            Self::User => f.write_str("me"),
        }
    }
}

impl FromStr for Address {
    type Err = StoreError;

    fn from_str(text: &str) -> Result<Self, Self::Err> {
        let parse_error = || invalid(format!("invalid orchestration address: {text}"));
        let (kind, id) = text.split_once(':').ok_or_else(parse_error)?;
        if kind == "bot" {
            return crate::bots::registry::validate_name(id)
                .map(|()| Self::Bot(id.to_owned()))
                .map_err(|_| parse_error());
        }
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
    /// Number of bot-to-bot hops behind this message; see [`crate::bots::hop`].
    pub hop: u32,
    /// Whether the message should wake the recipient; `false` stores a quiet note.
    pub wake: bool,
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
    address: &Address,
) -> Result<(Option<TermId>, Option<i64>), StoreError> {
    match *address {
        Address::Terminal(id) if id != 0 => Ok((Some(id), None)),
        Address::Terminal(_) => Err(invalid("terminal address must be positive")),
        Address::User => Ok((None, None)),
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
        Address::Bot(ref name) => Ok((
            tx.query_row(
                "SELECT home_terminal FROM bots WHERE name = ?1",
                [name],
                |row| row.get::<_, Option<TermId>>(0),
            )
            .optional()?
            .flatten(),
            None,
        )),
    }
}

/// Resolves an address to a terminal ID.
///
/// # Errors
///
/// Rejects invalid addresses and absent or unbound targets, or returns a database error.
pub fn resolve_address(tx: &Transaction<'_>, address: &Address) -> Result<TermId, StoreError> {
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
    let (terminal, _) = resolve(tx, &message.recipient)?;
    let terminal =
        terminal.ok_or_else(|| invalid(format!("{} has no terminal yet", message.recipient)))?;
    insert_into(tx, message, terminal, now)
}

/// Mailbox placeholder for bot mail that has no Home Chat yet.
const UNBOUND_MAILBOX: TermId = 0;

/// Inserts a message even when the recipient bot has no Home Chat yet.
///
/// Mail for a bot without a Home Chat is stored in mailbox `0` and moved by
/// [`rebind_bot_mail`] once the Home Chat exists. Other addresses behave like [`insert`].
///
/// # Errors
///
/// Rejects unknown dispatches and runs and returns database errors.
pub fn insert_pending(
    tx: &Transaction<'_>,
    message: &NewMessage<'_>,
    now: i64,
) -> Result<i64, StoreError> {
    let (terminal, _) = resolve(tx, &message.recipient)?;
    match (&message.recipient, terminal) {
        (_, Some(terminal)) => insert_into(tx, message, terminal, now),
        (Address::Bot(_), None) => insert_into(tx, message, UNBOUND_MAILBOX, now),
        (recipient, None) => Err(invalid(format!("{recipient} has no terminal yet"))),
    }
}

fn insert_into(
    tx: &Transaction<'_>,
    message: &NewMessage<'_>,
    terminal: TermId,
    now: i64,
) -> Result<i64, StoreError> {
    let (_, sender_run) = resolve(tx, &message.sender)?;
    let (_, recipient_run) = resolve(tx, &message.recipient)?;
    let run_id = message.run_id.or(recipient_run).or(sender_run);
    let payload = message.payload.map(serde_json::to_string).transpose()?;
    Ok(tx.query_row(
        "INSERT INTO messages (sender, recipient, recipient_terminal_id, run_id, type,
                               subject, body, thread, payload, created_at, hop, wake)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12) RETURNING sequence",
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
            now,
            message.hop,
            message.wake
        ],
        |row| row.get(0),
    )?)
}

/// Moves unread mail waiting for a bot into its new Home Chat mailbox.
///
/// Returns the number of messages moved.
///
/// # Errors
///
/// Returns a database error if the update fails.
pub fn rebind_bot_mail(tx: &Transaction<'_>, bot: &str, terminal: i64) -> Result<u64, StoreError> {
    let moved = tx.execute(
        "UPDATE messages SET recipient_terminal_id = ?2
         WHERE recipient = ?1 AND recipient_terminal_id = ?3 AND read = 0",
        params![format!("bot:{bot}"), terminal, UNBOUND_MAILBOX],
    )?;
    Ok(u64::try_from(moved).unwrap_or(u64::MAX))
}

/// Returns a bot's unread mail from a Home Chat that ended to the unbound mailbox.
///
/// Delivery marks are cleared because the ended Home Chat never submitted the text, so a
/// later [`rebind_bot_mail`] lets the next Home Chat receive it. Returns the number moved.
///
/// # Errors
///
/// Returns a database error if the update fails.
pub fn reclaim_bot_mail(tx: &Transaction<'_>, bot: &str, terminal: i64) -> Result<u64, StoreError> {
    let moved = tx.execute(
        "UPDATE messages SET recipient_terminal_id = ?3, delivered_at = NULL
         WHERE recipient = ?1 AND recipient_terminal_id = ?2 AND read = 0",
        params![format!("bot:{bot}"), terminal, UNBOUND_MAILBOX],
    )?;
    Ok(u64::try_from(moved).unwrap_or(u64::MAX))
}

/// Lists unread messages that do not wake the terminal, oldest first.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn quiet_notes(tx: &Transaction<'_>, terminal: i64) -> Result<Vec<Message>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM messages
         WHERE recipient_terminal_id = ?1 AND read = 0 AND wake = 0 ORDER BY sequence"
    ))?;
    collect(&mut query, [terminal], read)
}

/// Marks the given messages read.
///
/// # Errors
///
/// Returns a database error if the update fails.
pub fn mark_read(tx: &Transaction<'_>, sequences: &[i64]) -> Result<(), StoreError> {
    let mut update = tx.prepare("UPDATE messages SET read = 1 WHERE sequence = ?1")?;
    for sequence in sequences {
        let _done = update.execute([sequence])?;
    }
    Ok(())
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
         FROM messages WHERE recipient_terminal_id = ?1 AND read = 0 AND wake = 1",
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
         AND sequence <= ?2 AND read = 0 AND wake = 1 AND delivered_at IS NULL",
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

const RETURN_BATCH: u32 = 32;
const RETURN_SUBJECT: &str = "Unread worker mail returned";

pub(super) fn return_unread(
    tx: &Transaction<'_>,
    dispatch: &super::dispatches::Dispatch,
    coordinator: TermId,
    reason: &str,
    now: i64,
) -> Result<(), StoreError> {
    let Some(terminal) = dispatch.terminal_id else {
        return Ok(());
    };
    let batch = Batch {
        types: &[],
        limit: RETURN_BATCH,
    };
    loop {
        let unread = peek(tx, terminal, &batch)?;
        if unread.is_empty() {
            return Ok(());
        }
        for original in unread {
            let recipient = return_address(tx, &original.sender, terminal, coordinator)?;
            let payload = serde_json::json!({
                "returned_sequence": original.sequence,
                "subject": original.subject,
                "reason": reason,
            });
            let returned = NewMessage {
                sender: Address::Dispatch(dispatch.id),
                recipient,
                run_id: Some(dispatch.run_id),
                kind: "escalation",
                subject: RETURN_SUBJECT,
                body: &original.body,
                thread: Some(original.sequence),
                payload: Some(&payload),
                hop: 0,
                wake: true,
            };
            let _returned = insert_pending(tx, &returned, now)?;
            mark_read(tx, &[original.sequence])?;
        }
    }
}

fn return_address(
    tx: &Transaction<'_>,
    sender: &str,
    terminal: TermId,
    coordinator: TermId,
) -> Result<Address, StoreError> {
    let fallback = Address::Terminal(coordinator);
    let Ok(sender) = sender.parse::<Address>() else {
        return Ok(fallback);
    };
    match resolve(tx, &sender) {
        Ok((Some(id), _)) if id != terminal => Ok(sender),
        Ok((None, _)) if matches!(sender, Address::Bot(_)) => Ok(sender),
        Ok(_) | Err(StoreError::Orchestration { .. }) => Ok(fallback),
        Err(error) => Err(error),
    }
}

/// Reads a bounded page of terminal mailboxes to notify for a confirmed worker exit.
///
/// # Errors
///
/// Returns a storage error if the returned mail cannot be queried.
pub fn returned_to(
    tx: &Transaction<'_>,
    dispatch: i64,
    after: TermId,
) -> Result<Vec<TermId>, StoreError> {
    let mut query = tx.prepare(
        "SELECT DISTINCT recipient_terminal_id FROM messages
         WHERE sender = ?1 AND subject = ?2 AND recipient_terminal_id > ?3 AND read = 0
         ORDER BY recipient_terminal_id LIMIT ?4",
    )?;
    collect(
        &mut query,
        (
            Address::Dispatch(dispatch).to_string(),
            RETURN_SUBJECT,
            after,
            RETURN_BATCH,
        ),
        |row| row.get(0),
    )
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use crate::bots::registry::{BotAgent, BotRole, NewBot, create, set_home_terminal};
    use krill_core::store::Store;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(std::path::PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-msg-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("session.db")).unwrap();
        (TempDb(dir), store)
    }

    fn add_bot(tx: &Transaction<'_>) {
        let bot = NewBot {
            name: "web",
            display_name: "web",
            role: BotRole::Member,
            agent: BotAgent::Claude,
            model: None,
            home: Path::new("/home/krill"),
            env: None,
        };
        drop(create(tx, &bot, 1).unwrap());
    }

    fn note(wake: bool) -> NewMessage<'static> {
        NewMessage {
            sender: Address::Terminal(9),
            recipient: Address::Bot("web".into()),
            run_id: None,
            kind: "note",
            subject: "s",
            body: "b",
            thread: None,
            payload: None,
            hop: 0,
            wake,
        }
    }

    #[test]
    fn bot_address_round_trips() {
        let address: Address = "bot:web".parse().unwrap();
        assert_eq!(address, Address::Bot("web".into()));
        assert_eq!(address.to_string(), "bot:web");
        assert!("bot:me".parse::<Address>().is_err());
        assert!("bot:".parse::<Address>().is_err());
    }

    #[test]
    fn mail_to_bot_without_home_is_kept_and_rebound() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                add_bot(tx);
                assert!(insert(tx, &note(true), 10).is_err());
                let _done = insert_pending(tx, &note(true), 10)?;
                assert_eq!(rebind_bot_mail(tx, "web", 7)?, 1);
                set_home_terminal(tx, "web", Some(7))?;
                let batch = Batch {
                    types: &[],
                    limit: 10,
                };
                let got = check(tx, 7, &batch)?;
                assert_eq!(got.len(), 1);
                assert_eq!(got[0].recipient, "bot:web");
                let _done = insert(tx, &note(true), 11)?;
                assert_eq!(peek(tx, 7, &batch)?.len(), 1);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn mail_for_ended_home_chat_is_reclaimed() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                add_bot(tx);
                set_home_terminal(tx, "web", Some(7))?;
                let sequence = insert(tx, &note(true), 10)?;
                let through = u64::try_from(sequence).unwrap();
                assert_eq!(mark_pointer_delivered(tx, 7, through, 11)?, 1);
                assert_eq!(reclaim_bot_mail(tx, "web", 7)?, 1);
                assert_eq!(rebind_bot_mail(tx, "web", 8)?, 1);
                let state = pointer_state(tx, 8)?;
                assert_eq!((state.unread, state.pointer_outstanding), (1, false));
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn quiet_notes_do_not_raise_pointer() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                add_bot(tx);
                set_home_terminal(tx, "web", Some(7))?;
                let quiet = insert(tx, &note(false), 10)?;
                let state = pointer_state(tx, 7)?;
                assert_eq!((state.unread, state.through), (0, 0));
                assert_eq!(mark_pointer_delivered(tx, 7, 100, 11)?, 0);
                assert_eq!(quiet_notes(tx, 7)?.len(), 1);
                mark_read(tx, &[quiet])?;
                assert!(quiet_notes(tx, 7)?.is_empty());
                let _done = insert(tx, &note(true), 12)?;
                assert_eq!(pointer_state(tx, 7)?.unread, 1);
                Ok(())
            })
            .unwrap();
    }
}
