//! Global tickets: a shared work ledger across bots and the user, plus wake-target rules.
//!
//! Operations take a [`Transaction`]; use [`Store::write`](krill_core::store::Store::write) for
//! mutations. Every change appends exactly one row to `ticket_events`, bumps `updated_at`, and
//! returns a [`Change`] whose `wake` list says who should be notified. Delivery of those
//! notifications is the caller's job.

use std::str::FromStr;

use krill_protocol::errors;
use krill_protocol::evidence::Evidence;
use rusqlite::{OptionalExtension, Row, Transaction};

use super::{Party, registry};
use krill_core::store::StoreError;

/// Error code for a ticket that does not exist.
pub const TICKET_NOT_FOUND: &str = "ticket_not_found";
/// Error code for an actor who may not make the requested change.
pub const TICKET_FORBIDDEN: &str = "ticket_forbidden";
/// Error code for blocking a ticket without saying why.
pub const BLOCKED_REASON_REQUIRED: &str = "blocked_reason_required";
/// Error code for a request that is malformed or changes nothing.
pub const TICKET_INVALID: &str = "ticket_invalid";

const TICKET_COLUMNS: &str = "id, title, body, status, assignee, created_by, due_at, priority, \
                              blocked_reason, created_at, updated_at, closed_at, evidence";
const EVENT_COLUMNS: &str = "id, ticket_id, at, actor, kind, body, from_value, to_value";

fn rejected(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

fn not_found(id: i64) -> StoreError {
    rejected(TICKET_NOT_FOUND, format!("ticket {id} was not found"))
}

fn invalid(message: impl Into<String>) -> StoreError {
    rejected(TICKET_INVALID, message)
}

/// Where a ticket stands.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TicketStatus {
    /// Not started.
    Open,
    /// Being worked on.
    InProgress,
    /// Waiting on something; a reason is required.
    Blocked,
    /// Finished.
    Done,
    /// Dropped.
    Cancelled,
}

impl TicketStatus {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::InProgress => "in_progress",
            Self::Blocked => "blocked",
            Self::Done => "done",
            Self::Cancelled => "cancelled",
        }
    }

    /// Returns whether the ticket is finished one way or the other.
    #[must_use]
    pub const fn is_closed(self) -> bool {
        matches!(self, Self::Done | Self::Cancelled)
    }
}

impl FromStr for TicketStatus {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "open" => Ok(Self::Open),
            "in_progress" => Ok(Self::InProgress),
            "blocked" => Ok(Self::Blocked),
            "done" => Ok(Self::Done),
            "cancelled" => Ok(Self::Cancelled),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown ticket status {other}"),
            )),
        }
    }
}

/// How urgent a ticket is.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Priority {
    /// Can wait.
    Low,
    /// The default.
    #[default]
    Normal,
    /// Needs attention first.
    High,
}

impl Priority {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Low => "low",
            Self::Normal => "normal",
            Self::High => "high",
        }
    }
}

impl FromStr for Priority {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "low" => Ok(Self::Low),
            "normal" => Ok(Self::Normal),
            "high" => Ok(Self::High),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown ticket priority {other}"),
            )),
        }
    }
}

/// What a ticket event records.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EventKind {
    /// A comment.
    Comment,
    /// Creation or a status change.
    Status,
    /// An assignee change.
    Assign,
    /// A watcher added or removed.
    Watch,
    /// Any other field edit.
    Edit,
}

impl EventKind {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Comment => "comment",
            Self::Status => "status",
            Self::Assign => "assign",
            Self::Watch => "watch",
            Self::Edit => "edit",
        }
    }
}

impl FromStr for EventKind {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "comment" => Ok(Self::Comment),
            "status" => Ok(Self::Status),
            "assign" => Ok(Self::Assign),
            "watch" => Ok(Self::Watch),
            "edit" => Ok(Self::Edit),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown ticket event kind {other}"),
            )),
        }
    }
}

/// A ticket with its watchers.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Ticket {
    /// Database identifier.
    pub id: i64,
    /// Short summary.
    pub title: String,
    /// Longer description.
    pub body: String,
    /// Current status.
    pub status: TicketStatus,
    /// Who is responsible, if anyone.
    pub assignee: Option<Party>,
    /// Who created it.
    pub created_by: Party,
    /// Deadline in Unix milliseconds.
    pub due_at: Option<i64>,
    /// Urgency.
    pub priority: Priority,
    /// Why the ticket is blocked; set exactly while blocked.
    pub blocked_reason: Option<String>,
    /// Parties that follow the ticket, ordered by name.
    pub watchers: Vec<Party>,
    /// Creation timestamp.
    pub created_at: i64,
    /// Timestamp of the latest change.
    pub updated_at: i64,
    /// When it was finished, while done or cancelled.
    pub closed_at: Option<i64>,
    /// How the completion was confirmed; set only while done.
    pub evidence: Option<Evidence>,
}

/// One entry in a ticket's history.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct TicketEvent {
    /// Database identifier.
    pub id: i64,
    /// The ticket it belongs to.
    pub ticket_id: i64,
    /// Timestamp.
    pub at: i64,
    /// Who made the change.
    pub actor: Party,
    /// What kind of entry this is.
    pub kind: EventKind,
    /// Comment text or a short note, when there is one.
    pub body: Option<String>,
    /// The previous value, when the change replaces one.
    pub from: Option<String>,
    /// The new value, when the change sets one.
    pub to: Option<String>,
}

/// Why a party is being woken.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WakeReason {
    /// The ticket was assigned to the party.
    Assigned,
    /// A comment landed on the party's ticket.
    Comment,
    /// The party was mentioned in a comment.
    Mentioned,
    /// The ticket became blocked.
    Blocked,
    /// The ticket was finished.
    Done,
    /// The ticket was handed to the user.
    HandedToMe,
}

/// A party that should be woken because of a change.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct WakeTarget {
    /// Who to wake.
    pub who: Party,
    /// Why.
    pub reason: WakeReason,
}

/// The outcome of a ticket mutation.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Change {
    /// The ticket after the change.
    pub ticket: Ticket,
    /// The history entry the change appended.
    pub event: TicketEvent,
    /// Who should be woken; never includes the actor.
    pub wake: Vec<WakeTarget>,
}

/// Fields for a new ticket.
#[derive(Debug, Clone, Copy, Default)]
pub struct NewTicket<'a> {
    /// Short summary; must not be blank.
    pub title: &'a str,
    /// Longer description.
    pub body: &'a str,
    /// Initial assignee.
    pub assignee: Option<&'a Party>,
    /// Deadline in Unix milliseconds.
    pub due_at: Option<i64>,
    /// Urgency.
    pub priority: Priority,
    /// Initial watchers.
    pub watchers: &'a [Party],
}

