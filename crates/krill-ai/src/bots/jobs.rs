//! Scheduled jobs: prompts a bot runs on a schedule, and the record of each run.
//!
//! Operations take a [`Transaction`]; use [`Store::write`](krill_core::store::Store::write) for
//! mutations. Times are Unix milliseconds in UTC; cron schedules are read in the time zone the
//! caller passes. [`claim_due`] is the single point where a run is decided: it stores the next
//! occurrence before it records the run, so an occurrence runs at most once.

use std::str::FromStr;

use jiff::Timestamp;
use jiff::tz::TimeZone;
use krill_protocol::errors;
use rusqlite::{OptionalExtension, Row, Transaction};

use super::schedule::{self, Due, SCHEDULE_INVALID, Schedule};
use super::{Party, registry};
use krill_core::store::StoreError;

/// Error code for a job or run that does not exist.
pub const JOB_NOT_FOUND: &str = "job_not_found";
/// Error code for a job change the caller may not make.
pub const JOB_FORBIDDEN: &str = "job_forbidden";
/// Error code for starting a job whose previous run is still going.
pub const JOB_RUNNING: &str = "job_running";

/// Consecutive failures after which a job is disabled.
const FAILURE_LIMIT: u32 = 3;

const COLUMNS: &str = "id, bot, name, schedule, prompt, cwd, enabled, next_run_at, last_run_at, \
                       last_status, failure_streak, catch_up, notify, created_by";

fn rejected(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

fn not_found(id: i64) -> StoreError {
    rejected(JOB_NOT_FOUND, format!("job {id} was not found"))
}

fn run_not_running(run_id: i64) -> StoreError {
    rejected(JOB_NOT_FOUND, format!("job run {run_id} is not running"))
}

/// When a job's results reach the user.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Notify {
    /// After every run.
    Always,
    /// Only after a failed run.
    OnFailure,
    /// Never.
    Never,
}

impl Notify {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Always => "always",
            Self::OnFailure => "on_failure",
            Self::Never => "never",
        }
    }
}

impl FromStr for Notify {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "always" => Ok(Self::Always),
            "on_failure" => Ok(Self::OnFailure),
            "never" => Ok(Self::Never),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown notify mode {other}"),
            )),
        }
    }
}

/// The state of a job run.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RunStatus {
    /// Finished successfully.
    Ok,
    /// Finished with a failure.
    Failed,
    /// Not started because the previous run was still going.
    Skipped,
    /// Occurrences that passed without a run of their own.
    Missed,
    /// Still going.
    Running,
}

impl RunStatus {
    /// Returns the stored name.
    #[must_use]
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Ok => "ok",
            Self::Failed => "failed",
            Self::Skipped => "skipped",
            Self::Missed => "missed",
            Self::Running => "running",
        }
    }
}

impl FromStr for RunStatus {
    type Err = StoreError;

    fn from_str(value: &str) -> Result<Self, Self::Err> {
        match value {
            "ok" => Ok(Self::Ok),
            "failed" => Ok(Self::Failed),
            "skipped" => Ok(Self::Skipped),
            "missed" => Ok(Self::Missed),
            "running" => Ok(Self::Running),
            other => Err(rejected(
                errors::INVALID_PARAMS,
                format!("unknown run status {other}"),
            )),
        }
    }
}

/// A scheduled job.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct Job {
    /// Database identifier.
    pub id: i64,
    /// The bot that runs it.
    pub bot: String,
    /// Name, unique per bot.
    pub name: String,
    /// Schedule text; a relative `in` schedule is stored as the instant it resolved to.
    pub schedule_text: String,
    /// Prompt given to the agent.
    pub prompt: String,
    /// Working directory; `None` means the bot's home.
    pub cwd: Option<String>,
    /// Whether the job may be claimed.
    pub enabled: bool,
    /// The next occurrence; `None` once a one-shot job has been claimed.
    pub next_run_at: Option<i64>,
    /// When the latest run started.
    pub last_run_at: Option<i64>,
    /// How the latest run, skip, or miss ended.
    pub last_status: Option<RunStatus>,
    /// Consecutive failed runs.
    pub failure_streak: u32,
    /// Whether a late job runs once instead of skipping the missed occurrences.
    pub catch_up: bool,
    /// When results reach the user.
    pub notify: Notify,
    /// Who created it.
    pub created_by: Party,
}

/// Fields for a new job.
#[derive(Debug, Clone, Copy)]
pub struct NewJob<'a> {
    /// The bot that runs it; must exist.
    pub bot: &'a str,
    /// Name, unique per bot; must not be blank.
    pub name: &'a str,
    /// Schedule text accepted by [`schedule::parse`].
    pub schedule: &'a str,
    /// Prompt given to the agent; must not be blank.
    pub prompt: &'a str,
    /// Working directory; `None` means the bot's home.
    pub cwd: Option<&'a str>,
    /// Whether a late job runs once instead of skipping the missed occurrences.
    pub catch_up: bool,
    /// When results reach the user.
    pub notify: Notify,
    /// Who creates it.
    pub created_by: &'a Party,
}

/// A run that [`claim_due`] started.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Claim {
    /// The job, after its next occurrence was stored.
    pub job: Job,
    /// The `running` row in `job_runs`.
    pub run_id: i64,
    /// Earlier occurrences folded into this run.
    pub missed: u32,
    /// Whether someone started this run by hand with [`start_now`] rather than the schedule.
    pub manual: bool,
    /// Deadline for relaunching a queued run from an earlier daemon.
    pub recover_before: Option<i64>,
}

/// Matches jobs whose bot is not archived; an archived bot's jobs are never claimed.
const LIVE_BOT: &str = "bot IN (SELECT name FROM bots WHERE archived_at IS NULL)";

