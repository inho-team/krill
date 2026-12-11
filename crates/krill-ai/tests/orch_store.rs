//! Orchestration tables in the session database.
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use krill_ai::orch::dispatches::{
    Dispatch, Mode, NewDispatch, Outcome, Placement, Policy, WorkerIdentity, WorkerReport,
};
use krill_ai::orch::messages::{Address, Batch, NewMessage, PointerState};
use krill_ai::orch::tasks::{NewTask, Task, TaskStatus};
use krill_ai::orch::{dispatches, messages, runs, tasks};
use krill_core::store::{Store, StoreError};
use krill_protocol::{api::AgentKind, errors};
use rusqlite::Transaction;

static NEXT: AtomicUsize = AtomicUsize::new(0);

/// A session database in its own temporary directory, removed on drop.
struct Database {
    path: PathBuf,
}

impl Database {
    fn new() -> Self {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir =
            std::env::temp_dir().join(format!("krill-orch-store-{}-{id}", std::process::id()));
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

const ALL: Batch<'static> = Batch {
    types: &[],
    limit: 100,
};
const WORKER: WorkerIdentity = WorkerIdentity {
    terminal_id: 12,
    holder_pid: 123,
};

fn task(tx: &Transaction<'_>, run_id: i64, deps: &[i64]) -> Task {
    tasks::create(
        tx,
        &NewTask {
            run_id,
            title: "title",
            spec: "spec",
            deps,
            kind: None,
            fence: None,
        },
        10,
    )
    .unwrap()
}

fn attempt(tx: &Transaction<'_>, task_id: i64, retry_of: Option<i64>) -> Dispatch {
    dispatches::create(
        tx,
        &NewDispatch {
            task_id,
            agent: AgentKind::Claude,
            retry_of,
            keep_open: true,
            spec: "instructions",
            kind: None,
            slot: None,
            slot_index: None,
            promote: false,
            promote_allowed: false,
            mode: Mode::Worker,
        },
        11,
    )
    .unwrap()
}

fn mail(tx: &Transaction<'_>, recipient: Address, kind: &str) -> i64 {
    messages::insert(
        tx,
        &NewMessage {
            sender: Address::Terminal(9),
            recipient,
            run_id: None,
            kind,
            subject: "subject",
            body: "body",
            thread: None,
            payload: None,
            hop: 0,
            wake: true,
        },
        11,
    )
    .unwrap()
}

#[test]
fn runs_find_latest_by_coordinator_and_list() {
    let db = Database::new();
    let mut store = Store::open(&db.path).unwrap();
    store
        .write(|tx| {
            assert!(runs::find_by_coordinator(tx, 3)?.is_none());
            let first = runs::create(tx, 3, "First objective", 11)?;
            let other = runs::create(tx, 5, "Different coordinator", 12)?;
            let latest = runs::create(tx, 3, "Latest objective", 13)?;
            assert_eq!(runs::find_by_coordinator(tx, 3)?.as_ref(), Some(&latest));
            assert_eq!(runs::list(tx)?, [first, other, latest]);
            Ok(())
        })
        .unwrap();
}

#[test]
fn dag_promotes_dependents_on_completion() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let run = runs::create(tx, 1, "", 9)?.id;
            let alpha = task(tx, run, &[]);
            let beta = task(tx, run, &[]);
            let joined = task(tx, run, &[alpha.id, beta.id]);
            let grandchild = task(tx, run, &[joined.id]);
            assert_eq!(joined.status, TaskStatus::Pending);
            let alpha_id = alpha.id;
            let beta_id = beta.id;
            assert_eq!(tasks::list(tx, run, true)?, [alpha, beta]);
            let first = tasks::update(
                tx,
                alpha_id,
                Some(TaskStatus::Completed),
                Some("verified"),
                20,
            )?;
            assert_eq!(first.note.as_deref(), Some("verified"));
            assert_eq!(tasks::list(tx, run, true)?.len(), 1);
            let _second = tasks::update(tx, beta_id, Some(TaskStatus::Completed), None, 21)?;
            let ready = tasks::list(tx, run, true)?;
            assert_eq!(ready.len(), 1);
            assert_eq!(ready.first().unwrap().id, joined.id);
            assert_eq!(ready.first().unwrap().updated_at, 21);
            assert_eq!(tasks::get(tx, grandchild.id)?, Some(grandchild));
            assert_eq!(task(tx, run, &[first.id]).status, TaskStatus::Ready);
            Ok(())
        })
        .unwrap();
}

