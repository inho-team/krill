//! Shared wiki acceptance over loopback with separate homes, repositories, and identities.

use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};

use krill_ai::bots::registry;
use krill_ai::wiki::ledger::{self, BatchStatus, MaterialStatus};
use krill_core::store::Store;
use krill_ide::git::sync::read_blob;
use krill_protocol::api;
#[cfg(any(target_os = "macos", target_os = "linux"))]
use krill_protocol::api::{DaemonMemoryResult, MemSample};
use serde_json::{Value, json};

use super::curator::{
    bind_secretary, curate_outcome, handover, note, owner_ref, secretary, start_curate,
};
use super::replica_edits::{conflict_item, start_replica};
use super::{Client, Fixture, MAIN, git, until_for};

// Allow a full two-minute exchange plus the receiving daemon's publication.
const EXCHANGE: Duration = Duration::from_secs(150);
const RPC_TIMEOUT: Duration = Duration::from_mins(3);
const MEMORY_FILE: &str = "bots/helper/MEMORY.md";
const CURATE_FILE: &str = "bots/secretary/wiki-curate.md";

fn start(host: &mut Fixture) -> String {
    // Exercise preparation and proposal without running an external agent.
    let mut client = host.start_configured(RPC_TIMEOUT, |command| {
        let _launcher = command.env("KRILL_TEST_LAUNCHER", "/usr/bin/false");
    });
    host.persist_listener(&mut client)
}

fn desktop(host: &Fixture) -> Client {
    // A join runs a full two-minute sync and then updates both repositories.
    host.desktop_with_timeout(RPC_TIMEOUT)
}

fn pair_hosts(a: &Fixture, b: &Fixture) {
    let mut owner = desktop(a);
    let mut member = desktop(b);
    let [a_address, b_address] = [&mut owner, &mut member].map(|client| {
        let status = client.call(api::REMOTE_STATUS, json!({}));
        let address: std::net::SocketAddr = status
            .get("listen")
            .and_then(Value::as_str)
            .unwrap()
            .parse()
            .unwrap();
        assert_eq!(address.ip(), std::net::Ipv4Addr::LOCALHOST);
        address
    });
    assert_ne!(a_address, b_address);
    let offer = owner.call("hosts.offer", json!({}));
    let paired = member.call("hosts.join", json!({"uri": offer.get("uri").unwrap()}));
    assert_eq!(paired.pointer("/host/id"), Some(&json!(a.id())));
}

fn enable_sharing(a: &Fixture, b: &Fixture) -> Value {
    let mut owner = desktop(a);
    let mut member = desktop(b);
    let initial = owner.call("wiki.share_init", json!({}));
    assert_eq!(initial.pointer("/status/enabled"), Some(&json!(true)));
    let result = member.call("wiki.share_join", json!({}));
    assert_eq!(result.pointer("/status/curator_id"), Some(&json!(a.id())));
    wait_for_shared_refs(a, b);
    result
}

fn wait_for_shared_refs(a: &Fixture, b: &Fixture) {
    wait_for("main and both host refs to converge", || {
        a.last_sync(b).is_some()
            && b.last_sync(a).is_some()
            && a.tip(MAIN) == b.tip(MAIN)
            && [owner_ref(a), owner_ref(b)].iter().all(|reference| {
                a.try_tip(reference)
                    .is_some_and(|tip| b.try_tip(reference) == Some(tip))
            })
    });
}

fn paired_replicas() -> (Fixture, Fixture) {
    let (a, b, b_address) = member_dials_curator();
    a.register(&b, vec![b_address]);
    (a, b)
}

fn member_dials_curator() -> (Fixture, Fixture, String) {
    let (mut a, mut b) = Fixture::pair();
    // The transport fixture starts with just one page; curation reads a committed index.
    fs::write(a.wiki().join("index.md"), "# Wiki index\n").unwrap();
    let _committed = a.publish("base.md");
    a.restore_loopback_listener();
    let a_address = start(&mut a);
    b.register(&a, vec![a_address]);
    b.restore_loopback_listener();
    let b_address = start(&mut b);
    // Begin with one dialer so the first exchange does not race a second startup dial.
    wait_for_shared_refs(&a, &b);
    (a, b, b_address)
}