/// What [`finish_run`] did to the job.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Finish {
    /// Consecutive failed runs after this one.
    pub failure_streak: u32,
    /// Whether this run disabled the job.
    pub disabled: bool,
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

fn read(row: &Row<'_>) -> rusqlite::Result<Job> {
    let enabled: i64 = row.get(6)?;
    let last_status: Option<String> = row.get(9)?;
    let failure_streak: i64 = row.get(10)?;
    let catch_up: i64 = row.get(11)?;
    Ok(Job {
        id: row.get(0)?,
        bot: row.get(1)?,
        name: row.get(2)?,
        schedule_text: row.get(3)?,
        prompt: row.get(4)?,
        cwd: row.get(5)?,
        enabled: enabled != 0,
        next_run_at: row.get(7)?,
        last_run_at: row.get(8)?,
        last_status: last_status
            .map(|text| text.parse().map_err(|error| conversion(9, error)))
            .transpose()?,
        failure_streak: u32::try_from(failure_streak).map_err(|error| conversion(10, error))?,
        catch_up: catch_up != 0,
        notify: parse_column(row, 12)?,
        created_by: parse_column(row, 13)?,
    })
}

fn required<'a>(field: &str, value: &'a str) -> Result<&'a str, StoreError> {
    let value = value.trim();
    if value.is_empty() {
        return Err(rejected(
            errors::INVALID_PARAMS,
            format!("{field} must not be blank"),
        ));
    }
    Ok(value)
}

fn check_new(tx: &Transaction<'_>, bot: &str, name: &str) -> Result<(), StoreError> {
    if registry::get(tx, bot)?.is_none() {
        return Err(rejected(
            registry::BOT_NOT_FOUND,
            format!("bot {bot} was not found"),
        ));
    }
    let taken = tx
        .query_row(
            "SELECT 1 FROM jobs WHERE bot = ?1 AND name = ?2",
            (bot, name),
            |_| Ok(()),
        )
        .optional()?
        .is_some();
    if taken {
        return Err(rejected(
            errors::INVALID_PARAMS,
            format!("bot {bot} already has a job named {name}"),
        ));
    }
    Ok(())
}

/// Returns the text to store and the first occurrence after `now`.
fn first_run(text: &str, now: i64, tz: &TimeZone) -> Result<(String, i64), StoreError> {
    let parsed = schedule::parse(text, now)?;
    let never = || rejected(SCHEDULE_INVALID, format!("schedule {text:?} never fires"));
    let next = schedule::next_after(&parsed, now, tz).ok_or_else(never)?;
    let text = match parsed {
        // Stored as an instant so that re-parsing later does not move it.
        Schedule::At(at) => Timestamp::from_millisecond(at)
            .map_err(|error| rejected(SCHEDULE_INVALID, error.to_string()))?
            .to_string(),
        _ => text.trim().to_owned(),
    };
    Ok((text, next))
}

/// Creates a job and sets its first occurrence after `now`.
///
/// # Errors
///
/// Returns `invalid_params` for a blank name or prompt or a name the bot already uses,
/// `bot_not_found` for an unknown bot, `schedule_invalid` for schedule text that does not parse
/// or never fires after `now`, or a database error.
pub fn create(
    tx: &Transaction<'_>,
    new: &NewJob<'_>,
    now: i64,
    tz: &TimeZone,
) -> Result<Job, StoreError> {
    let name = required("name", new.name)?;
    let prompt = required("prompt", new.prompt)?;
    check_new(tx, new.bot, name)?;
    let (schedule_text, next_run_at) = first_run(new.schedule, now, tz)?;
    let id: i64 = tx.query_row(
        "INSERT INTO jobs (bot, name, schedule, prompt, cwd, next_run_at, catch_up, notify,
                           created_by, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) RETURNING id",
        (
            new.bot,
            name,
            &schedule_text,
            prompt,
            new.cwd,
            next_run_at,
            i64::from(new.catch_up),
            new.notify.as_str(),
            new.created_by.to_string(),
            now,
        ),
        |row| row.get(0),
    )?;
    get(tx, id)?.ok_or_else(|| not_found(id))
}

/// Looks a job up by id.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<Job>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM jobs WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?)
}

/// Lists jobs in creation order, only one bot's when `bot` is given.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn list(tx: &Transaction<'_>, bot: Option<&str>) -> Result<Vec<Job>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM jobs WHERE ?1 IS NULL OR bot = ?1 ORDER BY id"
    ))?;
    Ok(query.query_map([bot], read)?.collect::<Result<_, _>>()?)
}

/// Returns the first occurrence strictly after `now` for a job being resumed.
///
/// Intervals keep the phase of the stored occurrence. A one-shot whose time has passed, or a
/// stored schedule that no longer parses, gets `None`.
fn resumed_next(job: &Job, now: i64, tz: &TimeZone) -> Option<i64> {
    let parsed = schedule::parse(&job.schedule_text, now).ok()?;
    match (parsed, job.next_run_at) {
        (Schedule::Every(_) | Schedule::Cron(_), Some(next)) => {
            schedule::following(&parsed, next, now, tz)
        }
        _ => schedule::next_after(&parsed, now, tz),
    }
}

/// Enables or disables a job; enabling also clears its failure streak.
///
/// Enabling a disabled job moves its next occurrence to the first one strictly after `now`, so
/// occurrences that passed while it was paused are neither run nor recorded as missed. A
/// one-shot job whose time has passed is left with no next occurrence. Enabling a job that is
/// already enabled keeps its next occurrence.
///
/// # Errors
///
/// Returns `job_not_found` for an unknown id, or a database error.
pub fn set_enabled(
    tx: &Transaction<'_>,
    id: i64,
    enabled: bool,
    now: i64,
    tz: &TimeZone,
) -> Result<Job, StoreError> {
    let job = get(tx, id)?.ok_or_else(|| not_found(id))?;
    let next_run_at = if enabled && !job.enabled {
        resumed_next(&job, now, tz)
    } else {
        job.next_run_at
    };
    tx.execute(
        "UPDATE jobs SET enabled = ?2, next_run_at = ?3,
                         failure_streak = CASE WHEN ?2 = 1 THEN 0 ELSE failure_streak END
         WHERE id = ?1",
        (id, i64::from(enabled), next_run_at),
    )
    .map(drop)?;
    get(tx, id)?.ok_or_else(|| not_found(id))
}

