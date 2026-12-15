//! Worker attempts, identity checks, and atomic settlement.

use std::path::{Path, PathBuf};

use krill_protocol::{
    api::{AgentKind, TermId},
    errors,
    evidence::Evidence,
    orch::{EscalationReason, MessageType, TaskKind},
};
use rusqlite::types::{FromSql, FromSqlError, FromSqlResult, ValueRef};
use rusqlite::{OptionalExtension, Row, Transaction, params};

use super::messages::{self, Address, NewMessage};
use super::tasks::{self, Task, TaskStatus};
use super::{escalation, handover, invalid, missing, runs};
use krill_core::store::StoreError;

mod verify;
pub use verify::{
    CheckResult, Conclusion, NewCheck, Verdict, begin_verify, checks, claim_verify,
    claim_verify_excluding, clear_verify_claims, conclude_verify, queued_checks, record_check,
    release_verify_claim,
};

const COLUMNS: &str = "id, run_id, task_id, terminal_id, worktree_id, agent, attempt, retry_of,
    status, holder_pid, keep_open, created_at, updated_at, spec, preamble, outcome, last_error,
    report_sequence, kind, slot, slot_index, mode, base_commit, workdir, env, bounce_count,
    verify_started_at, pending_report, promoted, promote_allowed";
const FAILURE_LIMIT: u32 = 3;

pub(super) fn has_retry_capacity(tx: &Transaction<'_>, dispatch: i64) -> Result<bool, StoreError> {
    Ok(handover::failure_count(tx, dispatch)? < FAILURE_LIMIT - 1)
}

/// Whether a worker or the coordinator owns an attempt.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    /// The run delegated the task to a worker.
    #[default]
    Worker,
    /// The coordinator is completing the task directly.
    Takeover,
}

impl Mode {
    fn as_str(self) -> &'static str {
        match self {
            Self::Worker => "worker",
            Self::Takeover => "takeover",
        }
    }
}

impl FromSql for Mode {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "worker" => Ok(Self::Worker),
            "takeover" => Ok(Self::Takeover),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

/// Failure policy resolved by the caller.
#[derive(Debug)]
pub struct Policy {
    /// Number of failed events that triggers repeated-failure handling.
    pub handover_after: u32,
}

impl Default for Policy {
    fn default() -> Self {
        Self { handover_after: 2 }
    }
}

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
    /// Work category resolved for this attempt.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub kind: Option<TaskKind>,
    /// Selected slot by name.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
    /// Selected slot by position in the configured order.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub slot_index: Option<u32>,
    /// Ownership of this attempt.
    #[serde(skip_serializing_if = "is_default")]
    pub mode: Mode,
    /// Git base against which the worker's changes will be checked.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_commit: Option<String>,
    /// Work directory used to run checks.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workdir: Option<PathBuf>,
    /// Launch environment for checks, without the worker's terminal identifier.
    #[serde(skip)]
    pub env: Vec<(String, String)>,
    /// Number of times a failed check has returned this attempt to the worker.
    #[serde(skip_serializing_if = "is_default")]
    pub bounce_count: u32,
    /// When a verifier claimed this dispatch.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub verify_started_at: Option<i64>,
    /// Whether this is the one higher-slot retry after a handover.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub promoted: bool,
    /// Whether escalation may recommend a higher slot.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub promote_allowed: bool,
    #[serde(skip)]
    pending_report: Option<PendingReport>,
}

fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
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
    /// Work category resolved for this attempt.
    pub kind: Option<TaskKind>,
    /// Selected slot by name.
    pub slot: Option<&'a str>,
    /// Selected slot by position in the configured order.
    pub slot_index: Option<u32>,
    /// Whether this request promotes a failed attempt.
    pub promote: bool,
    /// Whether this slot permits recommending a higher slot after repeated failures.
    pub promote_allowed: bool,
    /// Ownership of the attempt.
    pub mode: Mode,
}

/// Checkout and environment captured at the time of binding.
pub struct Placement<'a> {
    /// Directory where the checks will run.
    pub workdir: &'a Path,
    /// Git base for the diff checks.
    pub base_commit: Option<&'a str>,
    /// Launch environment to reuse for checks.
    pub env: &'a [(String, String)],
}

impl Default for Placement<'_> {
    fn default() -> Self {
        Self {
            workdir: Path::new(""),
            base_commit: None,
            env: &[],
        }
    }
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