fn listening_pair() -> (Fixture, Fixture) {
    let a = Fixture::new("alpha");
    let b = Fixture::new("bravo");
    a.restore_loopback_listener();
    b.restore_loopback_listener();
    (a, b)
}

#[test]
fn approved_common_page_reaches_second_daemon_without_app() {
    let (mut a, mut b) = listening_pair();
    let _a_address = start(&mut a);
    let _b_address = start(&mut b);
    pair_hosts(&a, &b);
    let _joined = enable_sharing(&a, &b);
    let mut owner = desktop(&a);
    secretary(&mut owner);
    let path = "pages/approved-common.md";
    let body = page("Approved common page");
    let batch = propose(&a, &mut owner, &[new_page(path, &body, &[])]);
    let previous = b.tip(MAIN);
    approve(&mut owner, batch);
    drop(owner);

    let approved = a.tip(MAIN);
    assert_ne!(approved, previous);
    wait_for("the approved common page to appear in the replica", || {
        b.tip(MAIN) == approved && file_is(&b.wiki(), path, &body)
    });
    assert_eq!(blob(&b, &approved, path).as_deref(), Some(body.as_str()));
}

#[test]
fn online_and_offline_notes_feed_one_approved_curation() {
    // Keep one dialer through the restart to exercise the member's scheduled retry.
    let (mut a, b, member_address) = member_dials_curator();
    secretary(&mut desktop(&a));
    let mut member = desktop(&b);
    let texts = [
        "Online build note",
        "First offline build note",
        "Second offline build note",
    ];
    let before_online = [a.last_sync(&b).unwrap(), b.last_sync(&a).unwrap()];
    let online = note(&mut member, texts[0]);
    let _imported = imported_notes(&a, &b, &[online]);
    wait_for(
        "the online exchange to record success on both hosts",
        || {
            a.last_sync(&b).is_some_and(|at| at > before_online[0])
                && b.last_sync(&a).is_some_and(|at| at > before_online[1])
        },
    );
    a.stop();
    let first = note(&mut member, texts[1]);
    let second = note(&mut member, texts[2]);
    assert!(b.has_blob(
        &owner_ref(&b),
        &format!(".krill/outbox/notes/{second}.toml")
    ));
    wait_for(
        "the member to schedule a retry while the curator is stopped",
        || b.retry(&a).is_some(),
    );
    let _a_address = start(&mut a);
    let ids = imported_notes(&a, &b, &[online, first, second]);

    a.register(&b, vec![member_address]);
    let mut owner = desktop(&a);
    assert_curation_material(&a, &mut owner, &ids, &texts);
    let path = "pages/build-notes.md";
    let body = format!("{}{}\n", page("Build notes"), texts.join("\n"));
    let batch = propose(&a, &mut owner, &[new_page(path, &body, &ids)]);
    approve(&mut owner, batch);
    assert_used(&a, &ids);
    wait_for(
        "the single approved curation and resolved outbox to replicate",
        || {
            file_is(&b.wiki(), path, &body)
                && [online, first, second].iter().all(|id| {
                    !b.has_blob(&owner_ref(&b), &format!(".krill/outbox/notes/{id}.toml"))
                })
        },
    );
}

#[test]
fn approved_host_page_is_committed_by_owner_and_mirrored() {
    let (a, b) = paired_replicas();
    let mut owner = desktop(&a);
    secretary(&mut owner);
    let source = note(&mut desktop(&b), "Describe the replica workflow");
    let ids = imported_notes(&a, &b, &[source]);
    let path = format!("hosts/{}/pages/replica-workflow.md", b.name);
    let body = page("Replica workflow");
    let reference = owner_ref(&b);
    let before = b.tip(&reference);
    let batch = propose(&a, &mut owner, &[new_page(&path, &body, &ids)]);
    approve(&mut owner, batch);

    wait_for(
        "the host page and application result to return to the curator",
        || {
            file_is(&a.root, &path, &body)
                && file_is(&b.root, &path, &body)
                && a.try_tip(&reference) == b.try_tip(&reference)
        },
    );
    let applied = b.tip(&reference);
    assert_ne!(applied, before);
    git(
        &b.wiki(),
        &["merge-base", "--is-ancestor", &before, &applied],
    );
    assert_eq!(
        blob(&a, &applied, "pages/replica-workflow.md").as_deref(),
        Some(body.as_str())
    );
    assert!(!a.wiki().join("pages/replica-workflow.md").exists());
    wait_for("the curator to settle the host-page source", || {
        notes_used(&a, &ids)
    });
}

