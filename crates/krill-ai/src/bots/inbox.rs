//! The user's Inbox: items that need the user's attention.
//!
//! Operations take a [`Transaction`]; use [`Store::write`](krill_core::store::Store::write) for
//! mutations. Timestamps are Unix milliseconds supplied by the caller.

use std::str::FromStr;

use krill_protocol::errors;
use rusqlite::{OptionalExtension, Row, Transaction};

use krill_core::store::StoreError;

/// Error code for an inbox item that does not exist.
pub const INBOX_NOT_FOUND: &str = "inbox_not_found";

const COLUMNS: &str = "id, kind, title, body, ticket_id, job_id, agenda_id, message_id, bot, \
                       created_at, done_at, decision_id";

fn rejected(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

fn not_found(id: i64) -> StoreError {
    rejected(INBOX_NOT_FOUND, format!("inbox item {id} was not found"))
}

/// Why an item is in the Inbox.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InboxKind {
    /// A bot asked to notify the user.
    Notify,
    /// A ticket became blocked.
    TicketBlocked,
    /// A ticket was handed to the user.
    TicketToMe,
    /// An agenda reminder fired.
    Reminder,
    /// A scheduled job failed.
    JobFailed,
    /// A scheduled job was disabled after repeated failures.
    JobDisabled,
    /// A scheduled job could not run.
    JobBlocked,
    /// A message was refused for exceeding the hop limit.
    HopRefused,
    /// A required environment value is missing.
    EnvMissing,
    /// A wiki change batch waits for review.
    WikiBatch,
    /// Some changes of an applied wiki batch conflicted with edits made meanwhile.
    WikiConflict,
    /// Bot memory proposals are waiting for review.
    BotMemory,
    /// A malformed bot memory document is holding queued work entries.
    BotMemoryBroken,
    /// A decision bundle is awaiting answers.
    Decision,
}

impl InboxKind {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Notify => "notify",
            Self::TicketBlocked => "ticket_blocked",
            Self::TicketToMe => "ticket_to_me",
            Self::Reminder => "reminder",
            Self::JobFailed => "job_failed",
            Self::JobDisabled => "job_disabled",
            Self::JobBlocked => "job_blocked",
            Self::HopRefused => "hop_refused",
            Self::EnvMissing => "env_missing",
            Self::WikiBatch => "wiki_batch",
            Self::WikiConflict => "wiki_conflict",
            Self::BotMemory => "bot_memory",
            Self::BotMemoryBroken => "bot_memory_broken",
            Self::Decision => "decision",
        }
    }
}

impl FromStr for InboxKind {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "notify" => Ok(Self::Notify),
            "ticket_blocked" => Ok(Self::TicketBlocked),
            "ticket_to_me" => Ok(Self::TicketToMe),
            "reminder" => Ok(Self::Reminder),
            "job_failed" => Ok(Self::JobFailed),
            "job_disabled" => Ok(Self::JobDisabled),
            "job_blocked" => Ok(Self::JobBlocked),
            "hop_refused" => Ok(Self::HopRefused),
            "env_missing" => Ok(Self::EnvMissing),
            "wiki_batch" => Ok(Self::WikiBatch),
            "wiki_conflict" => Ok(Self::WikiConflict),
            "bot_memory" => Ok(Self::BotMemory),
            "bot_memory_broken" => Ok(Self::BotMemoryBroken),
            "decision" => Ok(Self::Decision),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown inbox kind {other}"),
            )),
        }
    }
}

/// An Inbox entry.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct InboxItem {
    /// Database identifier.
    pub id: i64,
    /// Why the item exists.
    pub kind: InboxKind,
    /// Short summary.
    pub title: String,
    /// Longer text, possibly empty.
    pub body: String,
    /// The related ticket.
    pub ticket_id: Option<i64>,
    /// The related job.
    pub job_id: Option<i64>,
    /// The related agenda item.
    pub agenda_id: Option<i64>,
    /// The related message.
    pub message_id: Option<i64>,
    /// The bot that caused the item.
    pub bot: Option<String>,
    /// Creation timestamp.
    pub created_at: i64,
    /// When the user dismissed it.
    pub done_at: Option<i64>,
    /// The related decision bundle.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision_id: Option<i64>,
}

/// Fields for a new Inbox item.
#[derive(Debug, Clone, Copy)]
pub struct NewInbox<'a> {
    /// Why the item exists.
    pub kind: InboxKind,
    /// Short summary.
    pub title: &'a str,
    /// Longer text.
    pub body: &'a str,
    /// The related ticket.
    pub ticket_id: Option<i64>,
    /// The related job.
    pub job_id: Option<i64>,
    /// The related agenda item.
    pub agenda_id: Option<i64>,
    /// The related message.
    pub message_id: Option<i64>,
    /// The bot that caused the item.
    pub bot: Option<&'a str>,
    /// The related decision bundle.
    pub decision_id: Option<i64>,
}