/// Removes a job and its run history.
///
/// # Errors
///
/// Returns `job_not_found` for an unknown id, or a database error.
pub fn remove(tx: &Transaction<'_>, id: i64) -> Result<(), StoreError> {
    if tx.execute("DELETE FROM jobs WHERE id = ?1", [id])? == 0 {
        return Err(not_found(id));
    }
    Ok(())
}

/// Disables every enabled job and returns how many changed.
///
/// # Errors
///
/// Returns a database error if the update fails.
pub fn pause_all(tx: &Transaction<'_>) -> Result<usize, StoreError> {
    Ok(tx.execute("UPDATE jobs SET enabled = 0 WHERE enabled = 1", [])?)
}

fn set_next(tx: &Transaction<'_>, id: i64, next_run_at: Option<i64>) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE jobs SET next_run_at = ?2 WHERE id = ?1",
        (id, next_run_at),
    )
    .map(drop)?;
    Ok(())
}

fn set_last_status(tx: &Transaction<'_>, id: i64, status: RunStatus) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE jobs SET last_status = ?2 WHERE id = ?1",
        (id, status.as_str()),
    )
    .map(drop)?;
    Ok(())
}

/// Records a run that ended as soon as it was decided.
fn record_closed(
    tx: &Transaction<'_>,
    job_id: i64,
    status: RunStatus,
    summary: Option<&str>,
    now: i64,
) -> Result<(), StoreError> {
    tx.execute(
        "INSERT INTO job_runs (job_id, started_at, ended_at, status, summary)
         VALUES (?1, ?2, ?2, ?3, ?4)",
        (job_id, now, status.as_str(), summary),
    )
    .map(drop)?;
    Ok(())
}

fn record_missed(
    tx: &Transaction<'_>,
    job_id: i64,
    missed: u32,
    now: i64,
) -> Result<(), StoreError> {
    if missed == 0 {
        return Ok(());
    }
    let summary = if missed == 1 {
        "1 missed run".to_owned()
    } else {
        format!("{missed} missed runs")
    };
    record_closed(tx, job_id, RunStatus::Missed, Some(&summary), now)
}

fn is_running(tx: &Transaction<'_>, job_id: i64) -> Result<bool, StoreError> {
    Ok(tx
        .query_row(
            "SELECT 1 FROM job_runs WHERE job_id = ?1 AND status = 'running' LIMIT 1",
            [job_id],
            |_| Ok(()),
        )
        .optional()?
        .is_some())
}

fn start_run(tx: &Transaction<'_>, job_id: i64, now: i64, manual: bool) -> Result<i64, StoreError> {
    let run_id = tx.query_row(
        "INSERT INTO job_runs (job_id, started_at, status, launch_stage, manual)
         VALUES (?1, ?2, 'running', 1, ?3) RETURNING id",
        (job_id, now, manual),
        |row| row.get(0),
    )?;
    tx.execute(
        "UPDATE jobs SET last_run_at = ?2 WHERE id = ?1",
        (job_id, now),
    )
    .map(drop)?;
    Ok(run_id)
}

fn claim_one(
    tx: &Transaction<'_>,
    job: &Job,
    now: i64,
    tz: &TimeZone,
) -> Result<Option<Claim>, StoreError> {
    let Some(next_run_at) = job.next_run_at else {
        return Ok(None);
    };
    let Ok(parsed) = schedule::parse(&job.schedule_text, now) else {
        // A stored schedule that no longer parses would be due forever; park it instead.
        set_next(tx, job.id, None)?;
        return Ok(None);
    };
    let verdict = schedule::due(&parsed, next_run_at, now, job.catch_up, tz);
    if matches!(verdict, Due::NotYet(_)) {
        return Ok(None);
    }
    // At-most-once: the next occurrence is stored before any run is recorded.
    let following = schedule::following(&parsed, next_run_at, now, tz);
    set_next(tx, job.id, following)?;
    if following.is_none() {
        // A one-shot job has nothing left to run, so it reads as finished, not enabled.
        tx.execute("UPDATE jobs SET enabled = 0 WHERE id = ?1", [job.id])
            .map(drop)?;
    }
    let missed = match verdict {
        Due::Run { missed } => missed,
        Due::Skip { missed } => {
            record_missed(tx, job.id, missed, now)?;
            set_last_status(tx, job.id, RunStatus::Missed)?;
            return Ok(None);
        }
        Due::NotYet(_) => return Ok(None),
    };
    start_claimed(tx, job.id, missed, now)
}

/// Starts the run for a claimed occurrence, or records a skip when a run is still going.
fn start_claimed(
    tx: &Transaction<'_>,
    job_id: i64,
    missed: u32,
    now: i64,
) -> Result<Option<Claim>, StoreError> {
    record_missed(tx, job_id, missed, now)?;
    if is_running(tx, job_id)? {
        record_closed(
            tx,
            job_id,
            RunStatus::Skipped,
            Some("previous run still going"),
            now,
        )?;
        set_last_status(tx, job_id, RunStatus::Skipped)?;
        return Ok(None);
    }
    let run_id = start_run(tx, job_id, now, false)?;
    let job = get(tx, job_id)?.ok_or_else(|| not_found(job_id))?;
    Ok(Some(Claim {
        job,
        run_id,
        missed,
        manual: false,
        recover_before: None,
    }))
}