#[derive(Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
struct PendingReport {
    subject: String,
    body: String,
    payload: Option<serde_json::Value>,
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
        kind: super::task_kind(row, 18)?,
        slot: row.get(19)?,
        slot_index: row.get(20)?,
        mode: row.get(21)?,
        base_commit: row.get(22)?,
        workdir: row.get::<_, Option<String>>(23)?.map(PathBuf::from),
        env: super::optional_json(row, 24)?.unwrap_or_default(),
        bounce_count: row.get(25)?,
        verify_started_at: row.get(26)?,
        pending_report: super::optional_json(row, 27)?,
        promoted: row.get(28)?,
        promote_allowed: row.get(29)?,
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

/// Returns the latest worker attempt for a task, excluding coordinator takeovers.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn latest_worker(tx: &Transaction<'_>, task_id: i64) -> Result<Option<Dispatch>, StoreError> {
    Ok(tx
        .query_row(
            &format!(
                "SELECT {COLUMNS} FROM dispatches WHERE task_id = ?1 AND mode = 'worker'
                  ORDER BY attempt DESC LIMIT 1"
            ),
            [task_id],
            read,
        )
        .optional()?)
}

fn next_attempt(tx: &Transaction<'_>, task: i64) -> Result<u32, StoreError> {
    Ok(tx.query_row(
        "SELECT COALESCE(MAX(attempt), 0) + 1 FROM dispatches WHERE task_id = ?1",
        [task],
        |row| row.get(0),
    )?)
}

fn check_retry(
    tx: &Transaction<'_>,
    task: &Task,
    request: &NewDispatch<'_>,
) -> Result<(), StoreError> {
    let prior = latest_worker(tx, task.id)?;
    match (task.status, request.retry_of, prior) {
        (TaskStatus::Ready, None, None) if !request.promote => Ok(()),
        (TaskStatus::Failed, Some(parent), Some(prior))
            if parent == prior.id
                && matches!(
                    prior.status.as_str(),
                    "failed" | "circuit_broken" | "handover" | "stopped"
                ) =>
        {
            check_promotion(tx, request, &prior)
        }
        _ => Err(invalid(format!(
            "task {} is not available for this dispatch",
            task.id
        ))),
    }
}

fn check_promotion(
    tx: &Transaction<'_>,
    request: &NewDispatch<'_>,
    prior: &Dispatch,
) -> Result<(), StoreError> {
    if handover::failure_count(tx, prior.id)? >= FAILURE_LIMIT {
        return Err(invalid(format!(
            "task {} has reached the dispatch failure limit",
            prior.task_id
        )));
    }
    let used_promotion = handover::was_promoted(tx, prior.id)?;
    let needed = prior.status == "handover" || used_promotion;
    if needed
        && (used_promotion
            || !request.promote
            || request
                .slot_index
                .zip(prior.slot_index)
                .is_none_or(|(new, old)| new <= old))
    {
        return Err(StoreError::Orchestration {
            code: errors::HANDOVER_REQUIRED,
            message: format!(
                "task {} requires takeover or an available higher slot",
                prior.task_id
            ),
        });
    }
    if request.promote && !needed {
        return Err(StoreError::Orchestration {
            code: errors::PROMOTE_UNAVAILABLE,
            message: format!("dispatch {} has not reached handover", prior.id),
        });
    }
    Ok(())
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
    if dispatch.mode != Mode::Worker {
        return Err(invalid("use task-takeover to start a coordinator attempt"));
    }
    let task =
        tasks::get(tx, dispatch.task_id)?.ok_or_else(|| missing("task", dispatch.task_id))?;
    check_retry(tx, &task, dispatch)?;
    insert_attempt(tx, &task, dispatch, now)
}

fn insert_attempt(
    tx: &Transaction<'_>,
    task: &Task,
    dispatch: &NewDispatch<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let agent = match dispatch.agent {
        AgentKind::Claude => "claude",
        AgentKind::Codex => "codex",
    };
    let prepared = tx.query_row(
        &format!(
            "INSERT INTO dispatches (task_id, run_id, agent, attempt, retry_of, status,
                   keep_open, created_at, updated_at, spec, kind, slot, slot_index, mode,
                   promoted, promote_allowed)
                  VALUES (?1, ?2, ?3, ?4, ?5, 'pending', ?6, ?7, ?7, ?8, ?9, ?10, ?11,
                          ?12, ?13, ?14) RETURNING {COLUMNS}"
        ),
        params![
            task.id,
            task.run_id,
            agent,
            next_attempt(tx, task.id)?,
            dispatch.retry_of,
            dispatch.keep_open,
            now,
            dispatch.spec,
            dispatch.kind.or(task.kind).map(TaskKind::as_str),
            dispatch.slot,
            dispatch.slot_index,
            dispatch.mode.as_str(),
            dispatch.promote,
            dispatch.promote_allowed,
        ],
        read,
    )?;
    let _task = tasks::set_status(tx, task, TaskStatus::Dispatched, None, None, now)?;
    Ok(prepared)
}

