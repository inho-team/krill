//! Krill's own agenda: events, deadlines, and reminders, with ticket deadlines merged in.
//!
//! Operations take a [`Transaction`]; use [`Store::write`](krill_core::store::Store::write) for
//! mutations. Times are Unix milliseconds in UTC. Reminders live only in `agenda_reminders` as
//! absolute times; relative offsets such as `-15m` are resolved by the caller.

use std::str::FromStr;

use krill_protocol::errors;
use rusqlite::{OptionalExtension, Row, Transaction};

use super::Party;
use krill_core::store::StoreError;

/// Error code for an agenda item that does not exist.
pub const AGENDA_NOT_FOUND: &str = "agenda_not_found";
/// Error code for an agenda request that is malformed.
pub const AGENDA_INVALID: &str = "agenda_invalid";

const COLUMNS: &str = "id, title, kind, starts_at, ends_at, all_day, ticket_id, note, \
                       created_by, source";

fn rejected(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

fn not_found(id: i64) -> StoreError {
    rejected(AGENDA_NOT_FOUND, format!("agenda item {id} was not found"))
}

fn invalid(message: impl Into<String>) -> StoreError {
    rejected(AGENDA_INVALID, message)
}

/// What an agenda item represents.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AgendaKind {
    /// Something that happens at a time or over a span.
    Event,
    /// Something that is due.
    Deadline,
    /// A standalone reminder.
    Reminder,
}

impl AgendaKind {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Event => "event",
            Self::Deadline => "deadline",
            Self::Reminder => "reminder",
        }
    }
}

impl FromStr for AgendaKind {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "event" => Ok(Self::Event),
            "deadline" => Ok(Self::Deadline),
            "reminder" => Ok(Self::Reminder),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown agenda kind {other}"),
            )),
        }
    }
}

/// An agenda entry.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct AgendaItem {
    /// Database identifier; `None` for a ticket deadline merged in by [`range`].
    pub id: Option<i64>,
    /// Short summary.
    pub title: String,
    /// What the item represents.
    pub kind: AgendaKind,
    /// Start time.
    pub starts_at: i64,
    /// End time, when the item spans a period.
    pub ends_at: Option<i64>,
    /// Whether the item covers whole days.
    pub all_day: bool,
    /// Absolute reminder times, ascending.
    pub reminders: Vec<i64>,
    /// The ticket this item relates to.
    pub ticket_id: Option<i64>,
    /// Free-form note.
    pub note: Option<String>,
    /// Who created it.
    pub created_by: Party,
    /// Where it came from; `krill` for items made here.
    pub source: String,
}

/// Fields for a new agenda item.
#[derive(Debug, Clone, Copy)]
pub struct NewAgenda<'a> {
    /// Short summary; must not be blank.
    pub title: &'a str,
    /// What the item represents.
    pub kind: AgendaKind,
    /// Start time.
    pub starts_at: i64,
    /// End time; must not precede the start.
    pub ends_at: Option<i64>,
    /// Whether the item covers whole days.
    pub all_day: bool,
    /// Absolute reminder times.
    pub reminders: &'a [i64],
    /// A ticket the item relates to.
    pub ticket_id: Option<i64>,
    /// Free-form note.
    pub note: &'a str,
    /// Who creates it.
    pub created_by: &'a Party,
    /// Where it came from.
    pub source: &'a str,
}

/// Fields to change on an agenda item; `None` leaves a field as is.
#[derive(Debug, Clone, Copy, Default)]
pub struct AgendaPatch<'a> {
    /// New title.
    pub title: Option<&'a str>,
    /// New kind.
    pub kind: Option<AgendaKind>,
    /// New start time.
    pub starts_at: Option<i64>,
    /// New end time; `Some(None)` clears it.
    pub ends_at: Option<Option<i64>>,
    /// New all-day flag.
    pub all_day: Option<bool>,
    /// New note.
    pub note: Option<&'a str>,
    /// Replacement reminder times; both sent and unsent reminders are replaced.
    pub reminders: Option<&'a [i64]>,
}

