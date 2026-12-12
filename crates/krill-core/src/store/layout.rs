use std::collections::BTreeSet;

use krill_protocol::api::TermId;
use krill_protocol::layout::{LAYOUT_TERMINAL_SET, Layout, MAX_PANES, Space};
use rusqlite::{Connection, Error, OptionalExtension, Row, TransactionBehavior};

use crate::receipts::{self, Reservation};

use super::{Store, StoreError, kv};

const CALLER: &str = "layout-terminal";
const PENDING_CLOSES: &str = "layout-pending-closes";
const MAX_PENDING_CLOSES: usize = 256;

/// Result of attempting a terminal layout write.
pub enum TerminalWrite {
    /// New or replayed layout and the terminal IDs removed by the action.
    Saved {
        /// The latest layout document.
        layout: Layout,
        /// Terminals detached by this action.
        targets: BTreeSet<TermId>,
        /// Whether the action wrote a new revision.
        changed: bool,
    },
    /// The base layout revision has changed.
    Stale(u64),
    /// The operation ID was already used for another action.
    Conflict,
    /// The proposed terminal placement or close is invalid.
    Invalid,
    /// The pending close list is full.
    CloseLimit,
}

impl Store {
    /// Reads the shared layout or returns an empty revision-zero layout.
    ///
    /// # Errors
    ///
    /// Returns an error if the document cannot be loaded or decoded.
    pub fn layout(&self) -> Result<Layout, StoreError> {
        read_layout(self.connection())
    }

    /// Atomically replaces the shared layout or returns the current revision on conflict.
    ///
    /// # Errors
    ///
    /// Returns an error when starting or committing the write or encoding the document fails.
    pub fn set_layout(
        &self,
        expect_rev: u64,
        spaces: &[Space],
    ) -> Result<Result<Layout, u64>, StoreError> {
        self.transaction(TransactionBehavior::Immediate, |tx| {
            let rev = revision(tx)?;
            if rev != expect_rev {
                return Ok(Err(rev));
            }
            Ok(Ok(write_layout(tx, rev, spaces)?))
        })
    }

    /// Writes a layout and records removed terminals in the same transaction.
    ///
    /// Replaying an ID returns the current layout and the original close targets.
    ///
    /// # Errors
    ///
    /// Returns an error when a transaction or serialization fails.
    pub fn set_terminal_layout(
        &mut self,
        expect_rev: u64,
        spaces: &[Space],
        request_id: &str,
        terminal: Option<TermId>,
    ) -> Result<TerminalWrite, StoreError> {
        let hash = receipts::payload_hash(LAYOUT_TERMINAL_SET, &serde_json::json!(terminal));
        self.write(|tx| {
            let current = read_layout(tx)?;
            match receipts::peek(tx, CALLER, request_id, &hash)? {
                Some(Reservation::Replay(targets)) => {
                    return Ok(TerminalWrite::Saved {
                        layout: current,
                        targets: serde_json::from_value(targets)?,
                        changed: false,
                    });
                }
                Some(_) => return Ok(TerminalWrite::Conflict),
                None if current.rev != expect_rev => return Ok(TerminalWrite::Stale(current.rev)),
                None => {}
            }
            let revised = Layout {
                rev: expect_rev,
                spaces: spaces.to_vec(),
            };
            let before = current.terminals();
            let after = revised.terminals();
            let targets: BTreeSet<_> = before.difference(&after).copied().collect();
            let valid = match terminal {
                Some(id) => after.contains(&id) && !before.contains(&id) && targets.is_empty(),
                None => after.is_subset(&before) && targets.len() <= MAX_PANES,
            };
            if !valid {
                return Ok(TerminalWrite::Invalid);
            }
            if !record_closes(tx, &targets)? {
                return Ok(TerminalWrite::CloseLimit);
            }
            let saved = write_layout(tx, expect_rev, spaces)?;
            if receipts::reserve_in(tx, CALLER, request_id, &hash)? != Reservation::New {
                return Err(StoreError::ReceiptNotPending);
            }
            receipts::complete_in(tx, CALLER, request_id, &serde_json::to_value(&targets)?)?;
            Ok(TerminalWrite::Saved {
                layout: saved,
                targets,
                changed: true,
            })
        })
    }

    /// Returns the durable list of closes whose completion is still pending.
    ///
    /// # Errors
    ///
    /// Returns an error when the list cannot be read or decoded.
    pub fn pending_terminal_closes(&mut self) -> Result<BTreeSet<TermId>, StoreError> {
        self.tx(pending_closes)
    }

    /// Removes terminals with confirmed completion from the durable close list.
    ///
    /// # Errors
    ///
    /// Returns an error when the list cannot be read or written.
    pub fn finish_terminal_closes(&mut self, ids: &BTreeSet<TermId>) -> Result<(), StoreError> {
        self.write(|tx| {
            let mut pending = pending_closes(tx)?;
            pending.retain(|id| !ids.contains(id));
            kv::set(tx, PENDING_CLOSES, &serde_json::to_string(&pending)?)
        })
    }
}

fn record_closes(
    tx: &rusqlite::Transaction<'_>,
    targets: &BTreeSet<TermId>,
) -> Result<bool, StoreError> {
    if targets.is_empty() {
        return Ok(true);
    }
    let mut pending = pending_closes(tx)?;
    pending.extend(targets);
    if pending.len() > MAX_PENDING_CLOSES {
        return Ok(false);
    }
    kv::set(tx, PENDING_CLOSES, &serde_json::to_string(&pending)?)?;
    Ok(true)
}

fn pending_closes(tx: &rusqlite::Transaction<'_>) -> Result<BTreeSet<TermId>, StoreError> {
    Ok(kv::get(tx, PENDING_CLOSES)?
        .map(|value| serde_json::from_str(&value))
        .transpose()?
        .unwrap_or_default())
}

fn read_layout(connection: &Connection) -> Result<Layout, StoreError> {
    let row = connection
        .query_row("SELECT rev, doc FROM layout WHERE id = 1", [], |row| {
            Ok((read_revision(row)?, row.get::<_, String>(1)?))
        })
        .optional()?;
    match row {
        Some((rev, doc)) => Ok(Layout {
            rev,
            spaces: serde_json::from_str(&doc)?,
        }),
        None => Ok(Layout::default()),
    }
}

fn write_layout(
    connection: &Connection,
    previous: u64,
    spaces: &[Space],
) -> Result<Layout, StoreError> {
    let rev = previous + 1;
    let stored_rev = i64::try_from(rev).map_err(|_| Error::IntegralValueOutOfRange(0, i64::MAX))?;
    let doc = serde_json::to_string(spaces)?;
    let _rows = connection.execute(
        "INSERT INTO layout (id, rev, doc) VALUES (1, ?1, ?2)
         ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, doc = excluded.doc",
        rusqlite::params![stored_rev, doc],
    )?;
    Ok(Layout {
        rev,
        spaces: spaces.to_vec(),
    })
}

fn revision(connection: &Connection) -> Result<u64, StoreError> {
    Ok(connection
        .query_row("SELECT rev FROM layout WHERE id = 1", [], read_revision)
        .optional()?
        .unwrap_or_default())
}

fn read_revision(row: &Row<'_>) -> rusqlite::Result<u64> {
    let rev = row.get::<_, i64>(0)?;
    u64::try_from(rev).map_err(|_| Error::IntegralValueOutOfRange(0, rev))
}