#[test]
fn bot_memory_log_replicates_but_foreign_bot_cannot_write_it() {
    let (a, b) = paired_replicas();
    let mut owner = desktop(&a);
    let mut member = desktop(&b);
    create_helper(&mut member);
    secretary(&mut owner);
    bind_secretary(&a);
    store(&b)
        .write(|tx| registry::set_home_terminal(tx, "helper", Some(78)))
        .unwrap();
    let result = member.call(
        "bots.memory_log",
        json!({
            "key": key(78, "legitimate-log"), "text": "Completed the replica acceptance check."
        }),
    );
    let memory = fs::read_to_string(b.root.join(MEMORY_FILE)).unwrap();
    assert!(memory.lines().any(|line| result["line"] == line));
    let copy = format!("hosts/{}/{MEMORY_FILE}", b.name);
    wait_for("the member's memory log to mirror to the curator", || {
        file_is(&a.root, &copy, &memory) && a.try_tip(&owner_ref(&b)) == b.try_tip(&owner_ref(&b))
    });

    let peer_tip = a.tip(&owner_ref(&b));
    let error = owner
        .request(
            "bots.memory_log",
            json!({
                "key": key(77, "foreign-log"), "bot": "helper", "text": "Foreign write"
            }),
        )
        .unwrap_err();
    assert_eq!(error.message, "bot_memory_forbidden");
    assert_eq!(a.tip(&owner_ref(&b)), peer_tip);
    assert_eq!(b.tip(&owner_ref(&b)), peer_tip);
    assert!(file_is(&a.root, &copy, &memory));
    assert!(file_is(&b.root, MEMORY_FILE, &memory));
}

#[test]
fn replica_edits_merge_or_raise_conflict_without_losing_local_text() {
    let (mut a, mut b) = Fixture::pair();
    let clean = "pages/clean.md";
    let overlap = "pages/base.md";
    let _seed = a.publish("clean.md");
    git(&b.wiki(), &["fetch", a.wiki().to_str().unwrap(), MAIN]);
    git(&b.wiki(), &["reset", "--hard", "FETCH_HEAD"]);
    fs::write(a.wiki().join(overlap), "Curator version\n").unwrap();
    let _diverged = a.publish("independent.md");
    fs::write(b.wiki().join(clean), "Replica update\n").unwrap();
    fs::write(b.wiki().join(overlap), "Keep my replica draft\n").unwrap();
    a.process_timeout = RPC_TIMEOUT;
    b.process_timeout = RPC_TIMEOUT;
    start_replica(&mut a, &mut b);

    wait_for(
        "the independent edit to land on both hosts without approval",
        || {
            file_is(&a.wiki(), clean, "Replica update\n")
                && file_is(&b.wiki(), clean, "Replica update\n")
                && a.tip(MAIN) == b.tip(MAIN)
        },
    );
    let item = conflict_item(&mut desktop(&a));
    let details = item["body"].as_str().unwrap();
    assert!(details.contains("Curator version") && details.contains("Keep my replica draft"));
    assert_eq!(
        blob(&b, MAIN, overlap).as_deref(),
        Some("Curator version\n")
    );
    assert!(file_is(&b.wiki(), overlap, "Keep my replica draft\n"));
    assert!(file_is(&a.wiki(), overlap, "Curator version\n"));
}

#[test]
fn joining_two_existing_wikis_preserves_data_and_groups_conflicts() {
    let (mut a, mut b) = listening_pair();
    let _a_address = start(&mut a);
    let _b_address = start(&mut b);
    let owner = seed_migration(&a, "owner");
    let member = seed_migration(&b, "member");

    pair_hosts(&a, &b);
    let joined = enable_sharing(&a, &b);
    assert_eq!(joined["plan"]["add"], json!(["pages/member.md"]));
    assert_eq!(
        joined["plan"]["merge"],
        json!(["pages/conflict.md", "pages/second.md"])
    );
    for (origin, label, seed) in [(&a, "owner", &owner), (&b, "member", &member)] {
        assert_migrated(&a, origin, label, seed);
        assert_migrated(&b, origin, label, seed);
    }
    let _imported = imported_notes(&a, &b, &[member.note]);
    assert_migration_review(&a);
}