/// Fields to change on a ticket; `None` leaves a field as is.
#[derive(Debug, Clone, Copy, Default)]
pub struct TicketPatch<'a> {
    /// New title.
    pub title: Option<&'a str>,
    /// New description.
    pub body: Option<&'a str>,
    /// New status.
    pub status: Option<TicketStatus>,
    /// Reason for blocking; ignored unless the ticket ends up blocked.
    pub blocked_reason: Option<&'a str>,
    /// New deadline; `Some(None)` clears it.
    pub due_at: Option<Option<i64>>,
    /// New urgency.
    pub priority: Option<Priority>,
}

/// Selects tickets for [`list`]; every set field narrows the result.
#[derive(Debug, Clone, Copy, Default)]
pub struct TicketFilter<'a> {
    /// Only tickets in this status.
    pub status: Option<TicketStatus>,
    /// Only tickets assigned to this party.
    pub assignee: Option<&'a Party>,
    /// Only tickets this party watches.
    pub watcher: Option<&'a Party>,
    /// Include done and cancelled tickets even without a status filter.
    pub include_closed: bool,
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

fn parse_optional_party(row: &Row<'_>, column: usize) -> rusqlite::Result<Option<Party>> {
    let text: Option<String> = row.get(column)?;
    text.map(|value| value.parse().map_err(|error| conversion(column, error)))
        .transpose()
}

fn read_ticket(row: &Row<'_>) -> rusqlite::Result<Ticket> {
    Ok(Ticket {
        id: row.get(0)?,
        title: row.get(1)?,
        body: row.get(2)?,
        status: parse_column(row, 3)?,
        assignee: parse_optional_party(row, 4)?,
        created_by: parse_column(row, 5)?,
        due_at: row.get(6)?,
        priority: parse_column(row, 7)?,
        blocked_reason: row.get(8)?,
        watchers: Vec::new(),
        created_at: row.get(9)?,
        updated_at: row.get(10)?,
        closed_at: row.get(11)?,
        evidence: crate::orch::evidence(row, 12)?,
    })
}

fn read_event(row: &Row<'_>) -> rusqlite::Result<TicketEvent> {
    let body: String = row.get(5)?;
    Ok(TicketEvent {
        id: row.get(0)?,
        ticket_id: row.get(1)?,
        at: row.get(2)?,
        actor: parse_column(row, 3)?,
        kind: parse_column(row, 4)?,
        body: Some(body).filter(|text| !text.is_empty()),
        from: row.get(6)?,
        to: row.get(7)?,
    })
}

fn watchers_of(tx: &Transaction<'_>, id: i64) -> Result<Vec<Party>, StoreError> {
    let mut query =
        tx.prepare("SELECT watcher FROM ticket_watchers WHERE ticket_id = ?1 ORDER BY watcher")?;
    let watchers = query
        .query_map([id], |row| parse_column(row, 0))?
        .collect::<rusqlite::Result<Vec<Party>>>()?;
    Ok(watchers)
}

fn with_watchers(tx: &Transaction<'_>, mut ticket: Ticket) -> Result<Ticket, StoreError> {
    ticket.watchers = watchers_of(tx, ticket.id)?;
    Ok(ticket)
}

/// Looks a ticket up by id.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<Ticket>, StoreError> {
    let found = tx
        .query_row(
            &format!("SELECT {TICKET_COLUMNS} FROM tickets WHERE id = ?1"),
            [id],
            read_ticket,
        )
        .optional()?;
    found.map(|ticket| with_watchers(tx, ticket)).transpose()
}

fn require(tx: &Transaction<'_>, id: i64) -> Result<Ticket, StoreError> {
    get(tx, id)?.ok_or_else(|| not_found(id))
}

/// Lists tickets by creation order; closed tickets are hidden unless asked for.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn list(tx: &Transaction<'_>, filter: &TicketFilter<'_>) -> Result<Vec<Ticket>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {TICKET_COLUMNS} FROM tickets
         WHERE (?1 IS NULL OR status = ?1)
           AND (?2 IS NULL OR assignee = ?2)
           AND (?3 IS NULL OR EXISTS (
                SELECT 1 FROM ticket_watchers
                WHERE ticket_id = tickets.id AND watcher = ?3))
           AND (?4 OR ?1 IS NOT NULL OR status NOT IN ('done', 'cancelled'))
         ORDER BY id"
    ))?;
    let tickets = query
        .query_map(
            (
                filter.status.map(TicketStatus::as_str),
                filter.assignee.map(ToString::to_string),
                filter.watcher.map(ToString::to_string),
                filter.include_closed,
            ),
            read_ticket,
        )?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    tickets
        .into_iter()
        .map(|ticket| with_watchers(tx, ticket))
        .collect()
}

/// Returns a ticket's history, oldest first.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn events(tx: &Transaction<'_>, id: i64) -> Result<Vec<TicketEvent>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {EVENT_COLUMNS} FROM ticket_events WHERE ticket_id = ?1 ORDER BY id"
    ))?;
    let history = query
        .query_map([id], read_event)?
        .collect::<rusqlite::Result<Vec<_>>>()?;
    Ok(history)
}

/// What a history entry holds before it is stored.
struct Draft {
    kind: EventKind,
    body: String,
    from: Option<String>,
    to: Option<String>,
}

fn record(
    tx: &Transaction<'_>,
    id: i64,
    now: i64,
    actor: &Party,
    draft: &Draft,
) -> Result<TicketEvent, StoreError> {
    run(
        tx,
        "UPDATE tickets SET updated_at = ?2 WHERE id = ?1",
        (id, now),
    )?;
    Ok(tx.query_row(
        &format!(
            "INSERT INTO ticket_events (ticket_id, at, actor, kind, body, from_value, to_value)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING {EVENT_COLUMNS}"
        ),
        (
            id,
            now,
            actor.to_string(),
            draft.kind.as_str(),
            &draft.body,
            &draft.from,
            &draft.to,
        ),
        read_event,
    )?)
}

fn run(tx: &Transaction<'_>, sql: &str, params: impl rusqlite::Params) -> Result<(), StoreError> {
    tx.execute(sql, params).map(drop)?;
    Ok(())
}

fn finish(
    tx: &Transaction<'_>,
    before: Option<&Ticket>,
    id: i64,
    event: TicketEvent,
) -> Result<Change, StoreError> {
    let ticket = require(tx, id)?;
    let wake = wake_targets(before, &ticket, &event);
    Ok(Change {
        ticket,
        event,
        wake,
    })
}

