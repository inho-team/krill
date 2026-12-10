//! Durable reservations and replayable results for mutating requests.

use rusqlite::{OptionalExtension, Transaction, params};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::store::{Store, StoreError};

/// SHA-256 digest of the operation name and canonical JSON payload.
pub type PayloadHash = [u8; 32];

/// The outcome of reserving a request identifier.
#[derive(Debug, PartialEq)]
pub enum Reservation {
    /// The caller owns a new durable reservation and may perform the operation.
    New,
    /// An existing completed receipt had the same payload.
    Replay(Value),
    /// The request is reserved and no result was committed.
    Pending,
    /// The request identifier was reused with a different payload or operation.
    Conflict,
}

#[derive(Deserialize)]
struct Completed {
    result: Value,
}

/// Hashes an operation name and JSON with recursively sorted object keys.
#[must_use]
pub fn payload_hash(operation: &str, payload: &Value) -> PayloadHash {
    let mut payload = payload.clone();
    payload.sort_all_objects();
    let canonical = Value::Array(vec![Value::String(operation.into()), payload]);
    Sha256::digest(canonical.to_string().as_bytes()).into()
}

/// Atomically reserves a request or returns the matching prior receipt.
///
/// # Errors
///
/// Returns an error if the reservation or stored result cannot be accessed.
pub fn reserve(
    store: &mut Store,
    caller: &str,
    request_id: &str,
    hash: &PayloadHash,
) -> Result<Reservation, StoreError> {
    store.tx(|tx| reserve_in(tx, caller, request_id, hash))
}

/// Reserves a request within an existing transaction.
///
/// # Errors
///
/// Returns an error if the receipt cannot be accessed.
pub fn reserve_in(
    tx: &Transaction<'_>,
    caller: &str,
    request_id: &str,
    hash: &PayloadHash,
) -> Result<Reservation, StoreError> {
    let inserted = tx.execute(
        "INSERT INTO receipts (caller, request_id, payload_hash, result)
             VALUES (?1, ?2, ?3, 'null') ON CONFLICT(caller, request_id) DO NOTHING",
        params![caller, request_id, hash.as_slice()],
    )?;
    if inserted != 0 {
        return Ok(Reservation::New);
    }
    let (prior, result): (Vec<u8>, String) = tx.query_row(
        "SELECT payload_hash, result FROM receipts WHERE caller = ?1 AND request_id = ?2",
        params![caller, request_id],
        |row| Ok((row.get(0)?, row.get(1)?)),
    )?;
    if prior != hash.as_slice() {
        return Ok(Reservation::Conflict);
    }
    let completed: Option<Completed> = serde_json::from_str(&result)?;
    Ok(completed.map_or(Reservation::Pending, |entry| {
        Reservation::Replay(entry.result)
    }))
}

/// Commits a result for an existing pending reservation.
///
/// # Errors
///
/// Returns an error if the matching reservation is not pending or the result cannot be saved.
pub fn complete(
    store: &mut Store,
    caller: &str,
    request_id: &str,
    result: &Value,
) -> Result<(), StoreError> {
    store.tx(|tx| complete_in(tx, caller, request_id, result))
}

/// Saves a result within the mutation's transaction.
///
/// # Errors
///
/// Returns an error if there is no pending receipt or the write fails.
pub fn complete_in(
    tx: &Transaction<'_>,
    caller: &str,
    request_id: &str,
    result: &Value,
) -> Result<(), StoreError> {
    let updated = tx.execute(
        "UPDATE receipts SET result = ?3 WHERE caller = ?1 AND request_id = ?2 AND result = 'null'",
        params![caller, request_id, json!({ "result": result }).to_string()],
    )?;
    if updated != 1 {
        return Err(StoreError::ReceiptNotPending);
    }
    Ok(())
}

/// Looks up a receipt without reserving a key.
///
/// # Errors
///
/// Returns a database or stored-result decoding error.
pub fn lookup(
    tx: &Transaction<'_>,
    caller: &str,
    request_id: &str,
) -> Result<Option<Reservation>, StoreError> {
    let result: Option<String> = tx
        .query_row(
            "SELECT result FROM receipts WHERE caller = ?1 AND request_id = ?2",
            (caller, request_id),
            |row| row.get(0),
        )
        .optional()?;
    result
        .map(|stored| {
            let completed: Option<Completed> = serde_json::from_str(&stored)?;
            Ok(completed.map_or(Reservation::Pending, |entry| {
                Reservation::Replay(entry.result)
            }))
        })
        .transpose()
}

/// Classifies an existing receipt for `hash` without reserving the key.
///
/// Returns `None` when the key is unused, [`Reservation::Conflict`] when it was used with
/// another payload, and otherwise [`Reservation::Pending`] or [`Reservation::Replay`].
///
/// # Errors
///
/// Returns a database or stored-result decoding error.
pub fn peek(
    tx: &Transaction<'_>,
    caller: &str,
    request_id: &str,
    hash: &PayloadHash,
) -> Result<Option<Reservation>, StoreError> {
    let prior: Option<Vec<u8>> = tx
        .query_row(
            "SELECT payload_hash FROM receipts WHERE caller = ?1 AND request_id = ?2",
            (caller, request_id),
            |row| row.get(0),
        )
        .optional()?;
    match prior {
        None => Ok(None),
        Some(prior) if prior != hash.as_slice() => Ok(Some(Reservation::Conflict)),
        Some(_) => lookup(tx, caller, request_id),
    }
}
