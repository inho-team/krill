//! Run creation and coordinator lookup.

use krill_protocol::api::TermId;
use rusqlite::{OptionalExtension, Row, Transaction};

use super::{collect, invalid};
use crate::store::StoreError;

/// A run owned by a coordinator terminal.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Run {
    /// Database identifier.
    pub id: i64,
    /// Terminal that owns the run.
    pub coordinator_terminal_id: TermId,
    /// The run objective.
    pub objective: String,
    /// Creation timestamp.
    pub created_at: i64,
}

fn read(row: &Row<'_>) -> rusqlite::Result<Run> {
    Ok(Run {
        id: row.get(0)?,
        coordinator_terminal_id: row.get(1)?,
        objective: row.get(2)?,
        created_at: row.get(3)?,
    })
}

/// Creates a run for a coordinator terminal.
///
/// # Errors
///
/// Returns an error for a zero terminal identifier or a database failure.
pub fn create(
    tx: &Transaction<'_>,
    coordinator: TermId,
    objective: &str,
    now: i64,
) -> Result<Run, StoreError> {
    if coordinator == 0 {
        return Err(invalid("coordinator terminal must be positive"));
    }
    Ok(tx.query_row(
        "INSERT INTO runs (coordinator_terminal_id, objective, created_at)
         VALUES (?1, ?2, ?3) RETURNING id, coordinator_terminal_id, objective, created_at",
        (coordinator, objective, now),
        read,
    )?)
}

/// Returns the most recently created run for the terminal, if any.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn find_by_coordinator(
    tx: &Transaction<'_>,
    coordinator: TermId,
) -> Result<Option<Run>, StoreError> {
    Ok(tx
        .query_row(
            "SELECT id, coordinator_terminal_id, objective, created_at FROM runs
         WHERE coordinator_terminal_id = ?1 ORDER BY id DESC LIMIT 1",
            [coordinator],
            read,
        )
        .optional()?)
}

/// Lists runs in creation order.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn list(tx: &Transaction<'_>) -> Result<Vec<Run>, StoreError> {
    let mut query = tx.prepare(
        "SELECT id, coordinator_terminal_id, objective, created_at FROM runs ORDER BY id",
    )?;
    collect(&mut query, [], read)
}

/// Reads a run by its identifier.
///
/// # Errors
///
/// Returns a database error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<Run>, StoreError> {
    Ok(tx
        .query_row(
            "SELECT id, coordinator_terminal_id, objective, created_at FROM runs WHERE id = ?1",
            [id],
            read,
        )
        .optional()?)
}