/// Starts a coordinator-owned attempt for a ready or failed task.
///
/// # Errors
///
/// Rejects unavailable tasks, invalid coordinator or placement information, and storage failures.
pub fn takeover(
    tx: &Transaction<'_>,
    task_id: i64,
    coordinator: WorkerIdentity,
    agent: AgentKind,
    placement: &Placement<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let task = tasks::get(tx, task_id)?.ok_or_else(|| missing("task", task_id))?;
    if !matches!(task.status, TaskStatus::Ready | TaskStatus::Failed) {
        let reason = if task.status == TaskStatus::Dispatched {
            "stop the active dispatch with worker-stop first"
        } else {
            "task must be ready or failed"
        };
        return Err(invalid(format!("task {task_id}: {reason}")));
    }
    let run = runs::get(tx, task.run_id)?.ok_or_else(|| missing("run", task.run_id))?;
    if run.coordinator_terminal_id != coordinator.terminal_id {
        return Err(invalid(format!(
            "terminal does not coordinate task {task_id}"
        )));
    }
    let placement = Binding::new(coordinator, placement)?;
    let draft = NewDispatch {
        task_id,
        agent,
        retry_of: None,
        keep_open: true,
        spec: &task.spec,
        kind: task.kind,
        slot: None,
        slot_index: None,
        promote: false,
        promote_allowed: false,
        mode: Mode::Takeover,
    };
    let prepared = insert_attempt(tx, &task, &draft, now)?;
    bind(tx, prepared.id, &placement, None, now)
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
    placement: &Placement<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    bind(tx, id, &Binding::new(worker, placement)?, worktree, now)
}

struct Binding<'a> {
    worker: WorkerIdentity,
    workdir: Option<&'a str>,
    base_commit: Option<&'a str>,
    env: Option<String>,
}

impl<'a> Binding<'a> {
    fn new(worker: WorkerIdentity, placement: &Placement<'a>) -> Result<Self, StoreError> {
        if worker.terminal_id == 0 || worker.holder_pid == 0 {
            return Err(invalid("worker terminal and holder PID must be positive"));
        }
        let workdir = placement
            .workdir
            .to_str()
            .ok_or_else(|| invalid("workdir must be UTF-8"))?;
        let mut env = placement
            .env
            .iter()
            .filter(|(key, _)| key != "KRILL_TERMINAL_ID")
            .peekable();
        let env = if env.peek().is_some() {
            Some(serde_json::to_string(&env.collect::<Vec<_>>())?)
        } else {
            None
        };
        Ok(Self {
            worker,
            workdir: (!workdir.is_empty()).then_some(workdir),
            base_commit: placement.base_commit,
            env,
        })
    }
}