fn read(row: &Row<'_>) -> rusqlite::Result<InboxItem> {
    let kind: String = row.get(1)?;
    let kind = kind.parse().map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(1, rusqlite::types::Type::Text, Box::new(error))
    })?;
    Ok(InboxItem {
        id: row.get(0)?,
        kind,
        title: row.get(2)?,
        body: row.get(3)?,
        ticket_id: row.get(4)?,
        job_id: row.get(5)?,
        agenda_id: row.get(6)?,
        message_id: row.get(7)?,
        bot: row.get(8)?,
        created_at: row.get(9)?,
        done_at: row.get(10)?,
        decision_id: row.get(11)?,
    })
}

/// Adds an item to the Inbox.
///
/// # Errors
///
/// Returns a database error if the insert fails.
pub fn push(tx: &Transaction<'_>, new: &NewInbox<'_>, now: i64) -> Result<InboxItem, StoreError> {
    let sql = format!(
        "INSERT INTO inbox (kind, title, body, ticket_id, job_id, agenda_id, message_id, bot,
                            created_at, decision_id)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING {COLUMNS}"
    );
    Ok(tx.query_row(
        &sql,
        (
            new.kind.as_str(),
            new.title,
            new.body,
            new.ticket_id,
            new.job_id,
            new.agenda_id,
            new.message_id,
            new.bot,
            now,
            new.decision_id,
        ),
        read,
    )?)
}

pub(crate) fn update_body(tx: &Transaction<'_>, id: i64, body: &str) -> Result<(), StoreError> {
    if tx.execute("UPDATE inbox SET body = ?2 WHERE id = ?1", (id, body))? == 0 {
        return Err(not_found(id));
    }
    Ok(())
}

/// Lists items newest first, hiding dismissed ones unless requested.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn list(tx: &Transaction<'_>, include_done: bool) -> Result<Vec<InboxItem>, StoreError> {
    let filter = if include_done {
        ""
    } else {
        "WHERE done_at IS NULL"
    };
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM inbox {filter} ORDER BY id DESC"
    ))?;
    let items = query.query_map([], read)?.collect::<Result<_, _>>()?;
    Ok(items)
}

/// Looks an item up by id.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<InboxItem>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM inbox WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?)
}

/// Marks an item dismissed; dismissing it again keeps the first time.
///
/// # Errors
///
/// Returns `inbox_not_found` for an unknown id, or a database error.
pub fn done(tx: &Transaction<'_>, id: i64, now: i64) -> Result<InboxItem, StoreError> {
    tx.execute(
        "UPDATE inbox SET done_at = ?2 WHERE id = ?1 AND done_at IS NULL",
        (id, now),
    )
    .map(drop)?;
    get(tx, id)?.ok_or_else(|| not_found(id))
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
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
            "krill-inbox-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("session.db")).unwrap();
        (TempDb(dir), store)
    }

    fn new_item(kind: InboxKind, title: &str) -> NewInbox<'_> {
        NewInbox {
            decision_id: None,
            kind,
            title,
            body: "",
            ticket_id: None,
            job_id: None,
            agenda_id: None,
            message_id: None,
            bot: Some("web"),
        }
    }

    #[test]
    fn inbox_done_hides_item() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let first = push(tx, &new_item(InboxKind::Notify, "one"), 10)?;
                let second = push(tx, &new_item(InboxKind::JobFailed, "two"), 11)?;
                assert_eq!(second.bot.as_deref(), Some("web"));
                assert_eq!(done(tx, first.id, 20)?.done_at, Some(20));
                assert_eq!(done(tx, first.id, 30)?.done_at, Some(20));
                let open = list(tx, false)?;
                assert_eq!(
                    open.iter().map(|item| item.id).collect::<Vec<_>>(),
                    [second.id]
                );
                assert_eq!(list(tx, true)?.len(), 2);
                assert_eq!(
                    get(tx, first.id)?.map(|item| item.title),
                    Some("one".into())
                );
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn wiki_kinds_are_stored() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                for kind in [InboxKind::WikiBatch, InboxKind::WikiConflict] {
                    let item = push(tx, &new_item(kind, "wiki"), 10)?;
                    assert_eq!(get(tx, item.id)?.map(|item| item.kind), Some(kind));
                    assert_eq!(kind.as_str().parse::<InboxKind>()?, kind);
                }
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn unknown_item_uses_code() {
        let (_dir, mut store) = setup();
        let result = store.write(|tx| done(tx, 99, 1));
        match result {
            Err(StoreError::Orchestration { code, .. }) => assert_eq!(code, INBOX_NOT_FOUND),
            other => panic!("expected inbox_not_found, got {other:?}"),
        }
    }
}