/// Starts a run for every enabled job whose next occurrence is at or before `now`.
///
/// For each due job this first stores the next occurrence (`NULL` for a one-shot job) and only
/// then records the run, so calling it again at the same `now` claims nothing. Occurrences folded
/// into a run, or passed over without `catch_up`, are recorded as one `missed` row whose summary
/// holds the count. A job whose previous run is still going gets a `skipped` row instead. Jobs of
/// archived bots are left alone.
///
/// # Errors
///
/// Returns a database error if reading or updating jobs fails.
pub fn claim_due(tx: &Transaction<'_>, now: i64, tz: &TimeZone) -> Result<Vec<Claim>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM jobs WHERE enabled = 1 AND next_run_at <= ?1 AND {LIVE_BOT}
         ORDER BY next_run_at, id"
    ))?;
    let jobs: Vec<Job> = query.query_map([now], read)?.collect::<Result<_, _>>()?;
    let mut claims = Vec::new();
    for job in &jobs {
        if let Some(claim) = claim_one(tx, job, now, tz)? {
            claims.push(claim);
        }
    }
    Ok(claims)
}

/// Records that the launcher is about to attempt its first side effect.
///
/// # Errors
///
/// Returns an error if the run could not be moved out of the queue.
pub fn begin_launch(tx: &Transaction<'_>, run_id: i64) -> Result<(), StoreError> {
    let changed = tx.execute(
        "UPDATE job_runs SET launch_stage = 2
         WHERE id = ?1 AND status = 'running' AND launch_stage = 1",
        [run_id],
    )?;
    if changed == 0 {
        return Err(run_not_running(run_id));
    }
    Ok(())
}

/// Checks that a delayed terminal request still belongs to a launching run.
///
/// # Errors
///
/// Returns a database error if the run could not be checked.
pub fn launching(tx: &Transaction<'_>, run_id: i64) -> Result<bool, StoreError> {
    Ok(tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM job_runs WHERE id = ?1
         AND status = 'running' AND launch_stage = 2 AND terminal IS NULL)",
        [run_id],
        |row| row.get(0),
    )?)
}

/// A still-open run and the evidence used to recover it.
pub struct Recovery {
    /// The persistent run id.
    pub id: i64,
    /// The job that was claimed.
    pub job_id: i64,
    /// The already recorded terminal, if any.
    pub terminal: Option<i64>,
    /// When the schedule or manual command claimed the run.
    pub started_at: i64,
    /// Whether the launch came from a manual command.
    pub manual: bool,
}

/// Reads the last run id that belongs to recovery on startup.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn recovery_bound(tx: &Transaction<'_>) -> Result<i64, StoreError> {
    Ok(
        tx.query_row("SELECT COALESCE(MAX(id), 0) FROM job_runs", [], |row| {
            row.get(0)
        })?,
    )
}