fn is_secretary(tx: &Transaction<'_>, actor: &Party) -> Result<bool, StoreError> {
    let Party::Bot(name) = actor else {
        return Ok(false);
    };
    Ok(registry::secretary(tx)?.is_some_and(|bot| bot.name == *name))
}

/// What an actor needs to be allowed to do.
#[derive(Clone, Copy)]
enum Need {
    /// Change status or fields: the user or the assignee.
    Edit,
    /// Change assignee or watchers: the user or the secretary.
    Manage,
}

fn authorize(
    tx: &Transaction<'_>,
    ticket: Option<&Ticket>,
    actor: &Party,
    need: Need,
) -> Result<(), StoreError> {
    let allowed = match need {
        _ if *actor == Party::Me => true,
        Need::Edit => ticket.is_some_and(|found| found.assignee.as_ref() == Some(actor)),
        Need::Manage => is_secretary(tx, actor)?,
    };
    if allowed {
        Ok(())
    } else {
        Err(rejected(
            TICKET_FORBIDDEN,
            format!("{actor} may not make this change"),
        ))
    }
}

fn validate_party(tx: &Transaction<'_>, party: &Party) -> Result<(), StoreError> {
    let Party::Bot(name) = party else {
        return Ok(());
    };
    match registry::get(tx, name)? {
        Some(bot) if bot.archived_at.is_none() => Ok(()),
        _ => Err(invalid(format!("bot {name} does not exist"))),
    }
}

fn clean_title(title: &str) -> Result<String, StoreError> {
    let trimmed = title.trim();
    if trimmed.is_empty() {
        Err(invalid("ticket title must not be blank"))
    } else {
        Ok(trimmed.to_owned())
    }
}

/// Creates a ticket and records the creation event.
///
/// Only the user and the secretary may set an assignee or watchers at creation. A ticket the
/// user creates also has the user as a watcher, unless the user is its assignee.
///
/// # Errors
///
/// Returns `ticket_invalid` for a blank title or an unknown bot, `ticket_forbidden` when the
/// actor may not assign or add watchers, or a database error.
pub fn create(
    tx: &Transaction<'_>,
    new: &NewTicket<'_>,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    let title = clean_title(new.title)?;
    if new.assignee.is_some() || !new.watchers.is_empty() {
        authorize(tx, None, actor, Need::Manage)?;
    }
    for party in new.assignee.into_iter().chain(new.watchers) {
        validate_party(tx, party)?;
    }
    let id: i64 = tx.query_row(
        "INSERT INTO tickets (title, body, assignee, created_by, due_at, priority,
                              created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7) RETURNING id",
        (
            &title,
            new.body,
            new.assignee.map(ToString::to_string),
            actor.to_string(),
            new.due_at,
            new.priority.as_str(),
            now,
        ),
        |row| row.get(0),
    )?;
    // The user follows what they ask for: a ticket they create watches them unless it is
    // already theirs. They can stop with `unwatch`. Bot-created tickets are left alone.
    let creator_watch =
        (*actor == Party::Me && new.assignee != Some(&Party::Me)).then_some(&Party::Me);
    for watcher in new.watchers.iter().chain(creator_watch) {
        run(
            tx,
            "INSERT OR IGNORE INTO ticket_watchers (ticket_id, watcher) VALUES (?1, ?2)",
            (id, watcher.to_string()),
        )?;
    }
    let draft = Draft {
        kind: EventKind::Status,
        body: title,
        from: None,
        to: Some(TicketStatus::Open.as_str().to_owned()),
    };
    let event = record(tx, id, now, actor, &draft)?;
    finish(tx, None, id, event)
}

/// The values a patch produces, computed before touching the database.
struct Patched {
    title: String,
    body: String,
    status: TicketStatus,
    blocked_reason: Option<String>,
    due_at: Option<i64>,
    priority: Priority,
    closed_at: Option<i64>,
    changed: Vec<&'static str>,
}

fn apply_patch(before: &Ticket, patch: &TicketPatch<'_>, now: i64) -> Result<Patched, StoreError> {
    let title = patch
        .title
        .map_or_else(|| Ok(before.title.clone()), clean_title)?;
    let body = patch
        .body
        .map_or_else(|| before.body.clone(), str::to_owned);
    let status = patch.status.unwrap_or(before.status);
    let due_at = patch.due_at.unwrap_or(before.due_at);
    let priority = patch.priority.unwrap_or(before.priority);
    let blocked_reason =
        if status == TicketStatus::Blocked {
            let given = patch
                .blocked_reason
                .map(str::trim)
                .filter(|text| !text.is_empty())
                .map(str::to_owned);
            let kept = given.or_else(|| before.blocked_reason.clone());
            Some(kept.ok_or_else(|| {
                rejected(BLOCKED_REASON_REQUIRED, "a blocked ticket needs a reason")
            })?)
        } else {
            None
        };
    let closed_at = status.is_closed().then(|| before.closed_at.unwrap_or(now));
    let changed = [
        ("title", title != before.title),
        ("body", body != before.body),
        ("due_at", due_at != before.due_at),
        ("priority", priority != before.priority),
        (
            "blocked_reason",
            status == before.status && blocked_reason != before.blocked_reason,
        ),
    ]
    .into_iter()
    .filter_map(|(name, differs)| differs.then_some(name))
    .collect::<Vec<_>>();
    if status == before.status && changed.is_empty() {
        return Err(invalid("the patch changes nothing"));
    }
    Ok(Patched {
        title,
        body,
        status,
        blocked_reason,
        due_at,
        priority,
        closed_at,
        changed,
    })
}

/// Changes a ticket's status or fields; the user and the assignee may do so.
///
/// Leaving the done or cancelled state reopens the ticket and clears `closed_at`. The reason
/// is kept only while the ticket is blocked.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_forbidden`, `blocked_reason_required` when blocking
/// without a reason, `ticket_invalid` for a blank title or an empty patch, or a database error.
pub fn update(
    tx: &Transaction<'_>,
    id: i64,
    patch: &TicketPatch<'_>,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    let before = require(tx, id)?;
    authorize(tx, Some(&before), actor, Need::Edit)?;
    let next = apply_patch(&before, patch, now)?;
    let evidence = next_evidence(tx, &before, next.status, actor)?;
    run(
        tx,
        "UPDATE tickets SET title = ?2, body = ?3, status = ?4, blocked_reason = ?5,
                due_at = ?6, priority = ?7, closed_at = ?8, evidence = ?9
         WHERE id = ?1",
        (
            id,
            &next.title,
            &next.body,
            next.status.as_str(),
            &next.blocked_reason,
            next.due_at,
            next.priority.as_str(),
            next.closed_at,
            evidence.map(Evidence::as_str),
        ),
    )?;
    let draft = if next.status == before.status {
        Draft {
            kind: EventKind::Edit,
            body: next.changed.join(","),
            from: None,
            to: None,
        }
    } else {
        Draft {
            kind: EventKind::Status,
            body: next.blocked_reason.clone().unwrap_or_default(),
            from: Some(before.status.as_str().to_owned()),
            to: Some(next.status.as_str().to_owned()),
        }
    };
    let event = record(tx, id, now, actor, &draft)?;
    finish(tx, Some(&before), id, event)
}

