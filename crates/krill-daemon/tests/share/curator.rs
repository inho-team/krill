use std::fs;

use krill_ai::bots::{Party, inbox, registry};
use krill_ai::wiki::ledger::{self, BatchStatus, MaterialStatus, NewBatch, NewChange};
use krill_ai::wiki::model::ChangeOp;
use krill_ai::wiki::share::format::EditPatch;
use krill_core::store::Store;
use krill_ide::git::sync::{changed_paths, read_blob};
use krill_protocol::wiki::{WIKI_CURATOR_HANDOVER, WIKI_CURATOR_SHOW, WIKI_CURATOR_TAKEOVER};
use krill_protocol::{errors, sync::FRAME_CONTROL};
use serde_json::{Value, json};

use super::super::Client;
use super::{Fixture, MAIN, git, until, until_exchange};

pub(super) fn secretary(client: &mut Client) {
    let _bot = client.call(
        "bots.bot_create",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "secretary"},
            "name": "secretary", "role": "secretary", "agent": "claude", "env": []
        }),
    );
}

pub(super) fn note(client: &mut Client, body: &str) -> i64 {
    client
        .call(
            "wiki.note",
            json!({
                "key": {"caller": {"terminal": 0}, "request_id": body}, "body": body
            }),
        )
        .get("id")
        .and_then(Value::as_str)
        .unwrap()
        .parse()
        .unwrap()
}

fn store(host: &Fixture) -> Store {
    Store::open(&host.paths.db()).unwrap()
}

fn show(client: &mut Client, host: &Fixture, epoch: u64) {
    let value = client.call(WIKI_CURATOR_SHOW, json!({}));
    assert_eq!(
        value,
        json!({"host_id": host.id(), "host_name": host.name, "epoch": epoch})
    );
}

pub(super) fn handover(client: &mut Client, host: &Fixture, drop_pending: bool) -> Value {
    client.call(
        WIKI_CURATOR_HANDOVER,
        json!({"to": host.id(), "drop_pending": drop_pending}),
    )
}

pub(super) fn owner_ref(host: &Fixture) -> String {
    format!("refs/krill/hosts/{}", host.id())
}

fn pair_with_secretaries() -> (Fixture, Fixture, Client) {
    let (mut a, mut b) = Fixture::pair();
    let address = b.start_listener();
    secretary(&mut b.desktop());
    a.register(&b, vec![address]);
    a.restore_loopback_listener();
    drop(a.start());
    until(|| a.last_sync(&b).is_some());
    let mut owner = a.desktop();
    secretary(&mut owner);
    until(|| a.try_tip(&owner_ref(&b)) == b.try_tip(&owner_ref(&b)));
    (a, b, owner)
}

pub(super) fn start_curate(client: &mut Client) -> i64 {
    let jobs = client.call("bots.job_list", json!({"bot":"secretary"}));
    let id = jobs
        .get("jobs")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .find(|job| job["name"] == "wiki-curate")
        .unwrap()["id"]
        .as_i64()
        .unwrap();
    let result = client.call(
        "bots.job_run",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id":"curate-now"}, "id": id
        }),
    );
    result.get("run_id").and_then(Value::as_i64).unwrap()
}

pub(super) fn curate_outcome(store: &mut Store, run: i64) -> (String, Option<String>) {
    store
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT status, summary FROM job_runs WHERE id = ?1",
                [run],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?)
        })
        .unwrap()
}

fn skipped(host: &Fixture, run: i64, reason: &str) {
    let mut store = store(host);
    until(|| {
        let (status, summary) = curate_outcome(&mut store, run);
        status == "skipped" && summary.as_deref() == Some(reason)
    });
}

