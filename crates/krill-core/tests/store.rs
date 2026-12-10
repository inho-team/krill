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
        let mode: String = tx.pragma_query_value(None, "journal_mode", |row| row.get(0))?;
        let cache: i64 = tx.pragma_query_value(None, "cache_size", |row| row.get(0))?;
        let busy: i64 = tx.pragma_query_value(None, "busy_timeout", |row| row.get(0))?;
        let foreign_keys: i64 = tx.pragma_query_value(None, "foreign_keys", |row| row.get(0))?;
        assert_eq!((mode.as_str(), cache, busy, foreign_keys), ("wal", -2048, 5000, 1));
        let mut query = tx.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")?;
        let names = query.query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        assert_eq!(names, [
            "agenda", "agenda_reminders", "bot_memory_proposals", "bot_memory_queue",
            "bot_memory_state", "bot_sessions", "bots", "decision_tasks", "decisions", "devices",
            "dispatch_checks", "dispatches", "inbox",
            "job_runs", "jobs", "kv", "layout", "messages", "pair_offers", "receipts", "repos",
            "runs", "tasks", "ticket_events", "ticket_runs", "ticket_watchers", "tickets",
            "wiki_batches", "wiki_change_sources", "wiki_changes", "wiki_dismissals",
            "wiki_notes", "wiki_raw", "worktrees",
        ]);
        Ok(())
    }).unwrap();
}

#[test]
fn reopening_preserves_schema_version_and_data() {
    let file = Database::new();
    let initial_version: i64 = Store::open(&file.path)
        .unwrap()
        .tx(|tx| {
            let _rows = tx.execute(ADD_REPO, [])?;
            Ok(tx.pragma_query_value(None, "user_version", |row| row.get(0))?)
        })
        .unwrap();

    let mut reopened = Store::open(&file.path).unwrap();
    reopened
        .tx(|tx| {
            let version: i64 = tx.pragma_query_value(None, "user_version", |row| row.get(0))?;
            let path: String = tx.query_row("SELECT path FROM repos", [], |row| row.get(0))?;
            assert_eq!((version, path.as_str()), (initial_version, "/repo"));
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
    drop(Store::open(&file.path).unwrap());
    let conn = Connection::open(&file.path).unwrap();
    let current: i64 = conn
        .pragma_query_value(None, "user_version", |row| row.get(0))
        .unwrap();
    let newer = current + 1;
    conn.pragma_update(None, "user_version", newer).unwrap();
    assert!(matches!(
        Store::open(&file.path),
        Err(StoreError::UnsupportedVersion(version)) if version == newer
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

#[test]
fn receipt_replays_same_result() {
    use krill_core::receipts::{Reservation, complete, payload_hash, reserve};

    let file = Database::new();
    let payload = serde_json::json!({"z": {"b": 2, "a": 1}, "a": [2, 1]});
    let hash = payload_hash("run", &payload);
    let result = serde_json::json!({"id": 42});
    let mut store = Store::open(&file.path).unwrap();
    assert_eq!(
        reserve(&mut store, "cli", "req", &hash).unwrap(),
        Reservation::New
    );
    assert_eq!(
        reserve(&mut store, "cli", "req", &hash).unwrap(),
        Reservation::Pending
    );
    complete(&mut store, "cli", "req", &result).unwrap();
    drop(store);

    let mut store = Store::open(&file.path).unwrap();
    let reordered = serde_json::json!({"a": [2, 1], "z": {"a": 1, "b": 2}});
    let hash = payload_hash("run", &reordered);
    assert_eq!(
        reserve(&mut store, "cli", "req", &hash).unwrap(),
        Reservation::Replay(result)
    );
}

#[test]
fn receipt_conflict_on_different_payload() {
    use krill_core::receipts::{Reservation, payload_hash, reserve};

    let file = Database::new();
    let mut store = Store::open(&file.path).unwrap();
    let first = payload_hash("run", &serde_json::json!({"cmd": ["sh"]}));
    let second = payload_hash("run", &serde_json::json!({"cmd": ["cat"]}));
    assert_eq!(
        reserve(&mut store, "1", "req", &first).unwrap(),
        Reservation::New
    );
    assert_eq!(
        reserve(&mut store, "1", "req", &second).unwrap(),
        Reservation::Conflict
    );
    assert_eq!(
        reserve(&mut store, "2", "req", &second).unwrap(),
        Reservation::New
    );
}

#[test]
fn receipt_peek_does_not_reserve() {
    use krill_core::receipts::{Reservation, complete, payload_hash, peek, reserve};

    let file = Database::new();
    let mut store = Store::open(&file.path).unwrap();
    let first = payload_hash("apply", &serde_json::json!({"id": 1}));
    let second = payload_hash("apply", &serde_json::json!({"id": 2}));
    let peeked = |store: &mut Store, hash| store.tx(|tx| peek(tx, "user", "req", hash)).unwrap();
    assert_eq!(peeked(&mut store, &first), None);
    assert_eq!(peeked(&mut store, &first), None);
    assert_eq!(
        reserve(&mut store, "user", "req", &first).unwrap(),
        Reservation::New
    );
    assert_eq!(peeked(&mut store, &first), Some(Reservation::Pending));
    complete(&mut store, "user", "req", &serde_json::json!(7)).unwrap();
    assert_eq!(
        peeked(&mut store, &first),
        Some(Reservation::Replay(serde_json::json!(7)))
    );
    assert_eq!(peeked(&mut store, &second), Some(Reservation::Conflict));
}

#[path = "store/orchestration.rs"]
mod orchestration;
