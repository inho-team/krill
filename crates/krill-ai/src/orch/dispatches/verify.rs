//! Durable verification claims, check results, and outcomes.

use krill_protocol::orch::EscalationReason;
use rusqlite::{OptionalExtension, Transaction, params};

use super::{
    COLUMNS, Dispatch, Mode, Outcome, PendingReport, Policy, Settlement, WorkerReport,
    check_identity, dispatch_task, escalation, failed_status, finish, invalid, read, record_report,
    repeated_failure, require,
};
use krill_core::store::StoreError;

/// Metadata for one executed or synthetic check.
pub struct NewCheck<'a> {
    /// Attempt whose changes were checked.
    pub dispatch_id: i64,
    /// Zero-based verification round.
    pub round: u32,
    /// Stable check identifier.
    pub check_key: &'a str,
    /// Whether this check permits completion.
    pub ok: bool,
    /// Whether a passing check recorded a warning.
    pub warning: bool,
    /// Process exit status, if any.
    pub exit_code: Option<i32>,
    /// Execution duration in milliseconds.
    pub duration_ms: u64,
    /// Bounded end of the check output.
    pub output_tail: &'a str,
}

/// One verification result in a dispatch's persisted check history.
#[derive(serde::Serialize)]
pub struct CheckResult {
    /// Zero-based verification round.
    pub round: u32,
    /// Stable check identifier.
    pub check_key: String,
    /// Whether this check permits completion.
    pub ok: bool,
    /// Whether a passing check recorded a warning.
    pub warning: bool,
    /// Process exit status, if any.
    pub exit_code: Option<i32>,
    /// Execution duration in milliseconds, if recorded.
    pub duration_ms: Option<i64>,
    /// Bounded end of the check output, if recorded.
    pub output_tail: Option<String>,
    /// When the check was recorded, in Unix milliseconds.
    pub created_at: i64,
}

/// Counts reports awaiting a verification claim.
///
/// # Errors
///
/// Returns a storage error if the count cannot be read.
pub fn queued_checks(tx: &Transaction<'_>) -> Result<u32, StoreError> {
    Ok(tx.query_row(
        "SELECT COUNT(*) FROM dispatches WHERE status = 'verifying' AND verify_started_at IS NULL",
        [],
        |row| row.get(0),
    )?)
}

/// Reads a dispatch's checks in execution order, including earlier rounds.
///
/// # Errors
///
/// Returns a storage error if the history cannot be read.
pub fn checks(tx: &Transaction<'_>, id: i64) -> Result<Vec<CheckResult>, StoreError> {
    let mut query = tx.prepare(
        "SELECT round, check_key, ok, warning, exit_code, duration_ms, output_tail, created_at
         FROM dispatch_checks WHERE dispatch_id = ?1 ORDER BY id",
    )?;
    crate::orch::collect(&mut query, [id], |row| {
        Ok(CheckResult {
            round: row.get(0)?,
            check_key: row.get(1)?,
            ok: row.get(2)?,
            warning: row.get(3)?,
            exit_code: row.get(4)?,
            duration_ms: row.get(5)?,
            output_tail: row.get(6)?,
            created_at: row.get(7)?,
        })
    })
}

/// Verification results that control the final dispatch transition.
pub enum Verdict<'a> {
    /// All required checks passed.
    Passed,
    /// A required check failed.
    Failed {
        /// Stable key of the failure.
        check_key: &'a str,
        /// Explanation of the failure.
        summary: &'a str,
        /// End of the failed check's output.
        output_tail: &'a str,
    },
}

/// Verification settlement and the mailbox message to deliver.
#[derive(Debug, PartialEq, Eq)]
pub enum Conclusion {
    /// Verification passed.
    Completed {
        /// Coordinator report sequence.
        report: i64,
    },
    /// The worker can fix the failure and report again.
    Bounced {
        /// Worker note sequence.
        note: i64,
    },
    /// Verification ended in failure.
    Failed {
        /// Coordinator escalation sequence.
        escalation: i64,
    },
    /// Repeated failures require coordinator intervention.
    Handover {
        /// Coordinator escalation sequence.
        escalation: i64,
    },
    /// The coordinator's own attempt failed verification.
    TakeoverFailed {
        /// Coordinator report sequence.
        report: i64,
    },
    /// The attempt left verification while the checks were running.
    Superseded,
}

