//! Worker attempts, identity checks, and atomic settlement.

use krill_protocol::{
    api::{AgentKind, TermId},
    errors,
};
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{OptionalExtension, Row, Transaction, params};

use super::messages::{self, Address, NewMessage};
use super::tasks::{self, TaskStatus};
use super::{invalid, missing};
use crate::store::StoreError;

const COLUMNS: &str = "id, run_id, task_id, terminal_id, worktree_id, agent, attempt, retry_of,
    status, holder_pid, keep_open, created_at, updated_at, spec, preamble, outcome, last_error,
    report_sequence";
const FAILURE_LIMIT: u32 = 3;

/// A worker's reported outcome.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    /// The worker successfully completed its task.
    Succeeded,
    /// The attempt could not complete the task.
    Failed,
}

impl Outcome {
    /// Returns the persisted outcome name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
        }
    }
}

impl FromSql for Outcome {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "succeeded" => Ok(Self::Succeeded),
            "failed" => Ok(Self::Failed),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

/// A dispatch attempt and its durable launch and settlement data.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Dispatch {
    /// Database identifier.
    pub id: i64,
    /// Owning run.
    pub run_id: i64,
    /// Task being attempted.
    pub task_id: i64,
    /// Worker terminal, once bound.
    pub terminal_id: Option<TermId>,
    /// Assigned managed worktree, if any.
    pub worktree_id: Option<i64>,
    /// Prepared agent executable kind.
    pub agent: AgentKind,
    /// One-based attempt number for the task.
    pub attempt: u32,
    /// Failed attempt that this one retries.
    pub retry_of: Option<i64>,
    /// Persisted lifecycle name.
    pub status: String,
    /// Holder process ID recorded at binding.
    pub holder_pid: Option<u32>,
    /// Whether the worker terminal should persist after settlement.
    pub keep_open: bool,
    /// Creation timestamp.
    pub created_at: i64,
    /// Most recent update timestamp.
    pub updated_at: i64,
    /// Work instructions for this attempt.
    pub spec: String,
    /// Exact launch preamble prepared for this attempt.
    pub preamble: String,
    /// Final outcome, if settled.
    pub outcome: Option<Outcome>,
    /// Most recent launch or worker failure.
    pub last_error: Option<String>,
    /// Sequence of the report in the coordinator mailbox, if any.
    pub report_sequence: Option<i64>,
}

/// A request to prepare one attempt at a task.
pub struct NewDispatch<'a> {
    /// Task being attempted.
    pub task_id: i64,
    /// Agent kind accepted by the database, `claude` or `codex`.
    pub agent: AgentKind,
    /// Prior failed attempt to retry, if any.
    pub retry_of: Option<i64>,
    /// Whether the worker terminal should persist after settlement.
    pub keep_open: bool,
    /// Work instructions for this attempt.
    pub spec: &'a str,
}

/// The terminal and holder process that identify a worker.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct WorkerIdentity {
    /// Worker terminal identifier.
    pub terminal_id: TermId,
    /// Holder process identifier observed in the runtime.
    pub holder_pid: u32,
}

/// A worker report destined for the coordinator mailbox.
pub struct WorkerReport<'a> {
    /// Worker identity observed by the caller.
    pub worker: WorkerIdentity,
    /// Final outcome.
    pub outcome: Outcome,
    /// Report subject.
    pub subject: &'a str,
    /// Report body.
    pub body: &'a str,
    /// Optional additional report fields.
    pub payload: Option<&'a serde_json::Value>,
}

fn read(row: &Row<'_>) -> rusqlite::Result<Dispatch> {
    Ok(Dispatch {
        id: row.get(0)?,
        run_id: row.get(1)?,
        task_id: row.get(2)?,
        terminal_id: row.get(3)?,
        worktree_id: row.get(4)?,
        agent: match row.get_ref(5)?.as_str() {
            Ok("claude") => AgentKind::Claude,
            Ok("codex") => AgentKind::Codex,
            _ => {
                return Err(rusqlite::Error::InvalidColumnType(
                    5,
                    "agent".into(),
                    rusqlite::types::Type::Text,
                ));
            }
        },
        attempt: row.get(6)?,
        retry_of: row.get(7)?,
        status: row.get(8)?,
        holder_pid: row.get(9)?,
        keep_open: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        spec: row.get(13)?,
        preamble: row.get(14)?,
        outcome: row.get(15)?,
        last_error: row.get(16)?,
        report_sequence: row.get(17)?,
    })
}

/// Returns an attempt by identifier, if it exists.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<Dispatch>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM dispatches WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?)
}

fn require(tx: &Transaction<'_>, id: i64) -> Result<Dispatch, StoreError> {
    get(tx, id)?.ok_or_else(|| missing("dispatch", id))
}