#[test]
fn handover_moves_curation_and_retains_notes_from_both_hosts() {
    let (a, b) = paired_replicas();
    let mut owner = desktop(&a);
    let mut member = desktop(&b);
    secretary(&mut owner);
    secretary(&mut member);
    let reference = owner_ref(&b);
    wait_for("the successor's secretary marker to arrive", || {
        a.has_blob(&reference, ".krill/secretary")
    });
    let from_a = "Keep the old curator's note";
    let from_b = "Keep the new curator's note";
    let a_id = note(&mut owner, from_a);
    let b_id = note(&mut member, from_b);
    let old_main = a.tip(MAIN);
    let saved_notes = [(&a, a_id, from_a), (&b, b_id, from_b)].map(|(host, id, text)| {
        let reference = owner_ref(host);
        let commit = host.tip(&reference);
        (
            reference,
            commit,
            format!(".krill/outbox/notes/{id}.toml"),
            text,
        )
    });
    assert_eq!(handover(&mut owner, &b, false)["epoch"], 2);
    wait_for("the successor to receive the new epoch", || {
        a.tip(MAIN) == b.tip(MAIN)
    });
    assert_eq!(
        member.call("wiki.curator_show", json!({}))["host_id"],
        b.id()
    );
    let run = start_curate(&mut owner);
    let mut old_db = store(&a);
    wait_for("the old curator to skip its curation job", || {
        let (status, summary) = curate_outcome(&mut old_db, run);
        if status == "running" {
            return false;
        }
        assert_eq!(
            (status.as_str(), summary.as_deref()),
            ("skipped", Some("not_curator")),
        );
        true
    });
    let a_ids = imported_notes(&b, &a, &[a_id]);
    let b_ids = imported_notes(&b, &b, &[b_id]);
    let ids = [a_ids[0], b_ids[0]];
    assert_curation_material(&b, &mut member, &ids, &[from_a, from_b]);
    let body = page("The new curator's work");
    let batch = propose(
        &b,
        &mut member,
        &[new_page("pages/new-curator.md", &body, &ids)],
    );
    approve(&mut member, batch);
    assert_used(&b, &ids);
    wait_for("the new curator's approval to replicate", || {
        a.tip(MAIN) == b.tip(MAIN) && file_is(&a.wiki(), "pages/new-curator.md", &body)
    });
    git(&b.wiki(), &["merge-base", "--is-ancestor", &old_main, MAIN]);
    for (reference, commit, path, text) in saved_notes {
        git(
            &b.wiki(),
            &["merge-base", "--is-ancestor", &commit, &reference],
        );
        assert!(blob(&b, &commit, &path).unwrap().contains(text));
    }
}

fn wait_for(description: &str, mut ready: impl FnMut() -> bool) {
    // Include the particular exchange or side effect when this shared deadline expires.
    let deadline = Instant::now() + EXCHANGE;
    until_for(EXCHANGE, || {
        let ready = ready();
        assert!(
            ready || Instant::now() < deadline,
            "timed out waiting for {description}"
        );
        ready
    });
}

fn key(terminal: u32, request: &str) -> Value {
    json!({"caller": {"terminal": terminal}, "request_id": request})
}

fn create_helper(client: &mut Client) {
    let _created = client.call("bots.bot_create", json!({
        "key": key(0, "create-helper"), "name": "helper", "role": "member", "agent": "claude", "env": []
    }));
}

fn page(title: &str) -> String {
    format!("+++\ntitle = \"{title}\"\n+++\n{title}\n")
}

fn new_page(path: &str, body: &str, notes: &[i64]) -> Value {
    json!({"path": path, "op": "create", "content": body, "reason": "Consolidate notes", "notes": notes})
}

fn propose(host: &Fixture, client: &mut Client, changes: &[Value]) -> i64 {
    bind_secretary(host);
    client
        .call(
            "wiki.propose",
            json!({
                "key": key(77, "propose"), "batch": json!({"changes": changes}).to_string()
            }),
        )
        .get("batch")
        .and_then(Value::as_i64)
        .unwrap()
}

