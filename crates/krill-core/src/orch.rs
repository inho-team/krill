//! Orchestration policy, agent-facing text, and transactional persistence.
//!
//! Use [`Store::write`](crate::store::Store::write) for mutations so lifecycle reads
//! and their writes share a reserved `SQLite` writer. Use [`Store::tx`](crate::store::Store::tx)
//! for read-only operations. Timestamps are Unix milliseconds supplied by the caller.

use krill_protocol::errors;
use rusqlite::{Row, Statement};

use crate::store::StoreError;

pub mod delivery;
pub mod dispatches;
pub mod fence;
pub mod messages;
pub mod preamble;
pub mod runs;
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