fn conversion(
    column: usize,
    error: impl std::error::Error + Send + Sync + 'static,
) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(column, rusqlite::types::Type::Text, Box::new(error))
}

fn parse_column<T>(row: &Row<'_>, column: usize) -> rusqlite::Result<T>
where
    T: FromStr,
    T::Err: std::error::Error + Send + Sync + 'static,
{
    let text: String = row.get(column)?;
    text.parse().map_err(|error| conversion(column, error))
}

fn read(row: &Row<'_>) -> rusqlite::Result<AgendaItem> {
    let note: String = row.get(7)?;
    let all_day: i64 = row.get(5)?;
    Ok(AgendaItem {
        id: Some(row.get(0)?),
        title: row.get(1)?,
        kind: parse_column(row, 2)?,
        starts_at: row.get(3)?,
        ends_at: row.get(4)?,
        all_day: all_day != 0,
        reminders: Vec::new(),
        ticket_id: row.get(6)?,
        note: Some(note).filter(|text| !text.is_empty()),
        created_by: parse_column(row, 8)?,
        source: row.get(9)?,
    })
}

fn with_reminders(tx: &Transaction<'_>, mut item: AgendaItem) -> Result<AgendaItem, StoreError> {
    if let Some(id) = item.id {
        let mut query =
            tx.prepare("SELECT at FROM agenda_reminders WHERE agenda_id = ?1 ORDER BY at, id")?;
        item.reminders = query
            .query_map([id], |row| row.get(0))?
            .collect::<Result<_, _>>()?;
    }
    Ok(item)
}

fn clean_title(title: &str) -> Result<String, StoreError> {
    let title = title.trim();
    if title.is_empty() {
        return Err(invalid("title must not be blank"));
    }
    Ok(title.to_owned())
}

fn check_span(starts_at: i64, ends_at: Option<i64>) -> Result<(), StoreError> {
    match ends_at {
        Some(end) if end < starts_at => Err(invalid("ends_at must not be before starts_at")),
        _ => Ok(()),
    }
}

fn check_ticket(tx: &Transaction<'_>, ticket_id: Option<i64>) -> Result<(), StoreError> {
    let Some(id) = ticket_id else {
        return Ok(());
    };
    let exists = tx
        .query_row("SELECT 1 FROM tickets WHERE id = ?1", [id], |_| Ok(()))
        .optional()?
        .is_some();
    if exists {
        Ok(())
    } else {
        Err(invalid(format!("ticket {id} was not found")))
    }
}

fn replace_reminders(tx: &Transaction<'_>, id: i64, reminders: &[i64]) -> Result<(), StoreError> {
    tx.execute("DELETE FROM agenda_reminders WHERE agenda_id = ?1", [id])
        .map(drop)?;
    for at in reminders {
        tx.execute(
            "INSERT INTO agenda_reminders (agenda_id, at) VALUES (?1, ?2)",
            (id, at),
        )
        .map(drop)?;
    }
    Ok(())
}

/// Adds an agenda item.
///
/// # Errors
///
/// Returns `agenda_invalid` for a blank title, an end before the start, or an unknown ticket,
/// or a database error.
pub fn add(tx: &Transaction<'_>, new: &NewAgenda<'_>, now: i64) -> Result<AgendaItem, StoreError> {
    let title = clean_title(new.title)?;
    check_span(new.starts_at, new.ends_at)?;
    check_ticket(tx, new.ticket_id)?;
    let id: i64 = tx.query_row(
        "INSERT INTO agenda (title, kind, starts_at, ends_at, all_day, ticket_id, note,
                             created_by, source, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id",
        (
            &title,
            new.kind.as_str(),
            new.starts_at,
            new.ends_at,
            i64::from(new.all_day),
            new.ticket_id,
            new.note,
            new.created_by.to_string(),
            new.source,
            now,
        ),
        |row| row.get(0),
    )?;
    replace_reminders(tx, id, new.reminders)?;
    get(tx, id)?.ok_or_else(|| not_found(id))
}

/// Looks an agenda item up by id.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<AgendaItem>, StoreError> {
    let item = tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM agenda WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?;
    item.map(|item| with_reminders(tx, item)).transpose()
}