fn approve(client: &mut Client, id: i64) {
    let applied = client.call(
        "wiki.batch_apply",
        json!({
            "key": key(0, "approve"), "id": id, "exclude": []
        }),
    );
    assert_eq!(applied.get("status"), Some(&json!("applied")));
}

fn file_is(root: &Path, path: &str, expected: &str) -> bool {
    fs::read_to_string(root.join(path)).is_ok_and(|text| text == expected)
}

fn blob(host: &Fixture, reference: &str, path: &str) -> Option<String> {
    read_blob(&host.wiki(), reference, path, 16 * 1024)
        .unwrap()
        .map(|data| String::from_utf8(data).unwrap())
}

fn store(host: &Fixture) -> Store {
    Store::open(&host.paths.db()).unwrap()
}

fn imported_notes(curator: &Fixture, origin: &Fixture, originals: &[i64]) -> Vec<i64> {
    let origin_id = origin.id();
    let mut store = store(curator);
    let mut imported = None;
    wait_for("every forwarded note to be imported by origin", || {
        let pending = store.tx(ledger::pending_material).unwrap().notes;
        imported = originals
            .iter()
            .map(|id| {
                let mut matches = pending
                    .iter()
                    .filter(|note| note.origin == Some((origin_id.clone(), *id)));
                let found = matches.next()?;
                assert!(
                    matches.next().is_none(),
                    "duplicate note for {origin_id}/{id}"
                );
                Some(found.id)
            })
            .collect();
        imported.is_some()
    });
    imported.unwrap()
}

fn assert_curation_material(host: &Fixture, client: &mut Client, notes: &[i64], texts: &[&str]) {
    let run = start_curate(client);
    let mut db = store(host);
    wait_for("wiki-curate to prepare the imported notes", || {
        let (status, summary) = curate_outcome(&mut db, run);
        if let Ok(material) = fs::read_to_string(host.root.join(CURATE_FILE)) {
            return contains_curate_notes(&material, notes, texts);
        }
        assert_eq!(
            status, "running",
            "curation produced no material: {summary:?}"
        );
        false
    });
}

fn contains_curate_notes(material: &str, notes: &[i64], texts: &[&str]) -> bool {
    notes.iter().zip(texts).all(|(id, text)| {
        let heading = format!("note:{id} (");
        material.matches(text).count() == 1
            && material
                .split("\n### ")
                .any(|section| section.starts_with(&heading) && section.contains(text))
    })
}

fn assert_used(host: &Fixture, notes: &[i64]) {
    assert!(
        notes_used(host, notes),
        "the approval did not use every source: {notes:?}"
    );
}

fn notes_used(host: &Fixture, notes: &[i64]) -> bool {
    store(host)
        .tx(|tx| {
            for &note in notes {
                if ledger::note_status(tx, note)? != MaterialStatus::Used {
                    return Ok(false);
                }
            }
            Ok(true)
        })
        .unwrap()
}

struct MigrationSeed {
    tip: String,
    note: i64,
    memory: String,
}

fn seed_migration(host: &Fixture, label: &str) -> MigrationSeed {
    let mut client = desktop(host);
    let _listed = client.call("wiki.list", json!({}));
    let note = note(&mut client, &format!("Keep the {label} migration note"));
    create_helper(&mut client);
    let memory = format!(
        "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n1. Keep {label} line\n2. Keep another {label} line\n"
    );
    fs::write(host.root.join(MEMORY_FILE), &memory).unwrap();
    let root = host.wiki();
    for path in ["pages/conflict.md", "pages/second.md"] {
        fs::write(root.join(path), page(&format!("{label} {path}"))).unwrap();
    }
    fs::create_dir_all(root.join("raw")).unwrap();
    fs::write(
        root.join(format!("raw/{label}.txt")),
        format!("{label} raw bytes"),
    )
    .unwrap();
    let tip = host.publish(&format!("{label}.md"));
    MigrationSeed { tip, note, memory }
}

