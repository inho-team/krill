use krill_protocol::layout::{Layout, Space};
use rusqlite::{Connection, Error, OptionalExtension, Row, TransactionBehavior};

use super::{Store, StoreError};

impl Store {
    /// Reads the shared layout or returns an empty revision-zero layout.
    ///
    /// # Errors
    ///
    /// Returns an error if the document cannot be loaded or decoded.
    pub fn layout(&self) -> Result<Layout, StoreError> {
        let row = self
            .connection()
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
            let rev = rev + 1;
            let stored_rev =
                i64::try_from(rev).map_err(|_| Error::IntegralValueOutOfRange(0, i64::MAX))?;
            let doc = serde_json::to_string(spaces)?;
            let _rows = tx.execute(
                "INSERT INTO layout (id, rev, doc) VALUES (1, ?1, ?2)
                 ON CONFLICT (id) DO UPDATE SET rev = excluded.rev, doc = excluded.doc",
                rusqlite::params![stored_rev, doc],
            )?;
            Ok(Ok(Layout {
                rev,
                spaces: spaces.to_vec(),
            }))
        })
    }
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
