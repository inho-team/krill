//! Run creation, coordinator lookup, and protected contract paths.

use std::collections::HashSet;

use krill_protocol::api::TermId;
use rusqlite::{OptionalExtension, Row, Transaction};

use super::{collect, invalid, json, missing};
use krill_core::store::StoreError;

const COLUMNS: &str = "id, coordinator_terminal_id, objective, created_at, contract";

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
    /// Protected path patterns in insertion order.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub contract: Vec<String>,
}

fn read(row: &Row<'_>) -> rusqlite::Result<Run> {
    Ok(Run {
        id: row.get(0)?,
        coordinator_terminal_id: row.get(1)?,
        objective: row.get(2)?,
        created_at: row.get(3)?,
        contract: json(row, 4)?,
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
        &format!(
            "INSERT INTO runs (coordinator_terminal_id, objective, created_at)
             VALUES (?1, ?2, ?3) RETURNING {COLUMNS}"
        ),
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
            &format!(
                "SELECT {COLUMNS} FROM runs
                 WHERE coordinator_terminal_id = ?1 ORDER BY id DESC LIMIT 1"
            ),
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
    let mut query = tx.prepare(&format!("SELECT {COLUMNS} FROM runs ORDER BY id"))?;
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
            &format!("SELECT {COLUMNS} FROM runs WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?)
}

/// Reads a run's protected path patterns in insertion order.
///
/// # Errors
///
/// Returns an error for a missing run or a storage failure.
pub fn contract(tx: &Transaction<'_>, run_id: i64) -> Result<Vec<String>, StoreError> {
    tx.query_row("SELECT contract FROM runs WHERE id = ?1", [run_id], |row| {
        json(row, 0)
    })
    .optional()?
    .ok_or_else(|| missing("run", run_id))
}

/// Updates protected path patterns in insertion order, removing duplicates and deleted patterns.
///
/// # Errors
///
/// Returns an error for a missing run or a storage failure.
pub fn edit_contract(
    tx: &Transaction<'_>,
    run_id: i64,
    add: &[String],
    remove: &[String],
    _now: i64,
) -> Result<Vec<String>, StoreError> {
    let current = contract(tx, run_id)?;
    let mut excluded: HashSet<&str> = remove.iter().map(String::as_str).collect();
    let edited: Vec<_> = current
        .iter()
        .chain(add)
        .filter(|path| excluded.insert(path.as_str()))
        .cloned()
        .collect();
    if edited != current {
        let _changed = tx.execute(
            "UPDATE runs SET contract = ?2 WHERE id = ?1",
            (run_id, serde_json::to_string(&edited)?),
        )?;
    }
    Ok(edited)
}

#[cfg(test)]
mod tests {
    use super::{contract, create, edit_contract, get};
    use crate::orch::tests::TempRepo;

    #[test]
    fn contract_edit_dedupes_and_removes() {
        let repo = TempRepo::new();
        repo.store()
            .write(|tx| {
                let run = create(tx, 1, "", 1)?;
                assert_eq!(contract(tx, run.id)?, Vec::<String>::new());
                let added = edit_contract(
                    tx,
                    run.id,
                    &["schema/**".into(), "src/api.rs".into(), "schema/**".into()],
                    &[],
                    2,
                )?;
                assert_eq!(added, ["schema/**", "src/api.rs"]);
                let edited = edit_contract(
                    tx,
                    run.id,
                    &["src/api.rs".into(), "types/**".into()],
                    &["schema/**".into(), "missing".into()],
                    3,
                )?;
                assert_eq!(edited, ["src/api.rs", "types/**"]);
                assert_eq!(contract(tx, run.id)?, edited);
                assert_eq!(get(tx, run.id)?.unwrap().contract, edited);
                Ok(())
            })
            .unwrap();
    }
}
