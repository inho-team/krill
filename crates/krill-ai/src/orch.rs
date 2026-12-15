//! Orchestration policy, agent-facing text, and transactional persistence.
//!
//! Use [`Store::write`](krill_core::store::Store::write) for mutations so lifecycle reads
//! and their writes share a reserved `SQLite` writer. Use [`Store::tx`](krill_core::store::Store::tx)
//! for read-only operations. Timestamps are Unix milliseconds supplied by the caller.

use krill_protocol::errors;
use rusqlite::{Row, Statement};

use krill_core::store::StoreError;

pub mod decisions;
pub mod delivery;
pub mod dispatches;
mod escalation;
pub mod fence;
pub mod handover;
pub mod messages;
pub mod preamble;
pub mod repo_rules;
pub mod runs;
pub mod settings;
pub mod tasks;

fn invalid(message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code: errors::INVALID_PARAMS,
        message: message.into(),
    }
}

fn missing(entity: &str, id: i64) -> StoreError {
    StoreError::Orchestration {
        code: errors::NOT_FOUND,
        message: format!("{entity} {id} was not found"),
    }
}

fn collect<T>(
    query: &mut Statement<'_>,
    params: impl rusqlite::Params,
    read: impl FnMut(&Row<'_>) -> rusqlite::Result<T>,
) -> Result<Vec<T>, StoreError> {
    Ok(query
        .query_map(params, read)?
        .collect::<rusqlite::Result<Vec<_>>>()?)
}

fn json<T: serde::de::DeserializeOwned>(row: &Row<'_>, column: usize) -> rusqlite::Result<T> {
    serde_json::from_str(row.get_ref(column)?.as_str()?).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(
            column,
            rusqlite::types::Type::Text,
            Box::new(error),
        )
    })
}

fn optional_json<T: serde::de::DeserializeOwned>(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<T>> {
    if row.get_ref(column)?.data_type() == rusqlite::types::Type::Null {
        Ok(None)
    } else {
        json(row, column).map(Some)
    }
}

fn task_kind(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<krill_protocol::orch::TaskKind>> {
    row.get_ref(column)?
        .as_str_or_null()
        .map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                column,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?
        .map(str::parse)
        .transpose()
        .map_err(|()| {
            rusqlite::Error::InvalidColumnType(column, "kind".into(), rusqlite::types::Type::Text)
        })
}

/// Reads a nullable completion evidence column shared by tasks and tickets.
pub(crate) fn evidence(
    row: &Row<'_>,
    column: usize,
) -> rusqlite::Result<Option<krill_protocol::evidence::Evidence>> {
    row.get_ref(column)?
        .as_str_or_null()
        .map_err(|error| {
            rusqlite::Error::FromSqlConversionFailure(
                column,
                rusqlite::types::Type::Text,
                Box::new(error),
            )
        })?
        .map(str::parse)
        .transpose()
        .map_err(|()| {
            rusqlite::Error::InvalidColumnType(
                column,
                "evidence".into(),
                rusqlite::types::Type::Text,
            )
        })
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use krill_core::store::Store;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    pub(super) struct TempRepo(pub(super) PathBuf);

    impl TempRepo {
        pub(super) fn new() -> Self {
            let dir = std::env::temp_dir().join(format!(
                "krill-orch-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        pub(super) fn store(&self) -> Store {
            Store::open(&self.0.join("session.db")).unwrap()
        }
    }

    impl Drop for TempRepo {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }
}
