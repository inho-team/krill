//! Session database migrations and transaction behavior.
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use krill_core::store::{Store, StoreError};
use rusqlite::Connection;

const ADD_REPO: &str =
    "INSERT INTO repos (path, name, default_branch) VALUES ('/repo', 'repo', 'main')";

#[test]
fn empty_database_creates_schema_and_configures_sqlite() {
    let file = Database::new();
    let mut store = Store::open(&file.path).unwrap();
    store.tx(|tx| {
        let version: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
        let mode: String = tx.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
        let cache: i64 = tx.pragma_query_value(None, "cache_size", |row| row.get(0))?;
        let busy: i64 = tx.pragma_query_value(None, "busy_timeout", |row| row.get(0))?;
        let foreign_keys: i64 = tx.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert_eq!((version, mode.as_str(), cache, busy, foreign_keys), (1, "wal", -2048, 5000, 1));
        let mut query = tx.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")?;
        let names = query.query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        assert_eq!(names, ["dispatches", "messages", "receipts", "repos", "runs", "tasks", "worktrees"]);
        Ok(())
    }).unwrap();
}

#[test]
fn reopening_preserves_schema_version_and_data() {
    let file = Database::new();
    Store::open(&file.path)
        .unwrap()
        .tx(|tx| {
            let _rows = tx.execute(ADD_REPO, [])?;
            Ok(())
        })
        .unwrap();

    let mut reopened = Store::open(&file.path).unwrap();
    reopened
        .tx(|tx| {
            let version: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
            let path: String = tx.query_row("SELECT path FROM repos", [], |row| row.get(0))?;
            assert_eq!((version, path.as_str()), (1, "/repo"));
            Ok(())
        })
        .unwrap();
}

#[test]
fn transaction_rolls_back_when_callback_returns_error() {
    let file = Database::new();
    let mut store = Store::open(&file.path).unwrap();
    let result = store.tx(|tx| {
        let _rows = tx.execute(ADD_REPO, [])?;
        let _duplicate = tx.execute(ADD_REPO, [])?;
        Ok(())
    });
    assert!(result.is_err());
    store
        .tx(|tx| {
            let count: i64 = tx.query_row("SELECT COUNT(*) FROM repos", [], |row| row.get(0))?;
            assert_eq!(count, 0);
            Ok(())
        })
        .unwrap();
}

#[test]
fn newer_schema_is_rejected() {
    let file = Database::new();
    let conn = Connection::open(&file.path).unwrap();
    conn.pragma_update(None, "user_version", 2).unwrap();
    assert!(matches!(
        Store::open(&file.path),
        Err(StoreError::UnsupportedVersion(2))
    ));
}

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Database {
    path: PathBuf,
}

impl Database {
    fn new() -> Self {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("krill-store-{}-{id}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        Self {
            path: dir.join("krill.db"),
        }
    }
}

impl Drop for Database {
    fn drop(&mut self) {
        if let Some(dir) = self.path.parent() {
            drop(fs::remove_dir_all(dir));
        }
    }
}