/// Changes an agenda item.
///
/// A new start without new reminders shifts the existing reminders by the same amount; a
/// reminder that was already sent fires again when the shift moves it past `now`.
///
/// # Errors
///
/// Returns `agenda_not_found` for an unknown id, `agenda_invalid` for a blank title or an end
/// before the start, or a database error.
pub fn update(
    tx: &Transaction<'_>,
    id: i64,
    patch: &AgendaPatch<'_>,
    now: i64,
) -> Result<AgendaItem, StoreError> {
    let current = get(tx, id)?.ok_or_else(|| not_found(id))?;
    let title = match patch.title {
        Some(title) => clean_title(title)?,
        None => current.title,
    };
    let starts_at = patch.starts_at.unwrap_or(current.starts_at);
    let ends_at = patch.ends_at.unwrap_or(current.ends_at);
    check_span(starts_at, ends_at)?;
    tx.execute(
        "UPDATE agenda SET title = ?2, kind = ?3, starts_at = ?4, ends_at = ?5, all_day = ?6,
                           note = ?7
         WHERE id = ?1",
        (
            id,
            &title,
            patch.kind.unwrap_or(current.kind).as_str(),
            starts_at,
            ends_at,
            i64::from(patch.all_day.unwrap_or(current.all_day)),
            patch.note.unwrap_or(current.note.as_deref().unwrap_or("")),
        ),
    )
    .map(drop)?;
    if let Some(reminders) = patch.reminders {
        replace_reminders(tx, id, reminders)?;
    } else if starts_at != current.starts_at {
        // Reminders are stored as absolute times but mean "this long before the start", so
        // moving the start moves them too. A sent reminder moved into the future is due again,
        // so a postponed meeting still gets its reminder.
        tx.execute(
            "UPDATE agenda_reminders
             SET at = at + ?2, sent_at = CASE WHEN at + ?2 > ?3 THEN NULL ELSE sent_at END
             WHERE agenda_id = ?1",
            (id, starts_at.saturating_sub(current.starts_at), now),
        )
        .map(drop)?;
    }
    get(tx, id)?.ok_or_else(|| not_found(id))
}

/// Removes an agenda item and its reminders.
///
/// # Errors
///
/// Returns `agenda_not_found` for an unknown id, or a database error.
pub fn remove(tx: &Transaction<'_>, id: i64) -> Result<(), StoreError> {
    if tx.execute("DELETE FROM agenda WHERE id = ?1", [id])? == 0 {
        return Err(not_found(id));
    }
    Ok(())
}

fn deadline_from_ticket(row: &Row<'_>) -> rusqlite::Result<AgendaItem> {
    Ok(AgendaItem {
        id: None,
        title: row.get(1)?,
        kind: AgendaKind::Deadline,
        starts_at: row.get(2)?,
        ends_at: None,
        all_day: false,
        reminders: Vec::new(),
        ticket_id: Some(row.get(0)?),
        note: None,
        created_by: parse_column(row, 3)?,
        source: "krill".to_owned(),
    })
}

/// Lists items starting within `[from, to)`, merging open tickets' deadlines, by start time.
///
/// Ticket deadlines come back as [`AgendaKind::Deadline`] items with `id: None`.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn range(tx: &Transaction<'_>, from: i64, to: i64) -> Result<Vec<AgendaItem>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM agenda WHERE starts_at >= ?1 AND starts_at < ?2"
    ))?;
    let rows = query.query_map((from, to), read)?;
    let mut items = Vec::new();
    for row in rows {
        items.push(with_reminders(tx, row?)?);
    }
    let mut tickets = tx.prepare(
        "SELECT id, title, due_at, created_by FROM tickets
         WHERE due_at >= ?1 AND due_at < ?2 AND status NOT IN ('done', 'cancelled')",
    )?;
    for row in tickets.query_map((from, to), deadline_from_ticket)? {
        items.push(row?);
    }
    items.sort_by_key(|item| (item.starts_at, item.id));
    Ok(items)
}

