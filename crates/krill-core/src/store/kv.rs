//! Small named facts the daemon keeps across restarts, such as one-time steps already done.

use rusqlite::{OptionalExtension, Transaction, params};

use super::StoreError;

/// Returns the value stored under `key`, if any.
///
/// # Errors
///
/// Returns a database error.
pub fn get(tx: &Transaction<'_>, key: &str) -> Result<Option<String>, StoreError> {
    Ok(tx
        .query_row("SELECT value FROM kv WHERE key = ?1", [key], |row| {
            row.get(0)
        })
        .optional()?)
}

/// Stores `value` under `key`, replacing an earlier value.
///
/// # Errors
///
/// Returns a database error.
pub fn set(tx: &Transaction<'_>, key: &str, value: &str) -> Result<(), StoreError> {
    let _rows = tx.execute(
        "INSERT INTO kv (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )?;
    Ok(())
}

/// Removes a value if present.
///
/// # Errors
///
/// Returns a database error.
pub fn remove(tx: &Transaction<'_>, key: &str) -> Result<(), StoreError> {
    let _rows = tx.execute("DELETE FROM kv WHERE key = ?1", [key])?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::*;
    use crate::store::Store;

    struct TempDb(PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    #[test]
    fn set_replaces_and_get_reads() {
        let dir = std::env::temp_dir().join(format!("krill-kv-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let _dir = TempDb(dir.clone());
        let mut store = Store::open(&dir.join("krill.db")).unwrap();
        let read = store
            .write(|tx| {
                let before = get(tx, "a")?;
                set(tx, "a", "1")?;
                set(tx, "a", "2")?;
                Ok((before, get(tx, "a")?))
            })
            .unwrap();
        assert_eq!(read, (None, Some("2".to_owned())));
    }
}
