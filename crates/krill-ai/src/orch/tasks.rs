//! Task lifecycle and dependency promotion.

use krill_protocol::evidence::Evidence;
use krill_protocol::orch::{FenceSnapshot, TaskKind};
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{OptionalExtension, Row, Transaction, params};

use super::{collect, invalid, missing};
use krill_core::store::StoreError;

const COLUMNS: &str = "id, run_id, title, spec, deps, status, note, created_at, updated_at, kind, fence, resume_status, evidence";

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
    /// Paused while a user decision is open.
    WaitingUser,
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
            Self::WaitingUser => "waiting_user",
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
            "waiting_user" => Ok(Self::WaitingUser),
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
    /// Optional category used for slot selection.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<TaskKind>,
    /// Completion rules captured from the task and its repository.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fence: Option<FenceSnapshot>,
    /// Lifecycle state to restore when a decision closes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub resume_status: Option<TaskStatus>,
    /// How the completion was confirmed; set only while completed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Evidence>,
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
    /// Optional category used for slot selection.
    pub kind: Option<TaskKind>,
    /// Completion rules captured at task creation.
    pub fence: Option<&'a FenceSnapshot>,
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
        kind: super::task_kind(row, 9)?,
        fence: super::optional_json(row, 10)?,
        resume_status: row.get(11)?,
        evidence: super::evidence(row, 12)?,
    })
}

/// Creates a task, ready when all its prerequisites are complete.
///
/// # Errors
///
/// Rejects dependencies outside the run and returns database errors.
pub fn create(tx: &Transaction<'_>, task: &NewTask<'_>, now: i64) -> Result<Task, StoreError> {
    let deps = serde_json::to_string(task.deps)?;
    let fence = task.fence.map(serde_json::to_string).transpose()?;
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
            "INSERT INTO tasks (run_id, title, spec, deps, status, created_at, updated_at, kind, fence)
                  VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6, ?7, ?8) RETURNING {COLUMNS}"
        ),
        params![
            task.run_id,
            task.title,
            task.spec,
            deps,
            status.as_str(),
            now,
            task.kind.map(TaskKind::as_str),
            fence,
        ],
        read,
    )?)
}

