//! Persistent synchronization state for each paired host.

use krill_protocol::sync::RefTip;
use rusqlite::{OptionalExtension, Transaction, params};

use crate::store::{Store, StoreError};

/// The peer's last advertised refs, retry state, and direct curator observation.
#[derive(Debug, Default)]
pub struct PeerSync {
    /// Latest ref tips known to exist on the peer.
    pub tips: Vec<RefTip>,
    /// Most recent completed exchange, in Unix milliseconds.
    pub last_ok_at: Option<i64>,
    /// Most recent attempt, in Unix milliseconds.
    pub last_try_at: Option<i64>,
    /// Next due attempt, in Unix milliseconds.
    pub retry_at: Option<i64>,
    /// Length of the last backoff, in seconds.
    pub backoff_secs: Option<u32>,
    /// First failure in this run of failures, in Unix milliseconds.
    pub unreachable_since: Option<i64>,
    /// Batch advertised by the curator directly, or none.
    pub curator_pending_batch: Option<i64>,
    /// Time of the last direct curator observation, in Unix milliseconds.
    pub curator_seen_at: Option<i64>,
}

impl Store {
    /// Loads the synchronization state, defaulting to an uncontacted peer.
    ///
    /// # Errors
    ///
    /// Returns a store error if the row or its serialized ref list cannot be read.
    pub fn peer_sync(&self, id: &str) -> Result<PeerSync, StoreError> {
        let row = self
            .connection()
            .query_row(
                "SELECT tips, last_ok_at, last_try_at, retry_at, backoff_secs, unreachable_since,
                    curator_pending_batch, curator_seen_at
             FROM host_sync WHERE host_id = ?1",
                [id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        PeerSync {
                            tips: Vec::new(),
                            last_ok_at: row.get(1)?,
                            last_try_at: row.get(2)?,
                            retry_at: row.get(3)?,
                            backoff_secs: row.get(4)?,
                            unreachable_since: row.get(5)?,
                            curator_pending_batch: row.get(6)?,
                            curator_seen_at: row.get(7)?,
                        },
                    ))
                },
            )
            .optional()?;
        let Some((tips, mut state)) = row else {
            return Ok(PeerSync::default());
        };
        state.tips = serde_json::from_str(&tips)?;
        Ok(state)
    }

    /// Saves the full peer state in one write.
    ///
    /// # Errors
    ///
    /// Returns a store error if the peer no longer exists or the row cannot be saved.
    pub fn save_peer_sync(&self, id: &str, state: &PeerSync) -> Result<(), StoreError> {
        let _changed = self.connection().execute(
            "INSERT INTO host_sync (host_id, tips, last_ok_at, last_try_at, retry_at, backoff_secs,
                                    unreachable_since, curator_pending_batch, curator_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
             ON CONFLICT(host_id) DO UPDATE SET tips = excluded.tips, last_ok_at = excluded.last_ok_at,
                 last_try_at = excluded.last_try_at, retry_at = excluded.retry_at,
                 backoff_secs = excluded.backoff_secs, unreachable_since = excluded.unreachable_since,
                 curator_pending_batch = excluded.curator_pending_batch, curator_seen_at = excluded.curator_seen_at",
            params![id, serde_json::to_string(&state.tips)?, state.last_ok_at, state.last_try_at,
                state.retry_at, state.backoff_secs, state.unreachable_since,
                state.curator_pending_batch, state.curator_seen_at],
        )?;
        Ok(())
    }

    /// Claims due retry rows before workers handle them.
    ///
    /// # Errors
    ///
    /// Returns a store error if the rows cannot be read or their deadlines cleared.
    pub fn take_due_sync_retries(&mut self, now: i64) -> Result<Vec<String>, StoreError> {
        self.write(|tx| {
            let mut statement = tx.prepare(
                "SELECT s.host_id FROM host_sync s JOIN hosts h ON h.id = s.host_id
                 WHERE s.retry_at <= ?1 AND h.removed_at IS NULL ORDER BY s.retry_at, s.host_id",
            )?;
            let ids = statement
                .query_map([now], |row| row.get(0))?
                .collect::<Result<Vec<String>, _>>()?;
            let _changed = tx.execute(
                "UPDATE host_sync SET retry_at = NULL WHERE retry_at <= ?1",
                [now],
            )?;
            Ok(ids)
        })
    }
}

/// Reads the earliest retry for an active host.
///
/// # Errors
///
/// Returns a store error if the retry deadline cannot be read.
pub fn next_retry_at(tx: &Transaction<'_>) -> Result<Option<i64>, StoreError> {
    Ok(tx.query_row(
        "SELECT MIN(s.retry_at) FROM host_sync s JOIN hosts h ON h.id = s.host_id
         WHERE h.removed_at IS NULL AND s.retry_at IS NOT NULL",
        [],
        |row| row.get(0),
    )?)
}