/// Queues a successful report for verification without sending it to the coordinator yet.
///
/// # Errors
///
/// Rejects reports with a mismatched identity, an unsuccessful outcome, or an inactive or already
/// verifying dispatch. Also returns storage errors.
pub fn begin_verify(
    tx: &Transaction<'_>,
    id: i64,
    report: &WorkerReport<'_>,
    now: i64,
) -> Result<Dispatch, StoreError> {
    let dispatch = require(tx, id)?;
    check_identity(&dispatch, report.worker)?;
    if dispatch.status == "verifying" {
        return Err(invalid(format!("dispatch {id} is being verified")));
    }
    if dispatch.status != "dispatched" || report.outcome != Outcome::Succeeded {
        return Err(invalid(format!("dispatch {id} cannot start verification")));
    }
    let pending = serde_json::json!({
        "subject": report.subject, "body": report.body, "payload": report.payload
    });
    Ok(tx.query_row(
        &format!(
            "UPDATE dispatches SET status = 'verifying', pending_report = ?2,
                   verify_started_at = NULL, updated_at = ?3 WHERE id = ?1 RETURNING {COLUMNS}"
        ),
        (id, serde_json::to_string(&pending)?, now),
        read,
    )?)
}

/// Claims the oldest queued verification.
///
/// # Errors
///
/// Returns a storage error if the claim fails.
pub fn claim_verify(tx: &Transaction<'_>, now: i64) -> Result<Option<Dispatch>, StoreError> {
    claim_verify_excluding(tx, now, &[])
}

/// Claims the oldest queued verification that was not deferred by the verifier.
///
/// # Errors
///
/// Returns a storage error if the claim fails.
pub fn claim_verify_excluding(
    tx: &Transaction<'_>,
    now: i64,
    deferred: &[i64],
) -> Result<Option<Dispatch>, StoreError> {
    Ok(tx
        .query_row(
            &format!(
                "UPDATE dispatches SET verify_started_at = ?1 WHERE id = (
                    SELECT id FROM dispatches WHERE status = 'verifying'
                      AND verify_started_at IS NULL AND id NOT IN (SELECT value FROM json_each(?2))
                    ORDER BY updated_at, id LIMIT 1
                  ) RETURNING {COLUMNS}"
            ),
            (now, serde_json::to_string(deferred)?),
            read,
        )
        .optional()?)
}

/// Requeues a verification if its original claim is still active.
///
/// # Errors
///
/// Returns a storage error if the claim or provisional results cannot be cleared.
pub fn release_verify_claim(
    tx: &Transaction<'_>,
    id: i64,
    round: u32,
    started_at: i64,
) -> Result<(), StoreError> {
    let changed = tx.execute(
        "UPDATE dispatches SET verify_started_at = NULL WHERE id = ?1 AND status = 'verifying'
           AND verify_started_at = ?2 AND bounce_count = ?3",
        (id, started_at, round),
    )?;
    if changed != 0 {
        clear_round(tx, id, round)?;
    }
    Ok(())
}

fn clear_round(tx: &Transaction<'_>, id: i64, round: u32) -> Result<(), StoreError> {
    let _removed = tx.execute(
        "DELETE FROM dispatch_checks WHERE dispatch_id = ?1 AND round = ?2",
        (id, round),
    )?;
    Ok(())
}