fn bind(
    tx: &Transaction<'_>,
    id: i64,
    placement: &Binding<'_>,
    worktree: Option<i64>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    tx.query_row(
        &format!(
            "UPDATE dispatches SET terminal_id = ?2, holder_pid = ?3, worktree_id = ?4,
                   status = 'dispatched', updated_at = ?5, base_commit = ?6, workdir = ?7, env = ?8
                  WHERE id = ?1 AND status = 'pending' RETURNING {COLUMNS}"
        ),
        (
            id,
            placement.worker.terminal_id,
            placement.worker.holder_pid,
            worktree,
            now,
            placement.base_commit,
            placement.workdir,
            &placement.env,
        ),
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
    policy: &Policy,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    check_identity(&dispatch, report.worker)?;
    if dispatch.outcome == Some(report.outcome) {
        return Ok(dispatch);
    }
    if dispatch.status == "verifying" {
        return Err(invalid(format!("dispatch {id} is being verified")));
    }
    if dispatch.status != "dispatched" {
        return Err(invalid(format!("dispatch {id} is not active")));
    }
    let payload =
        serde_json::json!({"outcome": report.outcome.as_str(), "details": report.payload});
    let sequence = record_report(tx, &dispatch, report.subject, report.body, &payload, now)?;
    if report.outcome == Outcome::Succeeded {
        return finish(
            tx,
            &dispatch,
            &Settlement {
                status: "completed",
                outcome: Outcome::Succeeded,
                failure: None,
                report_sequence: Some(sequence),
            },
            now,
        );
    }
    let failure = escalation::Failure {
        key: "worker_failed",
        summary: "The worker reported failure.",
        body: report.body,
        output: "",
    };
    fail_attempt(
        tx,
        &dispatch,
        &failure,
        "failed",
        Some(sequence),
        &Completion { policy, now },
    )
}

fn record_report(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    subject: &str,
    body: &str,
    payload: &serde_json::Value,
    now: i64,
) -> Result<i64, StoreError> {
    messages::insert(
        tx,
        &NewMessage {
            sender: Address::Dispatch(dispatch.id),
            recipient: Address::Run(dispatch.run_id),
            run_id: Some(dispatch.run_id),
            kind: MessageType::WorkerDone.as_str(),
            subject,
            body,
            thread: None,
            payload: Some(payload),
            hop: 0,
            wake: true,
        },
        now,
    )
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
    policy: &Policy,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    if dispatch.status != "pending" {
        return Err(invalid(format!("dispatch {id} is not pending")));
    }
    let failure = escalation::Failure {
        key: "start_failed",
        summary: "The worker could not start.",
        body: reason,
        output: "",
    };
    fail_attempt(
        tx,
        &dispatch,
        &failure,
        "failed",
        None,
        &Completion { policy, now },
    )
}

struct Completion<'a> {
    policy: &'a Policy,
    now: i64,
}

fn fail_attempt(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    failure: &escalation::Failure<'_>,
    ordinary_status: &str,
    report_sequence: Option<i64>,
    completion: &Completion<'_>,
) -> Result<Dispatch, StoreError> {
    let mut status = ordinary_status;
    if dispatch.mode == Mode::Worker {
        verify::write_check(
            tx,
            &NewCheck {
                dispatch_id: dispatch.id,
                round: dispatch.bounce_count,
                check_key: failure.key,
                ok: false,
                warning: false,
                exit_code: None,
                duration_ms: 0,
                output_tail: "",
            },
            completion.now,
        )?;
        let task = dispatch_task(tx, dispatch)?;
        let repeated = dispatch.promoted || repeated_failure(tx, dispatch, completion.policy)?;
        status = failed_status(tx, dispatch, &task, repeated, ordinary_status)?;
        if repeated {
            let _sequence = escalation::send(
                tx,
                dispatch,
                EscalationReason::RepeatedFailure,
                failure,
                completion.now,
            )?;
        }
    }
    finish(
        tx,
        dispatch,
        &Settlement {
            status,
            outcome: Outcome::Failed,
            failure: Some(failure.body),
            report_sequence,
        },
        completion.now,
    )
}

fn repeated_failure(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    policy: &Policy,
) -> Result<bool, StoreError> {
    let count = handover::failure_events(tx, dispatch.id)?;
    if count >= policy.handover_after {
        return Ok(true);
    }
    Ok(handover::should_handover(
        count,
        policy.handover_after,
        &handover::last_two_keys(tx, dispatch.id)?,
    ))
}

fn failed_status<'a>(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    task: &Task,
    repeated: bool,
    ordinary: &'a str,
) -> Result<&'a str, StoreError> {
    if !has_retry_capacity(tx, dispatch.id)? {
        return Ok("circuit_broken");
    }
    if repeated && (dispatch.promoted || handover::blocking(task, dispatch)) {
        return Ok("handover");
    }
    Ok(ordinary)
}

fn dispatch_task(tx: &Transaction<'_>, dispatch: &Dispatch) -> Result<Task, StoreError> {
    tasks::get(tx, dispatch.task_id)?.ok_or_else(|| missing("task", dispatch.task_id))
}

struct Settlement<'a> {
    status: &'a str,
    outcome: Outcome,
    failure: Option<&'a str>,
    report_sequence: Option<i64>,
}