/// Decides the evidence a ticket carries after a status change.
///
/// Evidence is decided when a ticket becomes done and cleared when it stops
/// being done; an unchanged status keeps what the ticket had.
fn next_evidence(
    tx: &Transaction<'_>,
    before: &Ticket,
    status: TicketStatus,
    actor: &Party,
) -> Result<Option<Evidence>, StoreError> {
    if status == before.status {
        return Ok(before.evidence);
    }
    if status != TicketStatus::Done {
        return Ok(None);
    }
    Ok(Some(match actor {
        Party::Me => Evidence::User,
        Party::Bot(_) if inherited(tx, before.id)? => Evidence::Verified,
        Party::Bot(_) => Evidence::Reported,
    }))
}

/// Whether every live task in the ticket's linked runs passed the fence checks.
///
/// Cancelled tasks are left out; a ticket with no linked run or no live task
/// inherits nothing.
fn inherited(tx: &Transaction<'_>, id: i64) -> Result<bool, StoreError> {
    let (live, verified): (i64, i64) = tx.query_row(
        "SELECT COUNT(*),
                COALESCE(SUM(task.status = 'completed' AND task.evidence = 'verified'), 0)
         FROM ticket_runs linked
         JOIN tasks task ON task.run_id = linked.run_id
         WHERE linked.ticket_id = ?1 AND task.status <> 'cancelled'",
        [id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    Ok(live > 0 && live == verified)
}

/// Marks a done ticket as confirmed by the user.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_forbidden` unless the actor is the user,
/// `ticket_invalid` when the ticket is not done or is already confirmed, or a
/// database error.
pub fn confirm(
    tx: &Transaction<'_>,
    id: i64,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    let before = require(tx, id)?;
    if *actor != Party::Me {
        return Err(rejected(
            TICKET_FORBIDDEN,
            format!("{actor} may not confirm a ticket"),
        ));
    }
    if before.status != TicketStatus::Done {
        return Err(invalid("only a done ticket can be confirmed"));
    }
    if before.evidence == Some(Evidence::User) {
        return Err(invalid("already confirmed"));
    }
    run(
        tx,
        "UPDATE tickets SET evidence = ?2 WHERE id = ?1",
        (id, Evidence::User.as_str()),
    )?;
    // Stored as an edit so the history kinds stay as they are.
    let draft = Draft {
        kind: EventKind::Edit,
        body: format!("evidence:{}", Evidence::User.as_str()),
        from: None,
        to: None,
    };
    let event = record(tx, id, now, actor, &draft)?;
    finish(tx, Some(&before), id, event)
}

/// Sets or clears the assignee; the user and the secretary may do so.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_forbidden`, `ticket_invalid` for an unknown bot or an
/// unchanged assignee, or a database error.
pub fn assign(
    tx: &Transaction<'_>,
    id: i64,
    to: Option<&Party>,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    let before = require(tx, id)?;
    authorize(tx, Some(&before), actor, Need::Manage)?;
    if let Some(party) = to {
        validate_party(tx, party)?;
    }
    if before.assignee.as_ref() == to {
        return Err(invalid("the ticket already has that assignee"));
    }
    run(
        tx,
        "UPDATE tickets SET assignee = ?2 WHERE id = ?1",
        (id, to.map(ToString::to_string)),
    )?;
    let draft = Draft {
        kind: EventKind::Assign,
        body: String::new(),
        from: before.assignee.as_ref().map(ToString::to_string),
        to: to.map(ToString::to_string),
    };
    let event = record(tx, id, now, actor, &draft)?;
    finish(tx, Some(&before), id, event)
}

/// Adds a watcher; the user and the secretary may do so.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_forbidden`, `ticket_invalid` for an unknown bot or a
/// party already watching, or a database error.
pub fn watch(
    tx: &Transaction<'_>,
    id: i64,
    who: &Party,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    change_watcher(tx, id, (who, true), actor, now)
}

/// Removes a watcher; the user and the secretary may do so.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_forbidden`, `ticket_invalid` when the party is not
/// watching, or a database error.
pub fn unwatch(
    tx: &Transaction<'_>,
    id: i64,
    who: &Party,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    change_watcher(tx, id, (who, false), actor, now)
}

fn change_watcher(
    tx: &Transaction<'_>,
    id: i64,
    (who, adding): (&Party, bool),
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    let before = require(tx, id)?;
    authorize(tx, Some(&before), actor, Need::Manage)?;
    if adding {
        validate_party(tx, who)?;
    }
    if before.watchers.contains(who) == adding {
        return Err(invalid(if adding {
            format!("{who} already watches ticket {id}")
        } else {
            format!("{who} does not watch ticket {id}")
        }));
    }
    let sql = if adding {
        "INSERT INTO ticket_watchers (ticket_id, watcher) VALUES (?1, ?2)"
    } else {
        "DELETE FROM ticket_watchers WHERE ticket_id = ?1 AND watcher = ?2"
    };
    run(tx, sql, (id, who.to_string()))?;
    let (from, to) = if adding {
        (None, Some(who.to_string()))
    } else {
        (Some(who.to_string()), None)
    };
    let draft = Draft {
        kind: EventKind::Watch,
        body: String::new(),
        from,
        to,
    };
    let event = record(tx, id, now, actor, &draft)?;
    finish(tx, Some(&before), id, event)
}

/// Adds a comment; anyone may comment.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_invalid` for a blank comment, or a database error.
pub fn comment(
    tx: &Transaction<'_>,
    id: i64,
    body: &str,
    actor: &Party,
    now: i64,
) -> Result<Change, StoreError> {
    let before = require(tx, id)?;
    let text = body.trim();
    if text.is_empty() {
        return Err(invalid("a comment must not be blank"));
    }
    let draft = Draft {
        kind: EventKind::Comment,
        body: text.to_owned(),
        from: None,
        to: None,
    };
    let event = record(tx, id, now, actor, &draft)?;
    finish(tx, Some(&before), id, event)
}

/// Links an orchestration run to a ticket; linking twice is harmless.
///
/// # Errors
///
/// Returns `ticket_not_found`, `ticket_invalid` when the run does not exist, or a database
/// error.
pub fn link_run(tx: &Transaction<'_>, id: i64, run_id: i64) -> Result<(), StoreError> {
    drop(require(tx, id)?);
    let run_exists = tx
        .query_row("SELECT 1 FROM runs WHERE id = ?1", [run_id], |_| Ok(()))
        .optional()?
        .is_some();
    if !run_exists {
        return Err(invalid(format!("run {run_id} does not exist")));
    }
    run(
        tx,
        "INSERT OR IGNORE INTO ticket_runs (ticket_id, run_id) VALUES (?1, ?2)",
        (id, run_id),
    )?;
    Ok(())
}

fn is_name_char(ch: char) -> bool {
    ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == '-'
}

/// Extracts `@name` mentions; an `@` glued to a preceding name character (an email) is skipped.
fn mentioned_names(text: &str) -> Vec<&str> {
    let mut names = Vec::new();
    let mut previous: Option<char> = None;
    for (index, ch) in text.char_indices() {
        if ch == '@' && previous.is_none_or(|before| !is_name_char(before)) {
            let tail = text.get(index + 1..).unwrap_or_default();
            let length = tail.chars().take_while(|c| is_name_char(*c)).count();
            if let Some(name) = tail.get(..length).filter(|name| !name.is_empty()) {
                names.push(name);
            }
        }
        previous = Some(ch);
    }
    names
}

fn assigned_wake(after: &Ticket) -> Vec<WakeTarget> {
    after
        .assignee
        .iter()
        .map(|who| WakeTarget {
            who: who.clone(),
            reason: if *who == Party::Me {
                WakeReason::HandedToMe
            } else {
                WakeReason::Assigned
            },
        })
        .collect()
}

fn comment_wake(after: &Ticket, event: &TicketEvent) -> Vec<WakeTarget> {
    let names = mentioned_names(event.body.as_deref().unwrap_or_default());
    let mentioned = |party: &Party| {
        let name = party.to_string();
        names.iter().any(|candidate| *candidate == name)
    };
    let mut targets = Vec::new();
    if let Some(assignee) = &after.assignee {
        let reason = if mentioned(assignee) {
            WakeReason::Mentioned
        } else {
            WakeReason::Comment
        };
        targets.push(WakeTarget {
            who: assignee.clone(),
            reason,
        });
    }
    for watcher in &after.watchers {
        if after.assignee.as_ref() != Some(watcher) && mentioned(watcher) {
            targets.push(WakeTarget {
                who: watcher.clone(),
                reason: WakeReason::Mentioned,
            });
        }
    }
    targets
}

fn status_wake(before: &Ticket, after: &Ticket) -> Vec<WakeTarget> {
    let reason = match after.status {
        _ if before.status == after.status => return Vec::new(),
        TicketStatus::Blocked => WakeReason::Blocked,
        TicketStatus::Done => WakeReason::Done,
        _ => return Vec::new(),
    };
    // The user hears only about blocked tickets they are on; done goes to watcher bots alone.
    let me_is_on =
        after.assignee.as_ref() == Some(&Party::Me) || after.watchers.contains(&Party::Me);
    let me = (reason == WakeReason::Blocked && me_is_on).then_some(&Party::Me);
    after
        .watchers
        .iter()
        .filter(|watcher| **watcher != Party::Me)
        .chain(me)
        .map(|who| WakeTarget {
            who: who.clone(),
            reason,
        })
        .collect()
}

/// Decides who to wake for a change; the actor is never woken.
///
/// - Creation or assignment wakes the new assignee (`HandedToMe` for the user).
/// - A comment wakes the assignee, and watchers that the comment mentions with `@name`.
/// - A ticket turning blocked or done wakes its watchers; the user is woken only when it
///   turns blocked and they are its assignee or a watcher.
///
/// `before` is `None` for a newly created ticket.
#[must_use]
pub fn wake_targets(
    before: Option<&Ticket>,
    after: &Ticket,
    event: &TicketEvent,
) -> Vec<WakeTarget> {
    let mut targets = match (event.kind, before) {
        (EventKind::Assign, _) | (EventKind::Status, None) => assigned_wake(after),
        (EventKind::Comment, _) => comment_wake(after, event),
        (EventKind::Status, Some(previous)) => status_wake(previous, after),
        (EventKind::Watch | EventKind::Edit, _) => Vec::new(),
    };
    targets.retain(|target| target.who != event.actor);
    targets
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use crate::bots::registry::{self, BotAgent, BotRole, NewBot};
    use krill_core::store::{Store, StoreError};

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(std::path::PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn bot(name: &str) -> Party {
        Party::Bot(name.to_owned())
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-tickets-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let mut store = Store::open(&dir.join("session.db")).unwrap();
        store
            .write(|tx| {
                for (name, role) in [
                    ("sec", BotRole::Secretary),
                    ("web", BotRole::Member),
                    ("api", BotRole::Member),
                    ("qa", BotRole::Member),
                    ("docs", BotRole::Member),
                ] {
                    drop(registry::create(
                        tx,
                        &NewBot {
                            name,
                            display_name: name,
                            role,
                            agent: BotAgent::Claude,
                            model: None,
                            home: Path::new("/home/krill/bots"),
                            env: None,
                        },
                        1,
                    )?);
                }
                Ok(())
            })
            .unwrap();
        (TempDb(dir), store)
    }

    fn assert_code<T: std::fmt::Debug>(result: Result<T, StoreError>, expected: &str) {
        match result {
            Err(StoreError::Orchestration { code, .. }) => assert_eq!(code, expected),
            other => panic!("expected {expected}, got {other:?}"),
        }
    }

    fn open_ticket(store: &mut Store, assignee: Option<&Party>, watchers: &[Party]) -> i64 {
        store
            .write(|tx| {
                let new = NewTicket {
                    title: "Fix login",
                    assignee,
                    watchers,
                    ..NewTicket::default()
                };
                create(tx, &new, &Party::Me, 10).map(|change| change.ticket.id)
            })
            .unwrap()
    }

    fn status_patch(status: TicketStatus) -> TicketPatch<'static> {
        TicketPatch {
            status: Some(status),
            ..TicketPatch::default()
        }
    }

    #[test]
    fn party_round_trips_through_text() {
        assert_eq!("me".parse::<Party>().unwrap(), Party::Me);
        assert_eq!("web".parse::<Party>().unwrap(), bot("web"));
        assert_eq!(Party::Me.to_string(), "me");
        assert_eq!(bot("web").to_string(), "web");
        assert!("Bad Name".parse::<Party>().is_err());
    }

    #[test]
    fn create_records_event_and_watchers() {
        let (_dir, mut store) = setup();
        let watchers = [bot("qa")];
        let change = store
            .write(|tx| {
                let new = NewTicket {
                    title: "Fix login",
                    body: "details",
                    assignee: Some(&bot("web")),
                    watchers: &watchers,
                    priority: Priority::High,
                    due_at: Some(99),
                };
                create(tx, &new, &Party::Me, 10)
            })
            .unwrap();
        assert_eq!(change.ticket.status, TicketStatus::Open);
        assert_eq!(change.ticket.assignee, Some(bot("web")));
        assert_eq!(change.ticket.watchers, vec![Party::Me, bot("qa")]);
        assert_eq!(change.ticket.priority, Priority::High);
        assert_eq!(change.ticket.due_at, Some(99));
        assert_eq!(change.ticket.created_by, Party::Me);
        assert_eq!(
            change.wake,
            vec![WakeTarget {
                who: bot("web"),
                reason: WakeReason::Assigned
            }]
        );
        let history = store.tx(|tx| events(tx, change.ticket.id)).unwrap();
        assert_eq!(history.len(), 1);
        assert_eq!(history[0].actor, Party::Me);
    }

    #[test]
    fn missing_ticket_and_blank_title_use_codes() {
        let (_dir, mut store) = setup();
        assert_code(
            store.write(|tx| comment(tx, 9, "hi", &Party::Me, 1).map(drop)),
            TICKET_NOT_FOUND,
        );
        assert_code(
            store.write(|tx| {
                let new = NewTicket {
                    title: "  ",
                    ..NewTicket::default()
                };
                create(tx, &new, &Party::Me, 1).map(drop)
            }),
            TICKET_INVALID,
        );
        assert_code(
            store.write(|tx| {
                let new = NewTicket {
                    title: "x",
                    assignee: Some(&bot("ghost")),
                    ..NewTicket::default()
                };
                create(tx, &new, &Party::Me, 1).map(drop)
            }),
            TICKET_INVALID,
        );
    }

    #[test]
    fn watcher_cannot_change_status() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[bot("qa")]);
        let result = store.write(|tx| {
            update(tx, id, &status_patch(TicketStatus::Done), &bot("qa"), 20).map(drop)
        });
        assert_code(result, TICKET_FORBIDDEN);
        let stranger = store.write(|tx| {
            update(tx, id, &status_patch(TicketStatus::Done), &bot("docs"), 20).map(drop)
        });
        assert_code(stranger, TICKET_FORBIDDEN);
        let secretary = store.write(|tx| {
            update(tx, id, &status_patch(TicketStatus::Done), &bot("sec"), 20).map(drop)
        });
        assert_code(secretary, TICKET_FORBIDDEN);
    }

    #[test]
    fn assignee_and_me_can_edit() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let change = store
            .write(|tx| {
                update(
                    tx,
                    id,
                    &status_patch(TicketStatus::InProgress),
                    &bot("web"),
                    20,
                )
            })
            .unwrap();
        assert_eq!(change.ticket.status, TicketStatus::InProgress);
        assert_eq!(change.ticket.updated_at, 20);
        assert_eq!(change.event.kind, EventKind::Status);
        assert_eq!(change.event.from.as_deref(), Some("open"));
        assert_eq!(change.event.to.as_deref(), Some("in_progress"));
        let patch = TicketPatch {
            title: Some("New title"),
            priority: Some(Priority::Low),
            due_at: Some(Some(5)),
            ..TicketPatch::default()
        };
        let edited = store
            .write(|tx| update(tx, id, &patch, &Party::Me, 30))
            .unwrap();
        assert_eq!(edited.ticket.title, "New title");
        assert_eq!(edited.ticket.priority, Priority::Low);
        assert_eq!(edited.ticket.due_at, Some(5));
        assert_eq!(edited.event.kind, EventKind::Edit);
        let empty = store.write(|tx| update(tx, id, &TicketPatch::default(), &Party::Me, 31));
        assert_code(empty.map(drop), TICKET_INVALID);
    }

    #[test]
    fn blocked_requires_reason() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let result = store.write(|tx| {
            update(
                tx,
                id,
                &status_patch(TicketStatus::Blocked),
                &bot("web"),
                20,
            )
            .map(drop)
        });
        assert_code(result, BLOCKED_REASON_REQUIRED);
        let patch = TicketPatch {
            status: Some(TicketStatus::Blocked),
            blocked_reason: Some("waiting for keys"),
            ..TicketPatch::default()
        };
        let change = store
            .write(|tx| update(tx, id, &patch, &bot("web"), 21))
            .unwrap();
        assert_eq!(
            change.ticket.blocked_reason.as_deref(),
            Some("waiting for keys")
        );
        let resumed = store
            .write(|tx| {
                update(
                    tx,
                    id,
                    &status_patch(TicketStatus::InProgress),
                    &bot("web"),
                    22,
                )
            })
            .unwrap();
        assert_eq!(resumed.ticket.blocked_reason, None);
    }

    #[test]
    fn assignment_wakes_new_assignee_only() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[bot("qa")]);
        let change = store
            .write(|tx| assign(tx, id, Some(&bot("api")), &Party::Me, 20))
            .unwrap();
        assert_eq!(change.ticket.assignee, Some(bot("api")));
        assert_eq!(
            change.wake,
            vec![WakeTarget {
                who: bot("api"),
                reason: WakeReason::Assigned
            }]
        );
        assert_eq!(change.event.from.as_deref(), Some("web"));
        assert_eq!(change.event.to.as_deref(), Some("api"));
    }

    #[test]
    fn only_me_and_secretary_assign_and_change_watchers() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        assert_code(
            store.write(|tx| assign(tx, id, Some(&bot("api")), &bot("web"), 20).map(drop)),
            TICKET_FORBIDDEN,
        );
        assert_code(
            store.write(|tx| watch(tx, id, &bot("qa"), &bot("web"), 20).map(drop)),
            TICKET_FORBIDDEN,
        );
        store
            .write(|tx| assign(tx, id, Some(&bot("api")), &bot("sec"), 21).map(drop))
            .unwrap();
        store
            .write(|tx| watch(tx, id, &bot("qa"), &bot("sec"), 22).map(drop))
            .unwrap();
        assert_code(
            store.write(|tx| watch(tx, id, &bot("qa"), &Party::Me, 23).map(drop)),
            TICKET_INVALID,
        );
        let change = store
            .write(|tx| unwatch(tx, id, &bot("qa"), &Party::Me, 24))
            .unwrap();
        assert_eq!(change.ticket.watchers, vec![Party::Me]);
        assert_eq!(change.wake, []);
        assert_code(
            store.write(|tx| unwatch(tx, id, &bot("qa"), &Party::Me, 25).map(drop)),
            TICKET_INVALID,
        );
        let cleared = store
            .write(|tx| assign(tx, id, None, &Party::Me, 26))
            .unwrap();
        assert_eq!(cleared.ticket.assignee, None);
        assert_eq!(cleared.wake, []);
    }

    #[test]
    fn comment_wakes_assignee_and_mentioned_watchers_not_author() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[bot("qa"), bot("docs")]);
        let change = store
            .write(|tx| comment(tx, id, "@qa 확인 부탁", &bot("docs"), 20))
            .unwrap();
        assert_eq!(change.event.kind, EventKind::Comment);
        assert_eq!(change.event.body.as_deref(), Some("@qa 확인 부탁"));
        assert_eq!(
            change.wake,
            vec![
                WakeTarget {
                    who: bot("web"),
                    reason: WakeReason::Comment
                },
                WakeTarget {
                    who: bot("qa"),
                    reason: WakeReason::Mentioned
                },
            ]
        );
        assert_eq!(change.ticket.updated_at, 20);
    }

    #[test]
    fn mentions_ignore_non_participants_and_emails() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[bot("qa")]);
        let change = store
            .write(|tx| comment(tx, id, "ping @api and a@qa.dev", &Party::Me, 20))
            .unwrap();
        assert_eq!(
            change.wake,
            vec![WakeTarget {
                who: bot("web"),
                reason: WakeReason::Comment
            }]
        );
        let self_mention = store
            .write(|tx| comment(tx, id, "note to @web", &bot("web"), 21))
            .unwrap();
        assert_eq!(self_mention.wake, []);
        assert_code(
            store.write(|tx| comment(tx, id, "  ", &Party::Me, 22).map(drop)),
            TICKET_INVALID,
        );
    }

    #[test]
    fn blocked_and_done_wake_watchers_and_me() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[bot("qa"), Party::Me]);
        let patch = TicketPatch {
            status: Some(TicketStatus::Blocked),
            blocked_reason: Some("stuck"),
            ..TicketPatch::default()
        };
        let blocked = store
            .write(|tx| update(tx, id, &patch, &bot("web"), 20))
            .unwrap();
        assert_eq!(
            blocked.wake,
            vec![
                WakeTarget {
                    who: bot("qa"),
                    reason: WakeReason::Blocked
                },
                WakeTarget {
                    who: Party::Me,
                    reason: WakeReason::Blocked
                },
            ]
        );
        let done = store
            .write(|tx| update(tx, id, &status_patch(TicketStatus::Done), &bot("web"), 30))
            .unwrap();
        assert_eq!(done.ticket.closed_at, Some(30));
        assert_eq!(
            done.wake,
            vec![WakeTarget {
                who: bot("qa"),
                reason: WakeReason::Done
            }]
        );
    }

    #[test]
    fn blocked_skips_me_when_not_on_the_ticket() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[bot("qa")]);
        // The user stops watching the ticket they created.
        let unwatched = store
            .write(|tx| unwatch(tx, id, &Party::Me, &Party::Me, 15))
            .unwrap();
        assert_eq!(unwatched.ticket.watchers, vec![bot("qa")]);
        let patch = TicketPatch {
            status: Some(TicketStatus::Blocked),
            blocked_reason: Some("stuck"),
            ..TicketPatch::default()
        };
        let blocked = store
            .write(|tx| update(tx, id, &patch, &bot("web"), 20))
            .unwrap();
        assert!(blocked.wake.iter().all(|t| t.who != Party::Me));
    }

    #[test]
    fn user_created_ticket_watches_the_user() {
        let (_dir, mut store) = setup();
        let watched = open_ticket(&mut store, Some(&bot("web")), &[]);
        let unassigned = open_ticket(&mut store, None, &[]);
        let mine = open_ticket(&mut store, Some(&Party::Me), &[]);
        let by_bot = store
            .write(|tx| {
                let new = NewTicket {
                    title: "From a bot",
                    ..NewTicket::default()
                };
                create(tx, &new, &bot("web"), 10).map(|change| change.ticket.id)
            })
            .unwrap();
        let watchers =
            |store: &mut Store, id| store.tx(|tx| Ok(get(tx, id)?.unwrap().watchers)).unwrap();
        assert_eq!(watchers(&mut store, watched), vec![Party::Me]);
        assert_eq!(watchers(&mut store, unassigned), vec![Party::Me]);
        assert_eq!(watchers(&mut store, mine), []);
        assert_eq!(watchers(&mut store, by_bot), []);
        let blocked = store
            .write(|tx| {
                let patch = TicketPatch {
                    status: Some(TicketStatus::Blocked),
                    blocked_reason: Some("stuck"),
                    ..TicketPatch::default()
                };
                update(tx, watched, &patch, &bot("web"), 20)
            })
            .unwrap();
        assert!(blocked.wake.iter().any(|t| t.who == Party::Me));
    }

    #[test]
    fn handing_to_me_targets_me() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let change = store
            .write(|tx| assign(tx, id, Some(&Party::Me), &bot("sec"), 20))
            .unwrap();
        assert_eq!(
            change.wake,
            vec![WakeTarget {
                who: Party::Me,
                reason: WakeReason::HandedToMe
            }]
        );
    }

    #[test]
    fn reopen_from_done_is_allowed() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        store
            .write(|tx| update(tx, id, &status_patch(TicketStatus::Done), &Party::Me, 20).map(drop))
            .unwrap();
        let reopened = store
            .write(|tx| update(tx, id, &status_patch(TicketStatus::Open), &Party::Me, 30))
            .unwrap();
        assert_eq!(reopened.ticket.status, TicketStatus::Open);
        assert_eq!(reopened.ticket.closed_at, None);
        assert_eq!(reopened.wake, []);
    }

    #[test]
    fn list_filters_and_history_are_ordered() {
        let (_dir, mut store) = setup();
        let first = open_ticket(&mut store, Some(&bot("web")), &[bot("qa")]);
        let second = open_ticket(&mut store, Some(&bot("api")), &[]);
        store
            .write(|tx| {
                update(
                    tx,
                    second,
                    &status_patch(TicketStatus::Done),
                    &Party::Me,
                    20,
                )
                .map(drop)
            })
            .unwrap();
        let mut ids = |filter: TicketFilter<'_>| -> Vec<i64> {
            store
                .tx(|tx| list(tx, &filter))
                .unwrap()
                .iter()
                .map(|ticket| ticket.id)
                .collect()
        };
        assert_eq!(ids(TicketFilter::default()), vec![first]);
        let all = TicketFilter {
            include_closed: true,
            ..TicketFilter::default()
        };
        assert_eq!(ids(all), vec![first, second]);
        let mine = TicketFilter {
            assignee: Some(&bot("api")),
            include_closed: true,
            ..TicketFilter::default()
        };
        assert_eq!(ids(mine), vec![second]);
        let watched = TicketFilter {
            watcher: Some(&bot("qa")),
            ..TicketFilter::default()
        };
        assert_eq!(ids(watched), vec![first]);
        let done = TicketFilter {
            status: Some(TicketStatus::Done),
            ..TicketFilter::default()
        };
        assert_eq!(ids(done), vec![second]);
        let history = store.tx(|tx| events(tx, second)).unwrap();
        assert_eq!(history.len(), 2);
        assert!(history[0].id < history[1].id);
    }

    #[test]
    fn link_run_is_idempotent_and_checks_ticket() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, None, &[]);
        let run = store
            .write(|tx| crate::orch::runs::create(tx, 1, "objective", 5))
            .unwrap();
        store.write(|tx| link_run(tx, id, run.id)).unwrap();
        store.write(|tx| link_run(tx, id, run.id)).unwrap();
        let count: i64 = store
            .tx(|tx| Ok(tx.query_row("SELECT COUNT(*) FROM ticket_runs", [], |row| row.get(0))?))
            .unwrap();
        assert_eq!(count, 1);
        assert_code(store.write(|tx| link_run(tx, 99, run.id)), TICKET_NOT_FOUND);
        assert_code(store.write(|tx| link_run(tx, id, 999)), TICKET_INVALID);
    }

    fn done_by(store: &mut Store, id: i64, actor: &Party) -> Ticket {
        store
            .write(|tx| update(tx, id, &status_patch(TicketStatus::Done), actor, 20))
            .unwrap()
            .ticket
    }

    /// Links a new run holding tasks with the given `(status, evidence)` pairs.
    fn link_tasks(store: &mut Store, id: i64, tasks: &[(&str, Option<&str>)]) {
        store
            .write(|tx| {
                let run = crate::orch::runs::create(tx, 1, "objective", 5)?;
                for &(status, evidence) in tasks {
                    let _inserted = tx.execute(
                        "INSERT INTO tasks (run_id, title, status, created_at, updated_at, evidence)
                         VALUES (?1, 'task', ?2, 5, 5, ?3)",
                        (run.id, status, evidence),
                    )?;
                }
                link_run(tx, id, run.id)
            })
            .unwrap();
    }

    #[test]
    fn bot_done_is_reported() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        assert_eq!(
            done_by(&mut store, id, &bot("web")).evidence,
            Some(Evidence::Reported)
        );
    }

    #[test]
    fn user_done_is_user() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, None, &[]);
        assert_eq!(
            done_by(&mut store, id, &Party::Me).evidence,
            Some(Evidence::User)
        );
    }

    #[test]
    fn reopen_clears_evidence() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let _done = done_by(&mut store, id, &bot("web"));
        let reopened = store
            .write(|tx| update(tx, id, &status_patch(TicketStatus::Open), &bot("web"), 30))
            .unwrap()
            .ticket;
        assert_eq!(reopened.evidence, None);
    }

    #[test]
    fn edit_of_done_ticket_keeps_evidence() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let _done = done_by(&mut store, id, &bot("web"));
        let edited = store
            .write(|tx| {
                let patch = TicketPatch {
                    title: Some("Renamed"),
                    ..TicketPatch::default()
                };
                update(tx, id, &patch, &Party::Me, 30)
            })
            .unwrap()
            .ticket;
        assert_eq!(edited.evidence, Some(Evidence::Reported));
    }

    #[test]
    fn reopen_then_user_done_is_user() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let _done = done_by(&mut store, id, &bot("web"));
        let _open = store
            .write(|tx| update(tx, id, &status_patch(TicketStatus::Open), &Party::Me, 30))
            .unwrap();
        assert_eq!(
            done_by(&mut store, id, &Party::Me).evidence,
            Some(Evidence::User)
        );
    }

    #[test]
    fn bot_done_with_verified_run_is_verified() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        link_tasks(
            &mut store,
            id,
            &[("completed", Some("verified")), ("cancelled", None)],
        );
        assert_eq!(
            done_by(&mut store, id, &bot("web")).evidence,
            Some(Evidence::Verified)
        );
    }

    #[test]
    fn bot_done_with_unverified_task_is_reported() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        link_tasks(&mut store, id, &[("completed", Some("verified"))]);
        link_tasks(&mut store, id, &[("completed", Some("reported"))]);
        assert_eq!(
            done_by(&mut store, id, &bot("web")).evidence,
            Some(Evidence::Reported)
        );
    }

    #[test]
    fn bot_done_with_only_cancelled_tasks_is_reported() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        link_tasks(&mut store, id, &[("cancelled", None)]);
        assert_eq!(
            done_by(&mut store, id, &bot("web")).evidence,
            Some(Evidence::Reported)
        );
    }

    #[test]
    fn confirm_sets_user_and_records_event() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let _done = done_by(&mut store, id, &bot("web"));
        let change = store.write(|tx| confirm(tx, id, &Party::Me, 40)).unwrap();
        assert_eq!(change.ticket.evidence, Some(Evidence::User));
        assert_eq!(change.ticket.updated_at, 40);
        assert_eq!(change.ticket.status, TicketStatus::Done);
        assert_eq!(
            (change.event.kind, change.event.body.as_deref()),
            (EventKind::Edit, Some("evidence:user"))
        );
        assert_eq!(change.event.actor, Party::Me);
    }

    #[test]
    fn confirm_rejects_bot() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, Some(&bot("web")), &[]);
        let _done = done_by(&mut store, id, &bot("web"));
        assert_code(
            store.write(|tx| confirm(tx, id, &bot("web"), 40)),
            TICKET_FORBIDDEN,
        );
    }

    #[test]
    fn confirm_rejects_open_ticket() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, None, &[]);
        assert_code(
            store.write(|tx| confirm(tx, id, &Party::Me, 40)),
            TICKET_INVALID,
        );
        assert_code(
            store.write(|tx| confirm(tx, 99, &Party::Me, 40)),
            TICKET_NOT_FOUND,
        );
    }

    #[test]
    fn confirm_rejects_already_confirmed() {
        let (_dir, mut store) = setup();
        let id = open_ticket(&mut store, None, &[]);
        let _done = done_by(&mut store, id, &Party::Me);
        assert_code(
            store.write(|tx| confirm(tx, id, &Party::Me, 40)),
            TICKET_INVALID,
        );
    }
}