/// Requeues claimed work after a restart, removing the interrupted round's provisional results.
///
/// # Errors
///
/// Returns a storage error if the queue cannot be reset.
pub fn clear_verify_claims(tx: &Transaction<'_>) -> Result<u64, StoreError> {
    let _removed = tx.execute(
        "DELETE FROM dispatch_checks AS c WHERE EXISTS (
             SELECT 1 FROM dispatches d WHERE d.id = c.dispatch_id AND d.bounce_count = c.round
               AND d.status = 'verifying' AND d.verify_started_at IS NOT NULL
         )",
        [],
    )?;
    let changed = tx.execute(
        "UPDATE dispatches SET verify_started_at = NULL WHERE status = 'verifying'
           AND verify_started_at IS NOT NULL",
        [],
    )?;
    Ok(u64::try_from(changed).unwrap_or(u64::MAX))
}

/// Stores a check result for the active round, discarding results for a superseded verification.
///
/// # Errors
///
/// Returns an error for a missing dispatch, a duration outside the storage range, or a storage failure.
pub fn record_check(
    tx: &Transaction<'_>,
    check: &NewCheck<'_>,
    now: i64,
) -> Result<(), StoreError> {
    let active: Option<bool> = tx
        .query_row(
            "SELECT status = 'verifying' AND bounce_count = ?2 FROM dispatches WHERE id = ?1",
            (check.dispatch_id, check.round),
            |row| row.get(0),
        )
        .optional()?;
    match active {
        Some(true) => write_check(tx, check, now),
        Some(false) => Ok(()),
        None => Err(super::missing("dispatch", check.dispatch_id)),
    }
}

pub(super) fn write_check(
    tx: &Transaction<'_>,
    check: &NewCheck<'_>,
    now: i64,
) -> Result<(), StoreError> {
    let duration = i64::try_from(check.duration_ms)
        .map_err(|_| invalid("check duration exceeds the storage range"))?;
    let _changed = tx.execute(
        "INSERT INTO dispatch_checks (dispatch_id, round, check_key, ok, warning, exit_code,
                                       duration_ms, output_tail, created_at)
              VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        params![
            check.dispatch_id,
            check.round,
            check.check_key,
            check.ok,
            check.warning,
            check.exit_code,
            duration,
            check.output_tail,
            now
        ],
    )?;
    Ok(())
}

/// Concludes verification atomically with task transitions and mailbox messages.
///
/// # Errors
///
/// Returns an error for a missing dispatch or pending report, or a storage failure.
pub fn conclude_verify(
    tx: &Transaction<'_>,
    id: i64,
    verdict: &Verdict<'_>,
    worker_alive: bool,
    policy: &Policy,
    now: i64,
) -> Result<Conclusion, StoreError> {
    let dispatch = require(tx, id)?;
    if dispatch.status != "verifying" {
        return Ok(Conclusion::Superseded);
    }
    let pending = dispatch
        .pending_report
        .as_ref()
        .ok_or_else(|| invalid(format!("dispatch {id} is missing its verification report")))?;
    match verdict {
        Verdict::Passed => finish_report(tx, &dispatch, pending, None, now),
        Verdict::Failed {
            check_key,
            summary,
            output_tail,
        } => {
            if *check_key == "internal" {
                // An incomplete round counts as one internal failure, even if a check had failed.
                clear_round(tx, dispatch.id, dispatch.bounce_count)?;
            }
            let failure = escalation::Failure {
                key: check_key,
                summary,
                body: &pending.body,
                output: output_tail,
            };
            if dispatch.mode == Mode::Takeover {
                return finish_report(tx, &dispatch, pending, Some(&failure), now);
            }
            finish_failure(tx, &dispatch, &failure, worker_alive, policy, now)
        }
    }
}