#[test]
fn handover_moves_curation_and_old_curator_skips() {
    let (a, b, mut owner) = pair_with_secretaries();
    let mut successor = b.desktop();
    show(&mut owner, &a, 1);
    let id = note(&mut owner, "Retain this note during handover.");
    assert_eq!(handover(&mut owner, &b, false)["epoch"], 2);
    until(|| b.tip(MAIN) == a.tip(MAIN));
    show(&mut successor, &b, 2);
    skipped(&a, start_curate(&mut owner), "not_curator");
    until(|| {
        store(&b)
            .tx(ledger::pending_material)
            .unwrap()
            .notes
            .iter()
            .any(|note| note.origin == Some((a.id(), id)))
    });
    let source = store(&b)
        .tx(ledger::pending_material)
        .unwrap()
        .notes
        .into_iter()
        .find(|note| note.origin == Some((a.id(), id)))
        .unwrap()
        .id;
    let proposed = propose(&mut successor, &b, source).unwrap();
    assert_eq!(
        store(&b).tx(ledger::pending_batch).unwrap(),
        proposed.get("batch").and_then(Value::as_i64)
    );
}

fn pending_batch(owner: &Fixture, client: &mut Client) -> (i64, i64) {
    let _origin = note(client, "Keep this batch source for another review.");
    let mut db = store(owner);
    let id = db
        .tx(ledger::pending_material)
        .unwrap()
        .notes
        .first()
        .unwrap()
        .id;
    let batch = db
        .write(|tx| {
            ledger::create_daily_batch(
                tx,
                &Party::Me,
                &NewBatch {
                    changes: &[NewChange {
                        path: "pages/source.md",
                        op: ChangeOp::Create,
                        base_hash: None,
                        content: Some("+++\ntitle = \"Source\"\n+++\nKeep this note.\n"),
                        reason: "source",
                        notes: &[id],
                        raw: &[],
                    }],
                    dismiss: &[],
                    dismiss_raw: &[],
                },
                jiff::Timestamp::now().as_millisecond(),
                0,
                |_| None,
            )
        })
        .unwrap();
    (batch, id)
}

#[test]
fn handover_refused_with_pending_batch_unless_drop() {
    let (a, b, mut owner) = pair_with_secretaries();
    let (batch, source) = pending_batch(&a, &mut owner);
    let error = owner
        .request(WIKI_CURATOR_HANDOVER, json!({"to": b.id()}))
        .unwrap_err();
    assert_eq!(error.message, errors::WIKI_SHARE_PENDING_BATCH);
    assert_eq!(store(&a).tx(ledger::pending_batch).unwrap(), Some(batch));
    let _changed = handover(&mut owner, &b, true);
    let mut db = store(&a);
    assert_eq!(
        db.tx(|tx| ledger::batch(tx, batch)).unwrap().status,
        BatchStatus::Rejected
    );
    assert_eq!(
        db.tx(|tx| ledger::note_status(tx, source)).unwrap(),
        MaterialStatus::Pending
    );
    assert_eq!(db.tx(ledger::pending_material).unwrap().notes[0].id, source);
    until(|| b.tip(MAIN) == a.tip(MAIN));
    skipped(
        &b,
        start_curate(&mut b.desktop()),
        "batch already proposed today",
    );
}

#[test]
fn inherited_batch_date_blocks_direct_proposal() {
    let (mut a, _) = Fixture::pair();
    let day = jiff::tz::TimeZone::system()
        .to_datetime(jiff::Timestamp::now())
        .date();
    git(
        &a.wiki(),
        &[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "--allow-empty",
            "-m",
            "정리 담당 변경",
            "-m",
            &format!("Krill-Last-Batch: {day}"),
        ],
    );
    drop(a.start());
    let mut client = a.desktop();
    secretary(&mut client);
    let id = note(
        &mut client,
        "A direct proposal must observe the handover date.",
    );
    let error = propose(&mut client, &a, id).unwrap_err();
    assert_eq!(error.message, errors::WIKI_BATCH_PENDING);
    assert!(store(&a).tx(ledger::pending_batch).unwrap().is_none());
}

pub(super) fn bind_secretary(host: &Fixture) {
    store(host)
        .write(|tx| registry::set_home_terminal(tx, "secretary", Some(77)))
        .unwrap();
}

fn propose(
    client: &mut Client,
    host: &Fixture,
    note: i64,
) -> Result<Value, krill_protocol::rpc::RpcError> {
    bind_secretary(host);
    let changes = json!({"changes":[{
        "path":"pages/proposed.md", "op":"create", "content":"Proposal", "reason":"new",
        "notes":[note], "raw":[]
    }]});
    client.request(
        "wiki.propose",
        json!({
            "key":{"caller":{"terminal":77},"request_id":"propose"},"batch":changes.to_string()
        }),
    )
}