#[test]
fn failed_task_does_not_promote() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let run = runs::create(tx, 1, "", 9)?.id;
            let prerequisite = task(tx, run, &[]);
            let dependent = task(tx, run, &[prerequisite.id]);
            let _failed = tasks::update(tx, prerequisite.id, Some(TaskStatus::Failed), None, 12)?;
            assert!(tasks::list(tx, run, true)?.is_empty());
            assert_eq!(
                tasks::get(tx, dependent.id)?.unwrap().status,
                TaskStatus::Pending
            );
            assert!(tasks::update(tx, dependent.id, Some(TaskStatus::Ready), None, 13).is_err());
            let other_run = runs::create(tx, 2, "", 13)?.id;
            let foreign = NewTask {
                run_id: other_run,
                title: "",
                spec: "",
                deps: &[prerequisite.id],
                kind: None,
                fence: None,
            };
            assert!(tasks::create(tx, &foreign, 14).is_err());
            Ok(())
        })
        .unwrap();
}

#[test]
fn check_consumes_fifo_batch_once() {
    let db = Database::new();
    let mut store = Store::open(&db.path).unwrap();
    let (first, second, third) = store
        .write(|tx| {
            Ok((
                mail(tx, Address::Terminal(8), "question"),
                mail(tx, Address::Terminal(8), "status"),
                mail(tx, Address::Terminal(8), "question"),
            ))
        })
        .unwrap();
    let filter = Batch {
        types: &["question"],
        limit: 2,
    };
    let peeked = store.tx(|tx| messages::peek(tx, 8, &filter)).unwrap();
    assert!(peeked.iter().all(|message| !message.read));
    assert_eq!(
        peeked.iter().map(|m| m.sequence).collect::<Vec<_>>(),
        [first, third]
    );
    let consumed = store.write(|tx| messages::check(tx, 8, &filter)).unwrap();
    assert_eq!(
        consumed.iter().map(|m| m.sequence).collect::<Vec<_>>(),
        [first, third]
    );
    assert!(consumed.iter().all(|message| message.read));
    let mut reopened = Store::open(&db.path).unwrap();
    reopened
        .write(|tx| {
            assert!(messages::check(tx, 8, &filter)?.is_empty());
            assert_eq!(messages::unread_count(tx, 8)?, 1);
            assert_eq!(
                messages::check(tx, 8, &ALL)?.first().unwrap().sequence,
                second
            );
            assert!(messages::check(tx, 8, &ALL)?.is_empty());
            assert_eq!(
                messages::inbox(tx, 8, first, 1)?.first().unwrap().sequence,
                second
            );
            assert!(messages::inbox(tx, 8, 0, 8)?.iter().all(|m| m.read));
            Ok(())
        })
        .unwrap();
}

#[test]
fn identity_mismatch_rejected() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let run = runs::create(tx, 1, "", 9)?.id;
            let job = task(tx, run, &[]);
            let dispatch = attempt(tx, job.id, None);
            assert!(dispatches::check_identity(&dispatch, WORKER).is_err());
            let _bound =
                dispatches::bind_worker(tx, dispatch.id, WORKER, None, &Placement::default(), 12)?;
            for wrong in [
                WorkerIdentity {
                    terminal_id: 13,
                    ..WORKER
                },
                WorkerIdentity {
                    holder_pid: 124,
                    ..WORKER
                },
            ] {
                let report = WorkerReport {
                    worker: wrong,
                    outcome: Outcome::Succeeded,
                    subject: "done",
                    body: "body",
                    payload: None,
                };
                assert!(matches!(
                    dispatches::settle(tx, dispatch.id, &report, &Policy::default(), 13),
                    Err(StoreError::Orchestration {
                        code: errors::WORKER_IDENTITY_CHANGED,
                        ..
                    })
                ));
            }
            assert_eq!(
                tasks::get(tx, job.id)?.unwrap().status,
                TaskStatus::Dispatched
            );
            assert_eq!(messages::unread_count(tx, 1)?, 0);
            Ok(())
        })
        .unwrap();
}

#[test]
fn worker_report_settles_task_and_inserts_mail_once() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let run = runs::create(tx, 1, "", 9)?.id;
            let job = task(tx, run, &[]);
            let dependent = task(tx, run, &[job.id]);
            let dispatch = attempt(tx, job.id, None);
            let prepared = dispatches::set_preamble(tx, dispatch.id, "worker instructions", 11)?;
            assert_eq!(prepared.preamble, "worker instructions");
            let _bound =
                dispatches::bind_worker(tx, dispatch.id, WORKER, None, &Placement::default(), 12)?;
            let report = WorkerReport {
                worker: WORKER,
                outcome: Outcome::Succeeded,
                subject: "done",
                body: "body",
                payload: None,
            };
            let settled = dispatches::settle(tx, dispatch.id, &report, &Policy::default(), 13)?;
            assert_eq!(
                dispatches::settle(tx, dispatch.id, &report, &Policy::default(), 14)?,
                settled
            );
            let ready = tasks::list(tx, run, true)?;
            assert_eq!(ready.first().unwrap().id, dependent.id);
            assert_eq!(
                tasks::get(tx, job.id)?.unwrap().status,
                TaskStatus::Completed
            );
            let reports = messages::check(tx, 1, &ALL)?;
            assert_eq!(reports.len(), 1);
            assert_eq!(
                Some(reports.first().unwrap().sequence),
                settled.report_sequence
            );
            assert_eq!(reports.first().unwrap().kind, "worker_done");
            Ok(())
        })
        .unwrap();
}