/// Reads one page of queued or already dispatched runs, oldest first.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn recovery_page(
    tx: &Transaction<'_>,
    after: i64,
    through: i64,
    queued: bool,
) -> Result<Vec<Recovery>, StoreError> {
    let mut query = tx.prepare(
        "SELECT id, job_id, terminal, started_at, manual
         FROM job_runs WHERE status = 'running' AND id > ?1 AND id <= ?2
           AND (launch_stage = 1 AND terminal IS NULL) = ?3
         ORDER BY id LIMIT 32",
    )?;
    Ok(query
        .query_map((after, through, queued), |row| {
            Ok(Recovery {
                id: row.get(0)?,
                job_id: row.get(1)?,
                terminal: row.get(2)?,
                started_at: row.get(3)?,
                manual: row.get(4)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

/// Ends a running run and updates its job's status and failure streak.
///
/// A failure adds to the streak and success clears it; the third failure in a row disables the
/// job. Other statuses leave the streak alone.
///
/// # Errors
///
/// Returns `invalid_params` for [`RunStatus::Running`], `job_not_found` when no running run has
/// that id, or a database error.
pub fn finish_run(
    tx: &Transaction<'_>,
    run_id: i64,
    status: RunStatus,
    summary: Option<&str>,
    now: i64,
) -> Result<Finish, StoreError> {
    finish(tx, run_id, status, summary, now, false)
}

/// Marks a run whose launcher may have started without enough evidence to adopt it.
///
/// # Errors
///
/// Returns an error if the run is closed or the database update fails.
pub fn finish_uncertain(
    tx: &Transaction<'_>,
    run_id: i64,
    summary: Option<&str>,
    now: i64,
) -> Result<Finish, StoreError> {
    finish(tx, run_id, RunStatus::Failed, summary, now, true)
}

fn finish(
    tx: &Transaction<'_>,
    run_id: i64,
    status: RunStatus,
    summary: Option<&str>,
    now: i64,
    uncertain: bool,
) -> Result<Finish, StoreError> {
    if status == RunStatus::Running {
        return Err(rejected(
            errors::INVALID_PARAMS,
            "a run cannot finish as running",
        ));
    }
    let job_id: i64 = tx
        .query_row(
            "UPDATE job_runs SET status = ?2, ended_at = ?3, summary = ?4,
               launch_stage = CASE WHEN ?5 THEN 3 ELSE launch_stage END
             WHERE id = ?1 AND status = 'running' RETURNING job_id",
            (run_id, status.as_str(), now, summary, uncertain),
            |row| row.get(0),
        )
        .optional()?
        .ok_or_else(|| run_not_running(run_id))?;
    let (streak, enabled): (i64, i64) = tx.query_row(
        "UPDATE jobs SET last_status = ?2,
                         failure_streak = CASE WHEN ?3 THEN failure_streak
                                               WHEN ?2 = 'failed' THEN failure_streak + 1
                                               WHEN ?2 = 'ok' THEN 0
                                               ELSE failure_streak END
         WHERE id = ?1 RETURNING failure_streak, enabled",
        (job_id, status.as_str(), uncertain),
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    let failure_streak = u32::try_from(streak).unwrap_or(u32::MAX);
    let disabled = !uncertain
        && status == RunStatus::Failed
        && failure_streak >= FAILURE_LIMIT
        && enabled != 0;
    if disabled {
        tx.execute("UPDATE jobs SET enabled = 0 WHERE id = ?1", [job_id])
            .map(drop)?;
    }
    Ok(Finish {
        failure_streak,
        disabled,
    })
}

/// Lists running runs as `(run id, job id, terminal)`, oldest first.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn running(tx: &Transaction<'_>) -> Result<Vec<(i64, i64, Option<i64>)>, StoreError> {
    let mut query = tx.prepare(
        "SELECT id, job_id, terminal FROM job_runs WHERE status = 'running' ORDER BY id",
    )?;
    Ok(query
        .query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?
        .collect::<Result<_, _>>()?)
}

/// One recorded run of a job.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct JobRun {
    /// Database identifier.
    pub id: i64,
    /// The job that ran.
    pub job_id: i64,
    /// When the run started.
    pub started_at: i64,
    /// When the run ended; `None` while it is going.
    pub ended_at: Option<i64>,
    /// How the run ended, or [`RunStatus::Running`].
    pub status: RunStatus,
    /// The terminal the run used.
    pub terminal: Option<i64>,
    /// The agent's summary or the failure reason.
    pub summary: Option<String>,
    /// The launch could not be verified after an interruption.
    pub launch_uncertain: bool,
}

fn read_run(row: &Row<'_>) -> rusqlite::Result<JobRun> {
    Ok(JobRun {
        id: row.get(0)?,
        job_id: row.get(1)?,
        started_at: row.get(2)?,
        ended_at: row.get(3)?,
        status: parse_column(row, 4)?,
        terminal: row.get(5)?,
        summary: row.get(6)?,
        launch_uncertain: row.get(7)?,
    })
}

/// Lists a job's runs, newest first, at most `limit` of them.
///
/// # Errors
///
/// Returns `job_not_found` for an unknown job, or a database error.
pub fn runs(tx: &Transaction<'_>, job_id: i64, limit: u32) -> Result<Vec<JobRun>, StoreError> {
    if get(tx, job_id)?.is_none() {
        return Err(not_found(job_id));
    }
    let mut query = tx.prepare(
        "SELECT id, job_id, started_at, ended_at, status, terminal, summary, launch_stage = 3
         FROM job_runs WHERE job_id = ?1 ORDER BY id DESC LIMIT ?2",
    )?;
    Ok(query
        .query_map((job_id, i64::from(limit)), read_run)?
        .collect::<Result<_, _>>()?)
}

/// A finished run together with the job it belongs to.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
pub struct JobRunSummary {
    /// The bot that owns the job.
    pub bot: String,
    /// The job's name.
    pub name: String,
    /// The run itself.
    pub run: JobRun,
}

/// Lists runs that ended `ok` or `failed` at or after `since`, in the order they ended.
///
/// Skipped and missed runs never started a session, so they are left out.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn ended_since(tx: &Transaction<'_>, since: i64) -> Result<Vec<JobRunSummary>, StoreError> {
    let mut query = tx.prepare(
        "SELECT r.id, r.job_id, r.started_at, r.ended_at, r.status, r.terminal, r.summary,
                r.launch_stage = 3, j.bot, j.name
         FROM job_runs r JOIN jobs j ON j.id = r.job_id
         WHERE r.ended_at >= ?1 AND r.status IN ('ok', 'failed')
         ORDER BY r.ended_at, r.id",
    )?;
    Ok(query
        .query_map([since], |row| {
            Ok(JobRunSummary {
                run: read_run(row)?,
                bot: row.get(8)?,
                name: row.get(9)?,
            })
        })?
        .collect::<Result<_, _>>()?)
}

/// Returns when the latest run of a job before `before_run` that started a session began.
///
/// Only runs that ended `ok` or `failed` with a recorded terminal count. Skipped and missed runs
/// never started a session, and neither did a failure before launch, such as a missing shell
/// environment, which has no terminal.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn last_session_start(
    tx: &Transaction<'_>,
    job_id: i64,
    before_run: i64,
) -> Result<Option<i64>, StoreError> {
    Ok(tx.query_row(
        "SELECT MAX(started_at) FROM job_runs
         WHERE job_id = ?1 AND id < ?2 AND status IN ('ok', 'failed')
           AND terminal IS NOT NULL",
        (job_id, before_run),
        |row| row.get(0),
    )?)
}

/// Starts a run of a job right away, outside its schedule.
///
/// The schedule and the `enabled` flag are left alone, so a paused job can still be run by
/// hand.
///
/// # Errors
///
/// Returns `job_not_found` for an unknown job, `job_running` when its previous run is still
/// going, or a database error.
pub fn start_now(tx: &Transaction<'_>, job_id: i64, now: i64) -> Result<Claim, StoreError> {
    if get(tx, job_id)?.is_none() {
        return Err(not_found(job_id));
    }
    if is_running(tx, job_id)? {
        return Err(rejected(
            JOB_RUNNING,
            format!("job {job_id} is still running"),
        ));
    }
    let run_id = start_run(tx, job_id, now, true)?;
    let job = get(tx, job_id)?.ok_or_else(|| not_found(job_id))?;
    Ok(Claim {
        job,
        run_id,
        missed: 0,
        manual: true,
        recover_before: None,
    })
}

/// Records the terminal a running run uses.
///
/// # Errors
///
/// Returns `job_not_found` when no running run has that id, or a database error.
pub fn set_run_terminal(
    tx: &Transaction<'_>,
    run_id: i64,
    terminal: i64,
) -> Result<(), StoreError> {
    let changed = tx.execute(
        "UPDATE job_runs SET terminal = ?2 WHERE id = ?1 AND status = 'running'
           AND (terminal IS NULL OR terminal = ?2)",
        (run_id, terminal),
    )?;
    if changed == 0 {
        return Err(run_not_running(run_id));
    }
    Ok(())
}

/// Returns the earliest next occurrence among enabled jobs of bots that are not archived.
///
/// Archived bots' jobs are left out as in [`claim_due`]; otherwise an overdue one that is never
/// claimed would keep the clock firing.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn next_due_at(tx: &Transaction<'_>) -> Result<Option<i64>, StoreError> {
    Ok(tx.query_row(
        &format!("SELECT MIN(next_run_at) FROM jobs WHERE enabled = 1 AND {LIVE_BOT}"),
        [],
        |row| row.get(0),
    )?)
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use crate::bots::registry::{self, BotAgent, BotRole, NewBot};
    use krill_core::store::Store;

    const MIN: i64 = 60_000;
    const HOUR: i64 = 60 * MIN;
    /// 2026-12-09T00:00:00Z.
    const T0: i64 = 1_796_774_400_000;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(std::path::PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-jobs-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let mut store = Store::open(&dir.join("session.db")).unwrap();
        store
            .write(|tx| {
                for name in ["web", "ops"] {
                    drop(registry::create(
                        tx,
                        &NewBot {
                            name,
                            display_name: name,
                            role: BotRole::Member,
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

    fn utc() -> TimeZone {
        TimeZone::UTC
    }

    fn new_job<'a>(bot: &'a str, name: &'a str, schedule: &'a str) -> NewJob<'a> {
        NewJob {
            bot,
            name,
            schedule,
            prompt: "check the build",
            cwd: None,
            catch_up: true,
            notify: Notify::OnFailure,
            created_by: &Party::Me,
        }
    }

    fn assert_code<T: std::fmt::Debug>(result: Result<T, StoreError>, expected: &str) {
        match result {
            Err(StoreError::Orchestration { code, .. }) => assert_eq!(code, expected),
            other => panic!("expected {expected}, got {other:?}"),
        }
    }

    #[test]
    fn create_sets_first_run() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let job = create(tx, &new_job("web", "hourly", "every 60m"), T0, &utc())?;
                assert_eq!(job.next_run_at, Some(T0 + HOUR));
                assert!(job.enabled);
                assert_eq!(job.failure_streak, 0);
                assert_eq!(job.last_status, None);
                assert_eq!(job.created_by, Party::Me);
                assert_eq!(get(tx, job.id)?, Some(job));
                let once = create(tx, &new_job("web", "soon", "in 30m"), T0, &utc())?;
                assert_eq!(once.next_run_at, Some(T0 + 30 * MIN));
                assert_eq!(once.schedule_text, "2026-12-09T00:30:00Z");
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn create_rejects_bad_input() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let tz = utc();
                assert_code(
                    create(tx, &new_job("web", "a", "every 0m"), T0, &tz),
                    SCHEDULE_INVALID,
                );
                assert_code(
                    create(tx, &new_job("web", "a", "2026-12-08T00:00:00Z"), T0, &tz),
                    SCHEDULE_INVALID,
                );
                assert_code(
                    create(tx, &new_job("web", "a", "0 0 31 2 *"), T0, &tz),
                    SCHEDULE_INVALID,
                );
                assert_code(
                    create(tx, &new_job("ghost", "a", "every 1h"), T0, &tz),
                    registry::BOT_NOT_FOUND,
                );
                drop(create(tx, &new_job("web", "a", "every 1h"), T0, &tz)?);
                assert_code(
                    create(tx, &new_job("web", "a", "every 1h"), T0, &tz),
                    errors::INVALID_PARAMS,
                );
                assert_code(
                    create(tx, &new_job("web", " ", "every 1h"), T0, &tz),
                    errors::INVALID_PARAMS,
                );
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn list_filters_by_bot_and_remove() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                let tz = utc();
                let a = create(tx, &new_job("web", "a", "every 1h"), T0, &tz)?;
                drop(create(tx, &new_job("ops", "b", "every 1h"), T0, &tz)?);
                assert_eq!(list(tx, None)?.len(), 2);
                assert_eq!(list(tx, Some("web"))?, vec![a.clone()]);
                remove(tx, a.id)?;
                assert_eq!(get(tx, a.id)?, None);
                assert_code(remove(tx, a.id), JOB_NOT_FOUND);
                assert_code(set_enabled(tx, a.id, false, T0, &tz), JOB_NOT_FOUND);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn claim_advances_before_run_and_is_single() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "hourly", "every 60m"), T0, &tz)?;
            let now = T0 + HOUR;
            let claims = claim_due(tx, now, &tz)?;
            assert_eq!(claims.len(), 1);
            let claim = &claims[0];
            assert_eq!(claim.job.id, job.id);
            assert_eq!(claim.missed, 0);
            assert_eq!(claim.job.next_run_at, Some(T0 + 2 * HOUR));
            assert_eq!(claim.job.last_run_at, Some(now));
            assert_eq!(get(tx, job.id)?.unwrap().next_run_at, Some(T0 + 2 * HOUR));
            assert_eq!(running(tx)?, vec![(claim.run_id, job.id, None)]);
            assert!(claim_due(tx, now, &tz)?.is_empty());
            assert_eq!(next_due_at(tx)?, Some(T0 + 2 * HOUR));
            Ok(())
        })
    }

    #[test]
    fn claim_records_missed_runs() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "hourly", "every 60m"), T0, &tz)?;
            let claims = claim_due(tx, T0 + 7 * HOUR, &tz)?;
            assert_eq!(claims.len(), 1);
            assert_eq!(claims[0].missed, 5);
            let (status, summary): (String, Option<String>) = tx.query_row(
                "SELECT status, summary FROM job_runs WHERE job_id = ?1 AND status = 'missed'",
                [job.id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?;
            assert_eq!(status, "missed");
            assert_eq!(summary.as_deref(), Some("5 missed runs"));
            Ok(())
        })
    }

    #[test]
    fn claim_without_catch_up_skips() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let mut new = new_job("web", "hourly", "every 60m");
            new.catch_up = false;
            let job = create(tx, &new, T0, &tz)?;
            assert!(claim_due(tx, T0 + 7 * HOUR, &tz)?.is_empty());
            let after = get(tx, job.id)?.unwrap();
            assert_eq!(after.next_run_at, Some(T0 + 8 * HOUR));
            assert_eq!(after.last_status, Some(RunStatus::Missed));
            assert!(running(tx)?.is_empty());
            Ok(())
        })
    }

    #[test]
    fn one_shot_clears_next_run() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "once", "in 30m"), T0, &tz)?;
            let claims = claim_due(tx, T0 + 30 * MIN, &tz)?;
            assert_eq!(claims.len(), 1);
            let after = get(tx, job.id)?.unwrap();
            assert_eq!(after.next_run_at, None);
            assert!(!after.enabled);
            assert_eq!(next_due_at(tx)?, None);
            assert!(claim_due(tx, T0 + 2 * HOUR, &tz)?.is_empty());
            Ok(())
        })
    }

    #[test]
    fn disabled_jobs_are_never_claimed() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let a = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            let b = create(tx, &new_job("ops", "b", "every 60m"), T0, &tz)?;
            assert!(!set_enabled(tx, a.id, false, T0, &tz)?.enabled);
            assert_eq!(claim_due(tx, T0 + HOUR, &tz)?.len(), 1);
            assert_eq!(pause_all(tx)?, 1);
            assert!(!get(tx, b.id)?.unwrap().enabled);
            assert!(claim_due(tx, T0 + 5 * HOUR, &tz)?.is_empty());
            assert_eq!(next_due_at(tx)?, None);
            Ok(())
        })
    }

    #[test]
    fn overlapping_run_is_skipped() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            assert_eq!(claim_due(tx, T0 + HOUR, &tz)?.len(), 1);
            // Occurrences at 2h, 3h, and 4h elapsed while the first run is still going.
            assert!(claim_due(tx, T0 + 5 * HOUR, &tz)?.is_empty());
            let after = get(tx, job.id)?.unwrap();
            assert_eq!(after.last_status, Some(RunStatus::Skipped));
            assert_eq!(after.next_run_at, Some(T0 + 6 * HOUR));
            assert_eq!(running(tx)?.len(), 1);
            let mut query = tx.prepare(
                "SELECT status, summary FROM job_runs WHERE job_id = ?1 AND status != 'running'
                 ORDER BY id",
            )?;
            let closed: Vec<(String, Option<String>)> = query
                .query_map([job.id], |row| Ok((row.get(0)?, row.get(1)?)))?
                .collect::<Result<_, _>>()?;
            assert_eq!(
                closed,
                vec![
                    ("missed".to_owned(), Some("2 missed runs".to_owned())),
                    (
                        "skipped".to_owned(),
                        Some("previous run still going".to_owned())
                    ),
                ]
            );
            Ok(())
        })
    }

    #[test]
    fn finish_and_terminal_round_trip() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            let run = claim_due(tx, T0 + HOUR, &tz)?[0].run_id;
            set_run_terminal(tx, run, 42)?;
            assert_eq!(running(tx)?, vec![(run, job.id, Some(42))]);
            let finish = finish_run(tx, run, RunStatus::Ok, Some("all green"), T0 + HOUR + MIN)?;
            assert_eq!(
                finish,
                Finish {
                    failure_streak: 0,
                    disabled: false
                }
            );
            assert!(running(tx)?.is_empty());
            assert_eq!(get(tx, job.id)?.unwrap().last_status, Some(RunStatus::Ok));
            assert_code(
                finish_run(tx, run, RunStatus::Ok, None, T0 + 2 * HOUR),
                JOB_NOT_FOUND,
            );
            assert_code(set_run_terminal(tx, 999, 1), JOB_NOT_FOUND);
            Ok(())
        })
    }

    #[test]
    fn start_now_runs_paused_job_once_and_lists_runs() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            let job = set_enabled(tx, job.id, false, T0, &tz)?;
            let claim = start_now(tx, job.id, T0 + MIN)?;
            assert_eq!(claim.missed, 0);
            assert_eq!(claim.job.next_run_at, job.next_run_at);
            assert!(!claim.job.enabled);
            assert_code(start_now(tx, job.id, T0 + 2 * MIN), JOB_RUNNING);
            assert_code(start_now(tx, 999, T0), JOB_NOT_FOUND);
            let _finish = finish_run(tx, claim.run_id, RunStatus::Ok, Some("fine"), T0 + 3 * MIN)?;
            let second = start_now(tx, job.id, T0 + 4 * MIN)?;
            let listed = runs(tx, job.id, 10)?;
            assert_eq!(
                listed.iter().map(|run| run.id).collect::<Vec<_>>(),
                [second.run_id, claim.run_id]
            );
            assert_eq!(listed[1].status, RunStatus::Ok);
            assert_eq!(listed[1].summary.as_deref(), Some("fine"));
            assert_eq!(listed[1].ended_at, Some(T0 + 3 * MIN));
            assert_eq!(runs(tx, job.id, 1)?.len(), 1);
            assert_code(runs(tx, 999, 1), JOB_NOT_FOUND);
            Ok(())
        })
    }

    #[test]
    fn third_failure_disables_job() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            let mut last = None;
            for hour in 1..=3 {
                let now = T0 + hour * HOUR;
                let run = claim_due(tx, now, &tz)?[0].run_id;
                last = Some(finish_run(
                    tx,
                    run,
                    RunStatus::Failed,
                    Some("boom"),
                    now + MIN,
                )?);
            }
            assert_eq!(
                last,
                Some(Finish {
                    failure_streak: 3,
                    disabled: true
                })
            );
            let after = get(tx, job.id)?.unwrap();
            assert!(!after.enabled);
            assert_eq!(after.last_status, Some(RunStatus::Failed));
            assert!(claim_due(tx, T0 + 9 * HOUR, &tz)?.is_empty());
            let resumed = set_enabled(tx, job.id, true, T0 + 9 * HOUR, &tz)?;
            assert_eq!(resumed.failure_streak, 0);
            Ok(())
        })
    }

    #[test]
    fn resume_does_not_catch_up_paused_period() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            drop(set_enabled(tx, job.id, false, T0 + MIN, &tz)?);
            let now = T0 + 6 * HOUR + 10 * MIN;
            let resumed = set_enabled(tx, job.id, true, now, &tz)?;
            assert!(resumed.enabled);
            assert_eq!(resumed.next_run_at, Some(T0 + 7 * HOUR));
            assert!(claim_due(tx, now, &tz)?.is_empty());
            assert!(get(tx, job.id)?.unwrap().next_run_at.unwrap() > now);
            // Enabling a job that is already enabled leaves its due occurrence alone.
            let due = create(tx, &new_job("web", "b", "every 60m"), T0, &tz)?;
            let again = set_enabled(tx, due.id, true, T0 + 2 * HOUR, &tz)?;
            assert_eq!(again.next_run_at, Some(T0 + HOUR));
            Ok(())
        })
    }

    #[test]
    fn resume_of_passed_one_shot_clears_next_run() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "once", "in 30m"), T0, &tz)?;
            drop(set_enabled(tx, job.id, false, T0, &tz)?);
            let resumed = set_enabled(tx, job.id, true, T0 + HOUR, &tz)?;
            assert_eq!(resumed.next_run_at, None);
            assert!(claim_due(tx, T0 + HOUR, &tz)?.is_empty());
            let early = create(tx, &new_job("web", "later", "in 2h"), T0, &tz)?;
            drop(set_enabled(tx, early.id, false, T0, &tz)?);
            let resumed = set_enabled(tx, early.id, true, T0 + HOUR, &tz)?;
            assert_eq!(resumed.next_run_at, Some(T0 + 2 * HOUR));
            Ok(())
        })
    }

    #[test]
    fn success_resets_streak() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            drop(create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?);
            let run = claim_due(tx, T0 + HOUR, &tz)?[0].run_id;
            let failed = finish_run(tx, run, RunStatus::Failed, None, T0 + HOUR)?;
            assert_eq!(failed.failure_streak, 1);
            let run = claim_due(tx, T0 + 2 * HOUR, &tz)?[0].run_id;
            let ok = finish_run(tx, run, RunStatus::Ok, None, T0 + 2 * HOUR)?;
            assert_eq!(ok.failure_streak, 0);
            assert_code(
                finish_run(tx, run, RunStatus::Running, None, T0),
                errors::INVALID_PARAMS,
            );
            Ok(())
        })
    }

    #[test]
    fn ended_runs_and_last_session_start() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            let job = create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?;
            let first = claim_due(tx, T0 + HOUR, &tz)?[0].run_id;
            set_run_terminal(tx, first, 7)?;
            let _ok = finish_run(tx, first, RunStatus::Ok, Some("fine"), T0 + HOUR + MIN)?;
            let skipped = claim_due(tx, T0 + 2 * HOUR, &tz)?[0].run_id;
            let _skip = finish_run(tx, skipped, RunStatus::Skipped, None, T0 + 2 * HOUR)?;
            // A failure before launch, such as a missing shell environment, has no terminal.
            let unlaunched = claim_due(tx, T0 + 3 * HOUR, &tz)?[0].run_id;
            let end = T0 + 3 * HOUR + MIN;
            let _fail = finish_run(tx, unlaunched, RunStatus::Failed, Some("no env"), end)?;
            let current = claim_due(tx, T0 + 4 * HOUR, &tz)?[0].run_id;
            assert_eq!(last_session_start(tx, job.id, current)?, Some(T0 + HOUR));
            assert_eq!(last_session_start(tx, job.id, first)?, None);
            let ended = ended_since(tx, T0 + HOUR)?;
            let ids: Vec<i64> = ended.iter().map(|ended| ended.run.id).collect();
            assert_eq!(ids, [first, unlaunched]);
            assert_eq!(ended[0].bot, "web");
            assert_eq!(ended[0].name, "a");
            assert_eq!(ended[0].run.summary.as_deref(), Some("fine"));
            assert_eq!(ended_since(tx, T0 + 2 * HOUR)?.len(), 1);
            Ok(())
        })
    }

    #[test]
    fn archived_bot_jobs_are_not_claimed() -> Result<(), StoreError> {
        let (_dir, mut store) = setup();
        store.write(|tx| {
            let tz = utc();
            drop(create(tx, &new_job("web", "a", "every 60m"), T0, &tz)?);
            let ops = create(tx, &new_job("ops", "b", "every 2h"), T0, &tz)?;
            registry::archive(tx, "web", T0)?;
            assert_eq!(next_due_at(tx)?, Some(T0 + 2 * HOUR));
            assert!(claim_due(tx, T0 + HOUR, &tz)?.is_empty());
            let claims = claim_due(tx, T0 + 2 * HOUR, &tz)?;
            assert_eq!(claims.len(), 1);
            assert_eq!(claims[0].job.id, ops.id);
            assert!(!claims[0].manual);
            let _ok = finish_run(tx, claims[0].run_id, RunStatus::Ok, None, T0 + 2 * HOUR)?;
            assert!(start_now(tx, ops.id, T0 + 2 * HOUR)?.manual);
            Ok(())
        })
    }
}