fn finish_failure(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    failure: &escalation::Failure<'_>,
    worker_alive: bool,
    policy: &Policy,
    now: i64,
) -> Result<Conclusion, StoreError> {
    ensure_failed_check(tx, dispatch, failure, now)?;
    let can_bounce = worker_alive && dispatch.bounce_count == 0;
    let repeated = !dispatch.promoted && repeated_failure(tx, dispatch, policy)?;
    let task = dispatch_task(tx, dispatch)?;
    if can_bounce && (!repeated || !super::handover::blocking(&task, dispatch)) {
        let note = escalation::bounce(tx, dispatch, failure, now)?;
        let _changed = tx.execute(
            "UPDATE dispatches SET status = 'dispatched', bounce_count = 1, updated_at = ?2,
               pending_report = NULL, verify_started_at = NULL WHERE id = ?1",
            (dispatch.id, now),
        )?;
        return Ok(Conclusion::Bounced { note });
    }
    let repeated = repeated || dispatch.promoted;
    let status = failed_status(tx, dispatch, &task, repeated, "failed")?;
    let reason = if repeated {
        EscalationReason::RepeatedFailure
    } else {
        EscalationReason::FenceViolation
    };
    let escalation =
        escalation::send_with_queue(tx, dispatch, reason, failure, now, Some(queued_checks(tx)?))?;
    let _done = finish(
        tx,
        dispatch,
        &Settlement {
            status,
            outcome: Outcome::Failed,
            failure: Some(failure.body),
            report_sequence: Some(escalation),
        },
        now,
    )?;
    if status == "handover" {
        Ok(Conclusion::Handover { escalation })
    } else {
        Ok(Conclusion::Failed { escalation })
    }
}

fn ensure_failed_check(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    failure: &escalation::Failure<'_>,
    now: i64,
) -> Result<(), StoreError> {
    let recorded: bool = tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM dispatch_checks WHERE dispatch_id = ?1 AND round = ?2 AND ok = 0)",
        (dispatch.id, dispatch.bounce_count), |row| row.get(0),
    )?;
    if !recorded {
        write_check(
            tx,
            &NewCheck {
                dispatch_id: dispatch.id,
                round: dispatch.bounce_count,
                check_key: failure.key,
                ok: false,
                warning: false,
                exit_code: None,
                duration_ms: 0,
                output_tail: failure.output,
            },
            now,
        )?;
    }
    Ok(())
}

fn finish_report(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    pending: &PendingReport,
    failure: Option<&escalation::Failure<'_>>,
    now: i64,
) -> Result<Conclusion, StoreError> {
    let (status, outcome, summary) = match failure {
        None => (
            "completed",
            Outcome::Succeeded,
            "Verification passed".to_owned(),
        ),
        Some(failure) => {
            ensure_failed_check(tx, dispatch, failure, now)?;
            (
                "failed",
                Outcome::Failed,
                format!(
                    "{} ({})\n{}",
                    failure.summary,
                    failure.key,
                    escalation::tail(failure.output)
                ),
            )
        }
    };
    let warnings = warnings(tx, dispatch)?;
    let body = format!("{}\n\n{summary}", pending.body);
    let payload = serde_json::json!({
        "outcome": outcome.as_str(), "details": pending.payload,
        "verification": { "summary": summary, "warnings": warnings },
        "queued_checks": queued_checks(tx)?,
    });
    let report = record_report(tx, dispatch, &pending.subject, &body, &payload, now)?;
    let _done = finish(
        tx,
        dispatch,
        &Settlement {
            status,
            outcome,
            failure: failure.map(|failure| failure.body),
            report_sequence: Some(report),
        },
        now,
    )?;
    Ok(if failure.is_some() {
        Conclusion::TakeoverFailed { report }
    } else {
        Conclusion::Completed { report }
    })
}

fn warnings(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
) -> Result<Vec<serde_json::Value>, StoreError> {
    let mut query = tx.prepare(
        "SELECT check_key, output_tail FROM dispatch_checks
          WHERE dispatch_id = ?1 AND round = ?2 AND warning = 1 ORDER BY id",
    )?;
    crate::orch::collect(&mut query, (dispatch.id, dispatch.bounce_count), |row| {
        let key: String = row.get(0)?;
        let tail: Option<String> = row.get(1)?;
        Ok(
            serde_json::json!({"check_key": key, "output_tail": escalation::tail(tail.as_deref().unwrap_or_default())}),
        )
    })
}