/// Replaces the category and fence snapshot of a task that has not been dispatched.
///
/// # Errors
///
/// Rejects missing tasks and states other than ready and pending, or returns a storage error.
pub fn set_fence(
    tx: &Transaction<'_>,
    id: i64,
    kind: Option<TaskKind>,
    fence: Option<&FenceSnapshot>,
    now: i64,
) -> Result<Task, StoreError> {
    let current = get(tx, id)?.ok_or_else(|| missing("task", id))?;
    if !matches!(current.status, TaskStatus::Ready | TaskStatus::Pending) {
        return Err(invalid(format!("cannot change the fence of task {id}")));
    }
    let fence = fence.map(serde_json::to_string).transpose()?;
    Ok(tx.query_row(
        &format!(
            "UPDATE tasks SET kind = ?2, fence = ?3, updated_at = ?4
              WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (id, kind.map(TaskKind::as_str), fence, now),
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
    // Only Ready -> Completed reaches here as a completion: the coordinator decided it.
    set_status(tx, &current, target, note, Some(Evidence::Coordinator), now)
}

pub(super) fn set_status(
    tx: &Transaction<'_>,
    current: &Task,
    target: TaskStatus,
    note: Option<&str>,
    evidence: Option<Evidence>,
    now: i64,
) -> Result<Task, StoreError> {
    // Evidence describes a completion, so any other status clears it; a
    // completed task that stays completed keeps what it had.
    let changed = tx.query_row(
        &format!(
            "UPDATE tasks SET status = ?2, note = COALESCE(?3, note), updated_at = ?4,
                   resume_status = CASE WHEN ?2 = 'waiting_user'
                                        THEN COALESCE(resume_status, status) END,
                   evidence = CASE WHEN ?2 <> 'completed' THEN NULL
                                   WHEN status = 'completed' THEN evidence
                                   ELSE ?5 END
                  WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (
            current.id,
            target.as_str(),
            note,
            now,
            evidence.map(Evidence::as_str),
        ),
        read,
    )?;
    if target == TaskStatus::Completed && current.status != target {
        let _changed = tx.execute(
            "UPDATE tasks
             SET status = CASE WHEN status = 'pending' THEN 'ready' ELSE status END,
                 resume_status = CASE WHEN status = 'waiting_user' THEN 'ready' ELSE resume_status END,
                 updated_at = ?3
             WHERE run_id = ?1 AND (status = 'pending'
                    OR (status = 'waiting_user' AND resume_status = 'pending'))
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

#[cfg(test)]
mod tests {
    use krill_protocol::evidence::Evidence;
    use krill_protocol::orch::{Fence, TaskKind};

    use super::{NewTask, TaskStatus, create, get, set_fence, set_status, update};
    use crate::orch::{repo_rules, runs, tests::TempRepo};

    #[test]
    fn fence_snapshot_survives_repo_file_changes() {
        let repo = TempRepo::new();
        let file = repo.0.join("krill.toml");
        std::fs::write(
            &file,
            "[orch]\ndone_cmds = ['make check']\nprotected = ['schema/**']\n",
        )
        .unwrap();
        let snapshot = repo_rules::snapshot(
            &Fence {
                allow: vec!["src/**".into()],
                ..Fence::default()
            },
            &repo_rules::read(&repo.0).unwrap(),
        );
        let mut store = repo.store();
        let task = store
            .write(|tx| {
                let run = runs::create(tx, 1, "", 1)?;
                create(
                    tx,
                    &NewTask {
                        run_id: run.id,
                        title: "Implement",
                        spec: "",
                        deps: &[],
                        kind: Some(TaskKind::Logic),
                        fence: Some(&snapshot),
                    },
                    1,
                )
            })
            .unwrap();
        std::fs::write(file, "[orch]\ndone_cmds = ['true']\n").unwrap();
        store
            .write(|tx| {
                let stored = get(tx, task.id)?.unwrap();
                assert_eq!(stored.kind, Some(TaskKind::Logic));
                let fence = stored.fence.unwrap();
                assert_eq!(fence.fence.done_cmds, ["make check"]);
                assert_eq!(fence.protected, ["schema/**"]);
                let changed = set_fence(tx, task.id, Some(TaskKind::Bugfix), None, 2)?;
                assert_eq!(changed.kind, Some(TaskKind::Bugfix));
                assert_eq!(changed.fence, None);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn waiting_user_round_trips() {
        let repo = TempRepo::new();
        repo.store()
            .write(|tx| {
                let run = runs::create(tx, 1, "", 1)?;
                let task = create(
                    tx,
                    &NewTask {
                        run_id: run.id,
                        title: "Implement",
                        spec: "",
                        deps: &[],
                        kind: None,
                        fence: None,
                    },
                    1,
                )?;
                assert!(update(tx, task.id, Some(TaskStatus::WaitingUser), None, 2).is_err());
                let _paused = set_status(tx, &task, TaskStatus::WaitingUser, None, None, 2)?;
                let stored = get(tx, task.id)?.unwrap();
                assert_eq!(stored.status, TaskStatus::WaitingUser);
                assert_eq!(stored.resume_status, Some(TaskStatus::Ready));
                assert!(set_fence(tx, task.id, Some(TaskKind::Bugfix), None, 3).is_err());
                let restored = set_status(tx, &stored, TaskStatus::Ready, None, None, 3)?;
                assert_eq!(restored.resume_status, None);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn coordinator_completion_is_marked() {
        let repo = TempRepo::new();
        repo.store()
            .write(|tx| {
                let run = runs::create(tx, 1, "", 1)?;
                let task = create(
                    tx,
                    &NewTask {
                        run_id: run.id,
                        title: "Implement",
                        spec: "",
                        deps: &[],
                        kind: None,
                        fence: None,
                    },
                    1,
                )?;
                assert_eq!(task.evidence, None);
                let done = update(tx, task.id, Some(TaskStatus::Completed), None, 2)?;
                assert_eq!(done.evidence, Some(Evidence::Coordinator));
                let json = serde_json::to_value(&done)?;
                assert_eq!(json["evidence"], "coordinator");
                Ok(())
            })
            .unwrap();
    }
}