#[test]
fn handover_to_host_without_secretary_refused() {
    let (mut a, b) = Fixture::pair();
    drop(a.start());
    let mut owner = a.desktop();
    let error = owner
        .request(WIKI_CURATOR_HANDOVER, json!({"to": b.id()}))
        .unwrap_err();
    assert_eq!(error.message, errors::WIKI_CURATOR_NO_SECRETARY);
    show(&mut owner, &a, 1);
}

#[test]
fn archived_secretary_revokes_handover_eligibility() {
    let (a, b, mut owner) = pair_with_secretaries();
    let before = b.tip(&owner_ref(&b));
    let _bot = b.desktop().call(
        "bots.bot_archive",
        json!({
            "key":{"caller":{"terminal":0},"request_id":"archive-secretary"},"name":"secretary"
        }),
    );
    until(|| {
        b.tip(&owner_ref(&b)) != before && a.try_tip(&owner_ref(&b)) == b.try_tip(&owner_ref(&b))
    });
    let error = owner
        .request(WIKI_CURATOR_HANDOVER, json!({"to":b.id()}))
        .unwrap_err();
    assert_eq!(error.message, errors::WIKI_CURATOR_NO_SECRETARY);
    assert_eq!(a.tip(MAIN), b.tip(MAIN));
}

#[test]
fn handover_names_host_with_outstanding_page_result() {
    let (a, b, mut owner) = pair_with_secretaries();
    let queue = a.wiki().join(".krill/to-host").join(b.id());
    fs::create_dir_all(&queue).unwrap();
    fs::write(queue.join("1.toml"), "batch = 1\nchanges = []\n").unwrap();
    let tip = a.publish("host-approval.md");
    let error = owner
        .request(
            WIKI_CURATOR_HANDOVER,
            json!({"to":b.id(),"drop_pending":true}),
        )
        .unwrap_err();
    assert_eq!(error.message, errors::WIKI_SHARE_PENDING_BATCH);
    assert!(
        error
            .data
            .unwrap()
            .get("detail")
            .and_then(Value::as_str)
            .unwrap()
            .contains(&b.name)
    );
    assert_eq!(a.tip(MAIN), tip);
}

#[test]
fn takeover_refused_while_curator_reachable() {
    let (mut a, mut b) = Fixture::pair();
    let address = a.start_listener();
    b.register(&a, vec![address]);
    drop(b.start());
    let mut candidate = b.desktop();
    until(|| b.last_sync(&a).is_some());
    secretary(&mut candidate);
    let error = candidate
        .request(WIKI_CURATOR_TAKEOVER, json!({"confirm":true}))
        .unwrap_err();
    assert_eq!(error.message, errors::WIKI_CURATOR_REACHABLE);
    show(&mut candidate, &a, 1);
}

fn orphan(host: &Fixture) -> String {
    format!("refs/krill/orphans/{}/1", host.id())
}

fn inbox_count(host: &Fixture, needle: &str) -> usize {
    store(host)
        .tx(|tx| inbox::list(tx, false))
        .unwrap()
        .iter()
        .filter(|item| item.title.contains(needle))
        .count()
}

fn direct_edit(host: &Fixture) -> String {
    fs::write(host.wiki().join("pages/base.md"), "Recovered direct edit\n").unwrap();
    git(&host.wiki(), &["add", "pages/base.md"]);
    git(
        &host.wiki(),
        &[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "-m",
            "직접 편집",
        ],
    );
    host.tip(MAIN)
}