fn failure_count(tx: &Transaction<'_>, id: i64) -> Result<u32, StoreError> {
    Ok(tx.query_row(
        "WITH RECURSIVE lineage(id) AS (
            SELECT ?1
            UNION
            SELECT d.retry_of FROM dispatches d JOIN lineage ON d.id = lineage.id
            WHERE d.retry_of IS NOT NULL
         )
         SELECT COUNT(*) FROM dispatches JOIN lineage USING(id)
         WHERE outcome = 'failed' OR status IN ('failed', 'circuit_broken')",
        [id],
        |row| row.get(0),
    )?)
}

/// Reserves a dispatch, assigns its attempt number, and marks the task dispatched.
///
/// # Errors
///
/// Rejects tasks that are unavailable, retries not linked to the last failed attempt,
/// and chains that have reached the failure limit. Also returns database errors.
pub fn create(
    tx: &Transaction<'_>,
    dispatch: &NewDispatch<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let task =
        tasks::get(tx, dispatch.task_id)?.ok_or_else(|| missing("task", dispatch.task_id))?;
    let prior: Option<(i64, u32, String)> = tx.query_row(
        "SELECT id, attempt, status FROM dispatches WHERE task_id = ?1 ORDER BY attempt DESC LIMIT 1",
        [task.id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    ).optional()?;
    let attempt = match (task.status, dispatch.retry_of, prior) {
        (TaskStatus::Ready, None, None) => 1,
        (TaskStatus::Failed, Some(parent), Some((id, number, status)))
            if id == parent
                && matches!(status.as_str(), "failed" | "circuit_broken" | "stopped") =>
        {
            if failure_count(tx, id)? >= FAILURE_LIMIT {
                return Err(invalid(format!(
                    "task {} has reached the dispatch failure limit",
                    task.id
                )));
            }
            number
                .checked_add(1)
                .ok_or_else(|| invalid("dispatch attempt number overflow"))?
        }
        _ => {
            return Err(invalid(format!(
                "task {} is not available for this dispatch",
                task.id
            )));
        }
    };
    let agent = match dispatch.agent {
        AgentKind::Claude => "claude",
        AgentKind::Codex => "codex",
    };
    let prepared = tx.query_row(
        &format!(
            "INSERT INTO dispatches (task_id, run_id, agent, attempt, retry_of, status,
                   keep_open, created_at, updated_at, spec)
                  VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, ?7, ?8) RETURNING {COLUMNS}"
        ),
        params![
            task.id,
            task.run_id,
            agent,
            attempt,
            dispatch.retry_of,
            dispatch.keep_open,
            now,
            dispatch.spec
        ],
        read,
    )?;
    let _task = tasks::set_status(tx, &task, TaskStatus::Dispatched, None, now)?;
    Ok(prepared)
}

/// Stores the rendered preamble before the terminal is bound.
///
/// # Errors
///
/// Rejects a missing or non-pending dispatch and returns database errors.
pub fn set_preamble(
    tx: &Transaction<'_>,
    id: i64,
    preamble: &str,
    now: i64,
) -> Result<Dispatch, StoreError> {
    tx.query_row(
        &format!(
            "UPDATE dispatches SET preamble = ?2, updated_at = ?3
                  WHERE id = ?1 AND status = 'pending' RETURNING {COLUMNS}"
        ),
        (id, preamble, now),
        read,
    )
    .optional()?
    .ok_or_else(|| invalid(format!("dispatch {id} is not pending")))
}

/// Binds the worker terminal, worktree and holder process to a prepared dispatch.
///
/// # Errors
///
/// Rejects a missing or non-pending dispatch and invalid worker identifiers.
/// Returns a database error for an invalid worktree or failed query.
pub fn bind_worker(
    tx: &Transaction<'_>,
    id: i64,
    worker: WorkerIdentity,
    worktree: Option<i64>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    if worker.terminal_id == 0 || worker.holder_pid == 0 {
        return Err(invalid("worker terminal and holder PID must be positive"));
    }
    tx.query_row(
        &format!(
            "UPDATE dispatches SET terminal_id = ?2, holder_pid = ?3, worktree_id = ?4,
                   status = 'dispatched', updated_at = ?5
                  WHERE id = ?1 AND status = 'pending' RETURNING {COLUMNS}"
        ),
        (id, worker.terminal_id, worker.holder_pid, worktree, now),
        read,
    )
    .optional()?
    .ok_or_else(|| invalid(format!("dispatch {id} is not pending")))
}

/// Checks both parts of the runtime worker identity against the dispatch.
///
/// # Errors
///
/// Returns `worker_identity_changed` if the terminal or holder PID differs,
/// including when no worker has been bound.
pub fn check_identity(dispatch: &Dispatch, worker: WorkerIdentity) -> Result<(), StoreError> {
    if dispatch.terminal_id == Some(worker.terminal_id)
        && dispatch.holder_pid == Some(worker.holder_pid)
    {
        return Ok(());
    }
    Err(StoreError::Orchestration {
        code: errors::WORKER_IDENTITY_CHANGED,
        message: format!("worker identity changed for dispatch {}", dispatch.id),
    })
}