/// Lists unsent reminders due at or before `through`, earliest first.
///
/// Each entry pairs the reminder id with its item.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn due_reminders(
    tx: &Transaction<'_>,
    through: i64,
) -> Result<Vec<(i64, AgendaItem)>, StoreError> {
    let mut query = tx.prepare(
        "SELECT id, agenda_id FROM agenda_reminders
         WHERE sent_at IS NULL AND at <= ?1 ORDER BY at, id",
    )?;
    let pairs: Vec<(i64, i64)> = query
        .query_map([through], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    let mut due = Vec::new();
    for (reminder, agenda) in pairs {
        if let Some(item) = get(tx, agenda)? {
            due.push((reminder, item));
        }
    }
    Ok(due)
}

/// Marks a reminder as sent so it never fires again.
///
/// # Errors
///
/// Returns `agenda_not_found` when no unsent reminder has that id, or a database error.
pub fn mark_reminded(tx: &Transaction<'_>, reminder_id: i64, now: i64) -> Result<(), StoreError> {
    let changed = tx.execute(
        "UPDATE agenda_reminders SET sent_at = ?2 WHERE id = ?1 AND sent_at IS NULL",
        (reminder_id, now),
    )?;
    if changed == 0 {
        return Err(not_found(reminder_id));
    }
    Ok(())
}

/// Returns the earliest time of any unsent reminder.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn next_reminder_at(tx: &Transaction<'_>) -> Result<Option<i64>, StoreError> {
    Ok(tx.query_row(
        "SELECT MIN(at) FROM agenda_reminders WHERE sent_at IS NULL",
        [],
        |row| row.get(0),
    )?)
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use crate::bots::tickets::{self, NewTicket};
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
            "krill-agenda-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("session.db")).unwrap();
        (TempDb(dir), store)
    }

    fn new_item<'a>(title: &'a str, starts_at: i64, reminders: &'a [i64]) -> NewAgenda<'a> {
        NewAgenda {
            title,
            kind: AgendaKind::Event,
            starts_at,
            ends_at: None,
            all_day: false,
            reminders,
            ticket_id: None,
            note: "",
            created_by: &Party::Me,
            source: "krill",
        }
    }

    fn assert_code<T: std::fmt::Debug>(result: Result<T, StoreError>, expected: &str) {
        match result {
            Err(StoreError::Orchestration { code, .. }) => assert_eq!(code, expected),
            other => panic!("expected {expected}, got {other:?}"),
        }
    }

    #[test]
    fn range_merges_ticket_deadlines() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                drop(add(tx, &new_item("standup", 2_000, &[1_000]), 1)?);
                drop(add(tx, &new_item("outside", 9_000, &[]), 1)?);
                let open = tickets::create(
                    tx,
                    &NewTicket {
                        title: "ship",
                        due_at: Some(1_500),
                        ..NewTicket::default()
                    },
                    &Party::Me,
                    1,
                )?;
                let done = tickets::create(
                    tx,
                    &NewTicket {
                        title: "old",
                        due_at: Some(1_600),
                        ..NewTicket::default()
                    },
                    &Party::Me,
                    1,
                )?;
                drop(tickets::update(
                    tx,
                    done.ticket.id,
                    &tickets::TicketPatch {
                        status: Some(tickets::TicketStatus::Done),
                        ..tickets::TicketPatch::default()
                    },
                    &Party::Me,
                    2,
                )?);
                let items = range(tx, 1_000, 3_000)?;
                assert_eq!(items.len(), 2);
                assert_eq!(items[0].id, None);
                assert_eq!(items[0].kind, AgendaKind::Deadline);
                assert_eq!(items[0].title, "ship");
                assert_eq!(items[0].ticket_id, Some(open.ticket.id));
                assert_eq!(items[0].source, "krill");
                assert_eq!(items[1].title, "standup");
                assert_eq!(items[1].reminders, vec![1_000]);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn reminders_fire_once() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                drop(add(tx, &new_item("call", 5_000, &[1_000, 4_000]), 1)?);
                let due = due_reminders(tx, 2_000)?;
                assert_eq!(due.len(), 1);
                mark_reminded(tx, due[0].0, 2_000)?;
                assert!(due_reminders(tx, 2_000)?.is_empty());
                assert_code(mark_reminded(tx, due[0].0, 2_001), AGENDA_NOT_FOUND);
                assert_eq!(due_reminders(tx, 9_000)?.len(), 1);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn next_reminder_is_earliest_unsent() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                assert_eq!(next_reminder_at(tx)?, None);
                drop(add(tx, &new_item("a", 9_000, &[3_000, 1_000]), 1)?);
                assert_eq!(next_reminder_at(tx)?, Some(1_000));
                let due = due_reminders(tx, 1_000)?;
                mark_reminded(tx, due[0].0, 1_000)?;
                assert_eq!(next_reminder_at(tx)?, Some(3_000));
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn ends_before_start_is_invalid() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let mut new = new_item("bad", 5_000, &[]);
                new.ends_at = Some(4_000);
                assert_code(add(tx, &new, 1), AGENDA_INVALID);
                assert_code(add(tx, &new_item("  ", 5_000, &[]), 1), AGENDA_INVALID);
                let item = add(tx, &new_item("ok", 5_000, &[]), 1)?;
                let id = item.id.unwrap();
                let patch = AgendaPatch {
                    ends_at: Some(Some(1)),
                    ..AgendaPatch::default()
                };
                assert_code(update(tx, id, &patch, 0), AGENDA_INVALID);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn update_and_remove_round_trip() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let item = add(tx, &new_item("a", 5_000, &[1_000]), 1)?;
                let id = item.id.unwrap();
                let patch = AgendaPatch {
                    title: Some("b"),
                    reminders: Some(&[2_000]),
                    note: Some("n"),
                    ..AgendaPatch::default()
                };
                let changed = update(tx, id, &patch, 0)?;
                assert_eq!(changed.title, "b");
                assert_eq!(changed.reminders, vec![2_000]);
                assert_eq!(changed.note.as_deref(), Some("n"));
                remove(tx, id)?;
                assert!(get(tx, id)?.is_none());
                assert_code(remove(tx, id), AGENDA_NOT_FOUND);
                assert_code(update(tx, id, &AgendaPatch::default(), 0), AGENDA_NOT_FOUND);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn postponing_resets_sent_reminders_moved_into_the_future() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let item = add(tx, &new_item("a", 10_000, &[4_000, 9_000]), 1)?;
                let id = item.id.unwrap();
                let due = due_reminders(tx, 9_500)?;
                for (reminder, _) in &due {
                    mark_reminded(tx, *reminder, 9_500)?;
                }
                assert_eq!(due.len(), 2);
                // At 9_500 the start moves by 3_000: 4_000 -> 7_000 stays past, 9_000 -> 12_000
                // is in the future again.
                let moved = AgendaPatch {
                    starts_at: Some(13_000),
                    ..AgendaPatch::default()
                };
                assert_eq!(
                    update(tx, id, &moved, 9_500)?.reminders,
                    vec![7_000, 12_000]
                );
                let due: Vec<i64> = due_reminders(tx, i64::MAX)?
                    .into_iter()
                    .map(|(_, item)| item.starts_at)
                    .collect();
                assert_eq!(due, vec![13_000]);
                assert_eq!(next_reminder_at(tx)?, Some(12_000));
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn moving_start_moves_reminders() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let item = add(tx, &new_item("a", 10_000, &[4_000, 9_000]), 1)?;
                let id = item.id.unwrap();
                let moved = AgendaPatch {
                    starts_at: Some(15_000),
                    ..AgendaPatch::default()
                };
                assert_eq!(update(tx, id, &moved, 0)?.reminders, vec![9_000, 14_000]);
                // Reminders given with the new start are taken as they are.
                let both = AgendaPatch {
                    starts_at: Some(20_000),
                    reminders: Some(&[1_000]),
                    ..AgendaPatch::default()
                };
                assert_eq!(update(tx, id, &both, 0)?.reminders, vec![1_000]);
                let title = AgendaPatch {
                    title: Some("b"),
                    ..AgendaPatch::default()
                };
                assert_eq!(update(tx, id, &title, 0)?.reminders, vec![1_000]);
                Ok(())
            })
            .unwrap();
    }
}
