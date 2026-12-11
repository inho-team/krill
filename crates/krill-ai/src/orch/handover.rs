//! Failure history and repeat thresholds for worker retries.

use rusqlite::Transaction;

use super::collect;
use super::dispatches::Dispatch;
use super::tasks::Task;
use krill_core::store::StoreError;

const LINEAGE: &str = "
    WITH RECURSIVE lineage(id) AS (
        SELECT ?1
        UNION
        SELECT d.retry_of FROM dispatches d JOIN lineage ON d.id = lineage.id
         WHERE d.retry_of IS NOT NULL
    ), workers AS (
        SELECT d.* FROM dispatches d JOIN lineage USING (id) WHERE d.mode = 'worker'
    )";

const FAILURE_EVENTS: &str = "
    , failed_rounds AS (
        SELECT c.dispatch_id, c.round, MIN(c.id) AS check_id
          FROM dispatch_checks c JOIN workers w ON w.id = c.dispatch_id
         WHERE c.ok = 0 GROUP BY c.dispatch_id, c.round
    ), events AS (
        SELECT w.id AS dispatch_id, w.attempt, r.round, c.check_key, c.output_tail
          FROM failed_rounds r JOIN dispatch_checks c ON c.id = r.check_id
          JOIN workers w ON w.id = r.dispatch_id
        UNION ALL
        SELECT w.id, w.attempt, 0, CASE
            WHEN w.status = 'stopped' THEN 'stopped'
            WHEN w.terminal_id IS NULL THEN 'start_failed'
            ELSE 'worker_failed' END, NULL
          FROM workers w
         WHERE (w.outcome = 'failed' OR w.status IN ('failed', 'stopped', 'handover', 'circuit_broken'))
           AND NOT EXISTS (SELECT 1 FROM failed_rounds r WHERE r.dispatch_id = w.id)
    )";

/// Counts failures across the retry chain, including one event per failed verification round.
///
/// # Errors
///
/// Returns a database error if the history cannot be read.
pub fn failure_events(tx: &Transaction<'_>, dispatch_id: i64) -> Result<u32, StoreError> {
    Ok(tx.query_row(
        &format!("{LINEAGE}{FAILURE_EVENTS} SELECT COUNT(*) FROM events"),
        [dispatch_id],
        |row| row.get(0),
    )?)
}

/// Returns up to two recent failure keys in most-recent-first order.
///
/// # Errors
///
/// Returns a database error if the history cannot be read.
pub fn last_two_keys(tx: &Transaction<'_>, dispatch_id: i64) -> Result<Vec<String>, StoreError> {
    Ok(last_failures(tx, dispatch_id)?
        .into_iter()
        .map(|event| event.check_key)
        .collect())
}

pub(super) fn failure_count(tx: &Transaction<'_>, dispatch_id: i64) -> Result<u32, StoreError> {
    Ok(tx.query_row(
        &format!(
            "{LINEAGE} SELECT COUNT(*) FROM workers WHERE outcome = 'failed'
                  OR status IN ('failed', 'stopped', 'handover', 'circuit_broken')"
        ),
        [dispatch_id],
        |row| row.get(0),
    )?)
}

pub(super) fn was_promoted(tx: &Transaction<'_>, dispatch_id: i64) -> Result<bool, StoreError> {
    Ok(tx.query_row(
        &format!("{LINEAGE} SELECT EXISTS(SELECT 1 FROM workers WHERE promoted = 1)"),
        [dispatch_id],
        |row| row.get(0),
    )?)
}

#[derive(serde::Serialize)]
pub(super) struct FailureEvent {
    pub(super) dispatch_id: i64,
    pub(super) round: u32,
    pub(super) check_key: String,
    pub(super) body: String,
    pub(super) output_tail: String,
}

pub(super) fn last_failures(
    tx: &Transaction<'_>,
    dispatch_id: i64,
) -> Result<Vec<FailureEvent>, StoreError> {
    let mut query = tx.prepare(&format!(
        "{LINEAGE}{FAILURE_EVENTS}
         SELECT e.dispatch_id, e.round, e.check_key,
                COALESCE((SELECT json_extract(m.payload, '$.report_body') FROM messages m
                           WHERE m.recipient = 'dispatch:' || e.dispatch_id AND m.type = 'note'
                             AND json_extract(m.payload, '$.verify_round') = e.round
                           ORDER BY m.sequence DESC LIMIT 1),
                         w.last_error, ''), COALESCE(e.output_tail, '')
           FROM events e JOIN workers w ON w.id = e.dispatch_id
          ORDER BY e.attempt DESC, e.round DESC LIMIT 2"
    ))?;
    collect(&mut query, [dispatch_id], |row| {
        Ok(FailureEvent {
            dispatch_id: row.get(0)?,
            round: row.get(1)?,
            check_key: row.get(2)?,
            body: row.get(3)?,
            output_tail: row.get(4)?,
        })
    })
}

/// Returns whether the failure threshold or consecutive identical keys call for handover.
pub fn should_handover(events: u32, handover_after: u32, last_keys: &[String]) -> bool {
    events >= handover_after || matches!(last_keys, [latest, previous, ..] if latest == previous)
}

/// Returns whether repeated failures should block ordinary retries for this attempt.
pub fn blocking(task: &Task, dispatch: &Dispatch) -> bool {
    task.fence
        .as_ref()
        .is_some_and(|snapshot| snapshot.fence.is_active())
        || dispatch.slot.is_some()
}