fn assert_migrated(view: &Fixture, origin: &Fixture, label: &str, seed: &MigrationSeed) {
    let legacy = format!("refs/krill/legacy/{}", origin.id());
    let reference = owner_ref(origin);
    wait_for(
        "both legacy and host refs to replicate with the original data",
        || {
            view.try_tip(&legacy).as_deref() == Some(seed.tip.as_str())
                && view.try_tip(&reference).is_some()
                && blob(view, &reference, MEMORY_FILE).as_deref() == Some(seed.memory.as_str())
        },
    );
    assert_eq!(
        blob(view, &legacy, &format!("pages/{label}.md")).unwrap(),
        format!("{label}.md")
    );
    assert_eq!(
        blob(view, &legacy, &format!("raw/{label}.txt")).unwrap(),
        format!("{label} raw bytes")
    );
    for path in ["pages/conflict.md", "pages/second.md"] {
        assert_eq!(
            blob(view, &legacy, path).unwrap(),
            page(&format!("{label} {path}"))
        );
    }
    let folder = if label == "owner" {
        ".krill/migration-history/notes"
    } else {
        ".krill/outbox/notes"
    };
    let saved = blob(view, &reference, &format!("{folder}/{}.toml", seed.note)).unwrap();
    assert!(saved.contains(&format!("Keep the {label} migration note")));
}