/// Settles an authenticated worker attempt, records its report, and promotes successors on success.
///
/// Repeating the same outcome for an already settled worker returns the first settlement.
///
/// # Errors
///
/// Rejects missing dispatches, mismatched identities, and inconsistent settlements,
/// or returns a database error.
pub fn settle(
    tx: &Transaction<'_>,
    id: i64,
    report: &WorkerReport<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    check_identity(&dispatch, report.worker)?;
    if dispatch.outcome == Some(report.outcome) {
        return Ok(dispatch);
    }
    if dispatch.status != "dispatched" {
        return Err(invalid(format!("dispatch {id} is not active")));
    }
    let payload =
        serde_json::json!({"outcome": report.outcome.as_str(), "details": report.payload});
    let sequence = messages::insert(
        tx,
        &NewMessage {
            sender: Address::Dispatch(id),
            recipient: Address::Run(dispatch.run_id),
            run_id: Some(dispatch.run_id),
            kind: "worker_done",
            subject: report.subject,
            body: report.body,
            thread: None,
            payload: Some(&payload),
            hop: 0,
            wake: true,
        },
        now,
    )?;
    let failure = (report.outcome == Outcome::Failed).then_some(report.body);
    finish(tx, &dispatch, report.outcome, failure, Some(sequence), now)
}

/// Records a launch failure before a worker was bound, counting it towards the retry limit.
///
/// # Errors
///
/// Rejects missing or non-pending dispatches and returns database errors.
pub fn fail_start(
    tx: &Transaction<'_>,
    id: i64,
    reason: &str,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    if dispatch.status != "pending" {
        return Err(invalid(format!("dispatch {id} is not pending")));
    }
    finish(tx, &dispatch, Outcome::Failed, Some(reason), None, now)
}

fn finish(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    outcome: Outcome,
    failure: Option<&str>,
    report_sequence: Option<i64>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let task =
        tasks::get(tx, dispatch.task_id)?.ok_or_else(|| missing("task", dispatch.task_id))?;
    let (status, task_status) = match outcome {
        Outcome::Succeeded => ("completed", TaskStatus::Completed),
        Outcome::Failed if failure_count(tx, dispatch.id)? >= FAILURE_LIMIT - 1 => {
            ("circuit_broken", TaskStatus::Failed)
        }
        Outcome::Failed => ("failed", TaskStatus::Failed),
    };
    let result = tx.query_row(
        &format!(
            "UPDATE dispatches SET status = ?2, outcome = ?3, last_error = ?4,
                   report_sequence = ?5, updated_at = ?6 WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (
            dispatch.id,
            status,
            outcome.as_str(),
            failure,
            report_sequence,
            now,
        ),
        read,
    )?;
    let _task = tasks::set_status(tx, &task, task_status, None, now)?;
    Ok(result)
}

/// Returns the latest active dispatch for a terminal.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn current(tx: &Transaction<'_>, terminal: TermId) -> Result<Option<Dispatch>, StoreError> {
    Ok(tx
        .query_row(
            &format!(
                "SELECT {COLUMNS} FROM dispatches WHERE terminal_id = ?1 AND status = 'dispatched'
                  ORDER BY id DESC LIMIT 1"
            ),
            [terminal],
            read,
        )
        .optional()?)
}

/// Marks an active dispatch stopped and fails the task without promoting its dependents.
///
/// # Errors
///
/// Rejects missing or non-active dispatches and returns database errors.
pub fn stop(tx: &Transaction<'_>, id: i64, now: i64) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    if dispatch.status == "stopped" {
        return Ok(dispatch);
    }
    if dispatch.status != "dispatched" {
        return Err(invalid(format!("dispatch {id} is not active")));
    }
    let task =
        tasks::get(tx, dispatch.task_id)?.ok_or_else(|| missing("task", dispatch.task_id))?;
    let result = tx.query_row(
        &format!(
            "UPDATE dispatches SET status = 'stopped', outcome = 'failed', updated_at = ?2
                  WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (id, now),
        read,
    )?;
    let _task = tasks::set_status(tx, &task, TaskStatus::Failed, None, now)?;
    Ok(result)
}

/// Returns the settlement time of a worker eligible for automatic termination.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn auto_close_at(
    tx: &Transaction<'_>,
    terminal: TermId,
    holder_pid: u32,
) -> Result<Option<i64>, StoreError> {
    Ok(tx.query_row(
        "SELECT updated_at FROM dispatches
         WHERE terminal_id = ?1 AND holder_pid = ?2 AND report_sequence IS NOT NULL AND keep_open = 0
         ORDER BY id DESC LIMIT 1",
        (terminal, holder_pid), |row| row.get(0),
    ).optional()?)
}
