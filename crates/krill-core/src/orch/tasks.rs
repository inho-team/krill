//! Task lifecycle and dependency promotion.

use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{OptionalExtension, Row, Transaction, params};

use super::{collect, invalid, missing};
use crate::store::StoreError;

const COLUMNS: &str = "id, run_id, title, spec, deps, status, note, created_at, updated_at";

/// The lifecycle of a task.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    /// Waiting on dependencies.
    Pending,
    /// Available to dispatch.
    Ready,
    /// Assigned to an active attempt.
    Dispatched,
    /// Successfully completed.
    Completed,
    /// Failed and eligible for an explicit retry unless the circuit is open.
    Failed,
    /// Cancelled by the coordinator.
    Cancelled,
}

impl TaskStatus {
    /// Returns the persisted status name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Ready => "ready",
            Self::Dispatched => "dispatched",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }
}

impl FromSql for TaskStatus {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "pending" => Ok(Self::Pending),
            "ready" => Ok(Self::Ready),
            "dispatched" => Ok(Self::Dispatched),
            "completed" => Ok(Self::Completed),
            "failed" => Ok(Self::Failed),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

/// A task and its dependency identifiers.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Task {
    /// Database identifier.
    pub id: i64,
    /// Run that owns the task.
    pub run_id: i64,
    /// Display title.
    pub title: String,
    /// Task specification.
    pub spec: String,
    /// Prerequisite task identifiers in the same run.
    pub deps: Vec<i64>,
    /// Current lifecycle state.
    pub status: TaskStatus,
    /// Last progress note.
    pub note: Option<String>,
    /// Creation timestamp.
    pub created_at: i64,
    /// Most recent update timestamp.
    pub updated_at: i64,
}

/// Inputs for a new task.
pub struct NewTask<'a> {
    /// Run that owns the task.
    pub run_id: i64,
    /// Display title.
    pub title: &'a str,
    /// Task specification.
    pub spec: &'a str,
    /// Prerequisite task identifiers.
    pub deps: &'a [i64],
}

fn read(row: &Row<'_>) -> rusqlite::Result<Task> {
    Ok(Task {
        id: row.get(0)?,
        run_id: row.get(1)?,
        title: row.get(2)?,
        spec: row.get(3)?,
        deps: super::json(row, 4)?,
        status: row.get(5)?,
        note: row.get(6)?,
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
    })
}

/// Creates a task, ready when all its prerequisites are complete.
///
/// # Errors
///
/// Rejects dependencies outside the run and returns database errors.
pub fn create(tx: &Transaction<'_>, task: &NewTask<'_>, now: i64) -> Result<Task, StoreError> {
    let deps = serde_json::to_string(task.deps)?;
    let (invalid_dep, blocked): (bool, bool) = tx.query_row(
        "SELECT COALESCE(MAX(dep.id IS NULL), 0),
                COALESCE(MAX(dep.status <> 'completed'), 0)
         FROM json_each(?1) requested
         LEFT JOIN tasks dep ON dep.id = requested.value AND dep.run_id = ?2",
        (&deps, task.run_id),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if invalid_dep {
        return Err(invalid("all dependencies must exist in the task's run"));
    }
    let status = if blocked {
        TaskStatus::Pending
    } else {
        TaskStatus::Ready
    };
    Ok(tx.query_row(
        &format!(
            "INSERT INTO tasks (run_id, title, spec, deps, status, created_at, updated_at)
                  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6) RETURNING {COLUMNS}"
        ),
        params![
            task.run_id,
            task.title,
            task.spec,
            deps,
            status.as_str(),
            now
        ],
        read,
    )?)
}

/// Reads one task by identifier.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<Task>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM tasks WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?)
}

/// Lists tasks in creation order, optionally limited to ready tasks.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn list(tx: &Transaction<'_>, run_id: i64, ready_only: bool) -> Result<Vec<Task>, StoreError> {
    let filter = if ready_only {
        " AND status = 'ready'"
    } else {
        ""
    };
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM tasks WHERE run_id = ?1{filter} ORDER BY id"
    ))?;
    collect(&mut query, [run_id], read)
}

/// Updates progress or the lifecycle of a task. Completion and promotion commit together.
///
/// # Errors
///
/// Rejects missing tasks, transitions that bypass dependencies, and transitions owned
/// by a dispatch. Also returns database errors.
pub fn update(
    tx: &Transaction<'_>,
    id: i64,
    status: Option<TaskStatus>,
    note: Option<&str>,
    now: i64,
) -> Result<Task, StoreError> {
    let current = get(tx, id)?.ok_or_else(|| missing("task", id))?;
    let target = status.unwrap_or(current.status);
    let manual = matches!(
        (current.status, target),
        (TaskStatus::Ready, TaskStatus::Completed)
            | (
                TaskStatus::Pending | TaskStatus::Ready,
                TaskStatus::Failed | TaskStatus::Cancelled
            )
    );
    if target != current.status && !manual {
        return Err(invalid(format!(
            "task {id} cannot move from {} to {}",
            current.status.as_str(),
            target.as_str()
        )));
    }
    if target == current.status && note.is_none() {
        return Ok(current);
    }
    set_status(tx, &current, target, note, now)
}

pub(super) fn set_status(
    tx: &Transaction<'_>,
    current: &Task,
    target: TaskStatus,
    note: Option<&str>,
    now: i64,
) -> Result<Task, StoreError> {
    let changed = tx.query_row(
        &format!(
            "UPDATE tasks SET status = ?2, note = COALESCE(?3, note), updated_at = ?4
                  WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (current.id, target.as_str(), note, now),
        read,
    )?;
    if target == TaskStatus::Completed && current.status != target {
        let _changed = tx.execute(
            "UPDATE tasks SET status = 'ready', updated_at = ?3
             WHERE run_id = ?1 AND status = 'pending'
               AND EXISTS (SELECT 1 FROM json_each(tasks.deps) WHERE value = ?2)
               AND NOT EXISTS (
                   SELECT 1 FROM json_each(tasks.deps) requested
                   LEFT JOIN tasks dep ON dep.id = requested.value AND dep.run_id = ?1
                   WHERE dep.id IS NULL OR dep.status <> 'completed'
               )",
            (current.run_id, current.id, now),
        )?;
    }
    Ok(changed)
}