fn finish(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    result: &Settlement<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let task = dispatch_task(tx, dispatch)?;
    // `dispatch` is the row before this update: "verifying" with an active
    // fence means the daemon ran the fence checks itself and they passed.
    // A takeover is verified too, but with path checks skipped and violations
    // only warned about, so its pass proves nothing.
    let checked = dispatch.status == "verifying"
        && dispatch.mode != Mode::Takeover
        && task
            .fence
            .as_ref()
            .is_some_and(|snapshot| snapshot.fence.is_active());
    let (task_status, evidence) = match result.outcome {
        Outcome::Succeeded if checked => (TaskStatus::Completed, Some(Evidence::Verified)),
        Outcome::Succeeded => (TaskStatus::Completed, Some(Evidence::Reported)),
        Outcome::Failed => (TaskStatus::Failed, None),
    };
    let result = tx.query_row(
        &format!(
            "UPDATE dispatches SET status = ?2, outcome = ?3, last_error = ?4,
                   report_sequence = ?5, updated_at = ?6, pending_report = NULL,
                   verify_started_at = NULL WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (
            dispatch.id,
            result.status,
            result.outcome.as_str(),
            result.failure,
            result.report_sequence,
            now,
        ),
        read,
    )?;
    let _task = tasks::set_status(tx, &task, task_status, None, evidence, now)?;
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
                "SELECT {COLUMNS} FROM dispatches WHERE terminal_id = ?1 AND mode = 'worker'
                  AND status IN ('dispatched', 'verifying')
                  ORDER BY id DESC LIMIT 1"
            ),
            [terminal],
            read,
        )
        .optional()?)
}

/// Records a stop intent until the worker's exit is confirmed.
///
/// # Errors
///
/// Returns a storage error if the intent cannot be recorded.
pub fn request_stop(tx: &Transaction<'_>, id: i64, generation: i64) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE dispatches SET stop_generation = ?2 WHERE id = ?1",
        (id, generation),
    )
    .map(drop)?;
    Ok(())
}

/// Settles a confirmed termination of the same holder and terminal generation.
///
/// A reported success stays in verification unless a stop was requested.
///
/// # Errors
///
/// Returns a storage error if the exit, report, or unread returns cannot be saved.
pub fn reconcile_exit(
    tx: &Transaction<'_>,
    worker: WorkerIdentity,
    generation: i64,
    reason: &str,
    policy: &Policy,
    now: i64,
) -> Result<Option<(i64, TermId)>, StoreError> {
    let Some(dispatch) = current(tx, worker.terminal_id)?
        .filter(|dispatch| dispatch.holder_pid == Some(worker.holder_pid))
    else {
        return Ok(None);
    };
    let run = runs::get(tx, dispatch.run_id)?.ok_or_else(|| missing("run", dispatch.run_id))?;
    let requested: Option<i64> = tx.query_row(
        "SELECT stop_generation FROM dispatches WHERE id = ?1",
        [dispatch.id],
        |row| row.get(0),
    )?;
    let prior_stop = requested.is_some_and(|requested| requested != generation);
    if requested == Some(generation) {
        let _stopped = stop(tx, dispatch.id, policy, now)?;
    } else if dispatch.status == "dispatched" {
        let report = serde_json::json!({
            "outcome": "failed", "reason": "worker_exited", "stop_requested_before_restart": prior_stop,
        });
        let sequence = record_report(tx, &dispatch, "Worker exited", reason, &report, now)?;
        let failure = escalation::Failure {
            key: "worker_exited",
            summary: "The worker exited before reporting a result.",
            body: reason,
            output: "",
        };
        let _failed = fail_attempt(
            tx,
            &dispatch,
            &failure,
            "failed",
            Some(sequence),
            &Completion { policy, now },
        )?;
    }
    messages::return_unread(tx, &dispatch, run.coordinator_terminal_id, reason, now)?;
    Ok(Some((dispatch.id, run.coordinator_terminal_id)))
}

/// Marks an active dispatch stopped and fails the task without promoting its dependents.
///
/// # Errors
///
/// Rejects missing or non-active dispatches and returns database errors.
pub fn stop(
    tx: &Transaction<'_>,
    id: i64,
    policy: &Policy,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    if dispatch.status == "stopped" {
        return Ok(dispatch);
    }
    if !matches!(dispatch.status.as_str(), "dispatched" | "verifying") {
        return Err(invalid(format!("dispatch {id} is not active")));
    }
    let failure = escalation::Failure {
        key: "stopped",
        summary: "The coordinator stopped the dispatch.",
        body: "The coordinator stopped the dispatch.",
        output: "",
    };
    fail_attempt(
        tx,
        &dispatch,
        &failure,
        "stopped",
        None,
        &Completion { policy, now },
    )
}

#[cfg(test)]
mod tests;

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