fn assert_migration_review(a: &Fixture) {
    let mut owner = desktop(a);
    secretary(&mut owner);
    bind_secretary(a);
    let normal = owner.call(
        "wiki.propose",
        json!({
            "key": key(77, "normal-review"),
            "batch": json!({"changes": [new_page("pages/normal-review.md", &page("Normal review"), &[])]}).to_string()
        }),
    );
    let _rejected = owner.call(
        "wiki.batch_reject",
        json!({"key": key(0, "reject-normal-review"), "id": normal.get("batch").unwrap()}),
    );
    let changes = ["pages/conflict.md", "pages/second.md"].map(|path| {
        let hash = krill_ai::wiki::apply::hash_file(&a.wiki().join(path)).unwrap();
        json!({"path": path, "op": "update", "base_hash": hash, "content": page("Merged migration"), "reason": "Keep both versions"})
    });
    let id = propose(a, &mut owner, &changes);
    let mut db = store(a);
    let batch = db.tx(|tx| ledger::batch(tx, id)).unwrap();
    assert_eq!(batch.changes.len(), 2);
    assert!(batch.inbox_id.is_some());
    assert_eq!(db.tx(ledger::pending_batch).unwrap(), Some(id));
    let _rejected = owner.call(
        "wiki.batch_reject",
        json!({"key": key(0, "reject"), "id": id}),
    );
    assert_eq!(
        db.tx(|tx| ledger::batch(tx, id)).unwrap().status,
        BatchStatus::Rejected
    );
    let error = owner
        .request(
            "wiki.propose",
            json!({
                "key": key(77, "repeat-migration"), "batch": json!({"changes": changes}).to_string()
            }),
        )
        .unwrap_err();
    assert_eq!(error.message, "wiki_batch_pending");
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
#[test]
#[ignore = "measures a 60-second idle window on a quiet host; run with --release"]
fn sharing_idle_rss_and_threads_after_three_syncs() {
    let (mut a, mut b) = listening_pair();
    let mut owner = a.start_configured(RPC_TIMEOUT, |_| {});
    let mut member = b.start_configured(RPC_TIMEOUT, |_| {});
    pair_hosts(&a, &b);
    // Measure idle sharing independently of concurrent startup exchanges during join.
    let b_address = b.persist_listener(&mut member);
    a.register(&b, vec![]);
    let before = [
        unshared_memory(&a, &mut owner),
        unshared_memory(&b, &mut member),
    ];
    let _joined = enable_sharing(&a, &b);
    a.register(&b, vec![b_address]);
    for body in [
        "First memory probe",
        "Second memory probe",
        "Third memory probe",
    ] {
        let previous = [a.last_sync(&b).unwrap(), b.last_sync(&a).unwrap()];
        let source = note(&mut member, body);
        let _received = imported_notes(&a, &b, &[source]);
        wait_for("the next exchange to complete on both daemons", || {
            a.last_sync(&b).is_some_and(|at| at > previous[0])
                && b.last_sync(&a).is_some_and(|at| at > previous[1])
                && a.try_tip(&owner_ref(&b)) == b.try_tip(&owner_ref(&b))
        });
    }
    wait_for("the retry queue to become empty", || {
        a.retry(&b).is_none() && b.retry(&a).is_none()
    });
    let last_sync = (a.last_sync(&b), b.last_sync(&a));
    // This is an observation interval, independent of the synchronization deadline.
    std::thread::sleep(Duration::from_secs(60));
    let after = [
        median_memory(&a, &mut owner),
        median_memory(&b, &mut member),
    ];
    report_memory(before, after);
    assert_eq!((a.last_sync(&b), b.last_sync(&a)), last_sync);
    for (host, peer) in [(&a, &b), (&b, &a)] {
        assert!(host.retry(peer).is_none());
        assert_no_share_worker(host);
    }
    for (before, after) in before.into_iter().zip(after) {
        let growth = after.rss_kib.saturating_sub(before.rss_kib) * 1024;
        assert!(growth < 1_000_000, "idle RSS grew by {growth} bytes");
    }
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn unshared_memory(host: &Fixture, client: &mut Client) -> MemSample {
    let _initialized = client.call("wiki.list", json!({}));
    let status = client.call("wiki.share_status", json!({}));
    assert_eq!(status.get("enabled"), Some(&json!(false)));
    let sample = median_memory(host, client);
    assert_no_share_worker(host);
    sample
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn median_memory(host: &Fixture, client: &mut Client) -> MemSample {
    let mut samples = std::array::from_fn::<_, 3, _>(|index| {
        if index > 0 {
            std::thread::sleep(Duration::from_millis(250));
        }
        let sample: DaemonMemoryResult =
            serde_json::from_value(client.call(api::DAEMON_MEMORY, json!({}))).unwrap();
        assert_eq!(sample.core.pid, host.child.as_ref().unwrap().id());
        assert_eq!(sample.holders, Vec::<api::HolderMemory>::new());
        sample.core.sample
    });
    let metric = |sample: &MemSample| sample.footprint_kib.or(sample.pss_kib).unwrap();
    samples.sort_by_key(metric);
    let [_, mut median, _] = samples;
    samples.sort_by_key(|sample| sample.rss_kib);
    let [_, rss, _] = samples;
    median.rss_kib = rss.rss_kib;
    median
}

#[cfg(any(target_os = "macos", target_os = "linux"))]
fn report_memory(before: [MemSample; 2], after: [MemSample; 2]) {
    use std::io::Write as _;

    let mut stdout = std::io::stdout().lock();
    for (name, (before, after)) in ["curator", "member"]
        .into_iter()
        .zip(before.into_iter().zip(after))
    {
        writeln!(stdout, "{name} idle memory (KiB): {before:?} -> {after:?}").unwrap();
    }
}

#[cfg(target_os = "macos")]
fn assert_no_share_worker(host: &Fixture) {
    let pid = host.child.as_ref().unwrap().id();
    let path = host.root.join("thread-sample.txt");
    let result = std::process::Command::new("/usr/bin/sample")
        .args([pid.to_string().as_str(), "1", "10", "-file"])
        .arg(&path)
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "could not sample isolated daemon: {result:?}"
    );
    let sample = fs::read_to_string(path).unwrap();
    assert!(sample.contains("Call graph:"));
    assert!(
        sample
            .lines()
            .any(|line| line.contains("Thread_") && line.contains("krill-remote-accept")),
        "the sample did not show the running loopback listener by name"
    );
    for name in ["bots-clock", "wiki-sync"] {
        assert!(
            !sample.contains(name),
            "idle daemon still has a {name} thread"
        );
    }
}

#[cfg(target_os = "linux")]
fn assert_no_share_worker(host: &Fixture) {
    let pid = host.child.as_ref().unwrap().id();
    for task in fs::read_dir(format!("/proc/{pid}/task")).unwrap() {
        let Ok(name) = fs::read_to_string(task.unwrap().path().join("comm")) else {
            // The sampled thread may exit between enumerating and reading its name.
            continue;
        };
        assert!(
            !name.starts_with("wiki-sync") && name.trim() != "bots-clock",
            "{name}"
        );
    }
}