#[test]
fn circuit_breaker_after_three_failures() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let run = runs::create(tx, 1, "", 9)?.id;
            let job = task(tx, run, &[]);
            let dependent = task(tx, run, &[job.id]);
            let first = attempt(tx, job.id, None);
            assert_eq!(first.attempt, 1);
            assert_eq!(
                dispatches::fail_start(tx, first.id, "spawn failed", &Policy::default(), 12)?
                    .status,
                "failed"
            );
            let second = attempt(tx, job.id, Some(first.id));
            assert_eq!(second.attempt, 2);
            let _bound =
                dispatches::bind_worker(tx, second.id, WORKER, None, &Placement::default(), 13)?;
            let report = WorkerReport {
                worker: WORKER,
                outcome: Outcome::Failed,
                subject: "failed",
                body: "unavailable",
                payload: None,
            };
            assert_eq!(
                dispatches::settle(tx, second.id, &report, &Policy::default(), 14)?.status,
                "failed"
            );
            let third = attempt(tx, job.id, Some(second.id));
            assert_eq!(third.attempt, 3);
            assert_eq!(third.retry_of, Some(second.id));
            let broken =
                dispatches::fail_start(tx, third.id, "spawn failed", &Policy::default(), 15)?;
            assert_eq!(broken.status, "circuit_broken");
            let retry = NewDispatch {
                task_id: job.id,
                agent: AgentKind::Claude,
                retry_of: Some(third.id),
                keep_open: false,
                spec: "",
                kind: None,
                slot: None,
                slot_index: None,
                promote: false,
                promote_allowed: false,
                mode: Mode::Worker,
            };
            assert!(dispatches::create(tx, &retry, 16).is_err());
            assert_eq!(tasks::get(tx, job.id)?.unwrap().status, TaskStatus::Failed);
            assert_eq!(
                tasks::get(tx, dependent.id)?.unwrap().status,
                TaskStatus::Pending
            );
            Ok(())
        })
        .unwrap();
}

#[test]
fn address_resolution() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let run = runs::create(tx, 9, "", 9)?.id;
            let job = task(tx, run, &[]);
            let dispatch = attempt(tx, job.id, None);
            assert_eq!(messages::resolve_address(tx, &"term:9".parse()?)?, 9);
            assert_eq!(messages::resolve_address(tx, &Address::Run(run))?, 9);
            assert!(messages::resolve_address(tx, &Address::Dispatch(dispatch.id)).is_err());
            let _bound =
                dispatches::bind_worker(tx, dispatch.id, WORKER, None, &Placement::default(), 12)?;
            let address: Address = format!("dispatch:{}", dispatch.id).parse()?;
            assert_eq!(messages::resolve_address(tx, &address)?, WORKER.terminal_id);
            let sequence = mail(tx, address.clone(), "question");
            let inbox = messages::peek(tx, WORKER.terminal_id, &ALL)?;
            assert_eq!(inbox.first().unwrap().sequence, sequence);
            assert_eq!(inbox.first().unwrap().run_id, Some(run));
            assert_eq!(inbox.first().unwrap().recipient, address.to_string());
            assert!("dispatch:nope".parse::<Address>().is_err());
            Ok(())
        })
        .unwrap();
}

#[test]
fn pointers_cover_only_the_snapshot_and_clear_when_consumed() {
    let db = Database::new();
    Store::open(&db.path)
        .unwrap()
        .write(|tx| {
            let _earlier = mail(tx, Address::Terminal(8), "question");
            let snapshot = messages::pointer_state(tx, 8)?;
            let _later = mail(tx, Address::Terminal(8), "status");
            assert_eq!(
                messages::mark_pointer_delivered(tx, 8, snapshot.through, 12)?,
                1
            );
            assert_eq!(
                messages::mark_pointer_delivered(tx, 8, snapshot.through, 13)?,
                0
            );
            assert!(messages::pointer_state(tx, 8)?.pointer_outstanding);
            let batch = Batch {
                types: &["question"],
                limit: 1,
            };
            assert_eq!(
                messages::check(tx, 8, &batch)?
                    .first()
                    .unwrap()
                    .delivered_at,
                Some(12)
            );
            let PointerState {
                unread,
                pointer_outstanding,
                ..
            } = messages::pointer_state(tx, 8)?;
            assert_eq!(unread, 1);
            assert!(!pointer_outstanding);
            assert_eq!(
                messages::peek(tx, 8, &ALL)?.first().unwrap().delivered_at,
                None
            );
            Ok(())
        })
        .unwrap();
}