fn reposted_edit(receiver: &Fixture, source: &Fixture) -> Option<EditPatch> {
    let tip = receiver.try_tip(&owner_ref(source))?;
    changed_paths(&receiver.wiki(), None, &tip)
        .unwrap()
        .into_iter()
        .find(|path| {
            path.starts_with(".krill/outbox/edits/")
                && std::path::Path::new(path)
                    .extension()
                    .is_some_and(|extension| extension == "toml")
        })
        .map(|path| {
            let bytes = read_blob(&receiver.wiki(), &tip, &path, 4096)
                .unwrap()
                .unwrap();
            let body = read_blob(
                &receiver.wiki(),
                &tip,
                &path.replace(".toml", ".patch"),
                4096,
            )
            .unwrap()
            .unwrap();
            assert!(
                String::from_utf8(body)
                    .unwrap()
                    .contains("+Recovered direct edit")
            );
            EditPatch::parse(&String::from_utf8(bytes).unwrap()).unwrap()
        })
}

#[test]
fn returning_old_curator_moves_commits_to_orphans_and_reposts_edits() {
    let (mut a, mut b) = Fixture::pair();
    let base = a.tip(MAIN);
    let edit = direct_edit(&a);
    let old_tip = a.publish("unshared-approval.md");
    let address = b.start_listener();
    let mut candidate = b.desktop();
    secretary(&mut candidate);
    let result = candidate.call(WIKI_CURATOR_TAKEOVER, json!({"confirm":true}));
    assert_eq!(result["epoch"], 2);
    a.register(&b, vec![address]);
    drop(a.start());
    until_exchange(|| a.try_tip(&orphan(&a)).as_deref() == Some(old_tip.as_str()));
    until_exchange(|| b.try_tip(&orphan(&a)).as_deref() == Some(old_tip.as_str()));
    until(|| inbox_count(&b, "옛 담당의 공용 변경 2개") == 1);
    until_exchange(|| reposted_edit(&b, &a).is_some());
    let patch = reposted_edit(&b, &a).unwrap();
    assert_eq!(patch.base_commit, base);
    assert_eq!(patch.target_ref, MAIN);
    assert_eq!(patch.paths, ["pages/base.md"]);
    assert_ne!(edit, old_tip);
    show(&mut a.desktop(), &b, 2);
}

#[test]
fn same_epoch_split_kept_in_orphans_with_inbox_notice() {
    let (mut a, mut b) = Fixture::pair();
    let left = a.publish("left.md");
    let right = b.publish("right.md");
    let address = b.start_listener();
    a.register(&b, vec![address]);
    drop(a.start());
    until(|| a.last_sync(&b).is_some());
    assert_eq!(a.tip(MAIN), left);
    assert_eq!(b.tip(MAIN), right);
    assert_eq!(b.tip(&orphan(&b)), left);
    until(|| inbox_count(&b, "정리 담당 이력 분할") == 1);
}

#[test]
fn old_curator_rows_marked_handed_over() {
    let (a, b, mut owner) = pair_with_secretaries();
    let (batch, _) = pending_batch(&a, &mut owner);
    let _changed = handover(&mut owner, &b, true);
    let marked: Option<i64> = store(&a)
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT handed_over_at FROM wiki_batches WHERE id = ?1",
                [batch],
                |row| row.get(0),
            )?)
        })
        .unwrap();
    assert!(marked.is_some());
}

#[test]
fn host_connection_cannot_call_curator_methods() {
    let (mut a, b) = Fixture::pair();
    let address = a.start_listener();
    let head = a.tip(MAIN);
    let mut desktop = a.desktop();
    for (method, params) in [
        (WIKI_CURATOR_SHOW, json!({})),
        (WIKI_CURATOR_HANDOVER, json!({"to":b.id()})),
        (WIKI_CURATOR_TAKEOVER, json!({"confirm":true})),
    ] {
        let mut wire = b.connect_wire(&a, &address);
        wire.send(
            FRAME_CONTROL,
            &serde_json::to_vec(&json!({"id":1,"method":method,"params":params})).unwrap(),
        );
        assert!(matches!(
            wire.receive(),
            krill_protocol::sync::SyncControl::Error { .. }
        ));
    }
    assert_eq!(a.tip(MAIN), head);
    show(&mut desktop, &a, 1);
    let error = desktop
        .request(
            WIKI_CURATOR_HANDOVER,
            json!({"to":b.id(), "caller":{"terminal":9}}),
        )
        .unwrap_err();
    assert_eq!(error.message, errors::WIKI_FORBIDDEN);
}
