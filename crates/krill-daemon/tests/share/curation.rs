//! Local replication exercises the curator flow before transport integration.

#[path = "support.rs"]
mod support;

use std::fs;

use jiff::tz::TimeZone;
use krill_ai::bots::Party;
use krill_ai::wiki::ledger::{self, BatchStatus, MaterialStatus, NewBatch, NewChange, RawKind};
use krill_ai::wiki::model::{ChangeOp, Decision};
use krill_ai::wiki::share::format::{AppliedResult, HostsFile, OutboxNote, OutboxRaw, ToHostFile};
use krill_ide::git::commit::commit_all;

use super::{apply_to_host, forward_host_changes, reconcile_applied, write_resolved};
use crate::share::{ingest, outbox};
use crate::wiki::curate::render_shared_curate;
use support::{TwoRepos, a_id, b_id, c_id, git};

const HOST_PAGE: &str = "hosts/beta/pages/build.md";

fn note(id: i64) -> OutboxNote {
    OutboxNote {
        id,
        at: id,
        actor: Party::Me,
        source: None,
        body: "same build instructions".into(),
        host_hint: true,
        target_host: Some(b_id()),
    }
}

fn send_b(repos: &TwoRepos) -> ingest::IngestReport {
    let b = b_id();
    let tip = repos.replicate(false, &format!("refs/krill/hosts/{b}"));
    let worktree = repos.refresh_copy(&tip);
    let mut store = repos.store();
    ingest::from_host(
        &repos.wiki(true),
        &mut store,
        &b,
        &tip,
        &worktree,
        &TimeZone::UTC,
    )
    .unwrap()
}

fn material(repos: &TwoRepos) -> ledger::Material {
    repos.store().tx(ledger::pending_material).unwrap()
}

fn approved(repos: &TwoRepos, note_id: i64) -> ledger::Batch {
    let wiki = repos.wiki(true);
    let mut store = repos.store();
    let id = store
        .write(|tx| {
            let host = b_id();
            ledger::create_daily_batch(
                tx,
                &Party::Me,
                &NewBatch {
                    changes: &[NewChange {
                        path: HOST_PAGE,
                        op: ChangeOp::Create,
                        base_hash: None,
                        content: Some(
                            "+++
title = \"Build\"\n+++
Instructions",
                        ),
                        reason: "new",
                        notes: &[note_id],
                        raw: &[],
                    }],
                    dismiss: &[],
                    dismiss_raw: &[],
                },
                100,
                0,
                |_| Some(host.as_str()),
            )
        })
        .unwrap();
    let batch = store.tx(|tx| ledger::batch(tx, id)).unwrap();
    let decisions = forward_host_changes(&wiki, &batch, &[]).unwrap();
    let _result = commit_all(&wiki.root, "approve").unwrap();
    let _status = store
        .write(|tx| ledger::settle(tx, id, &decisions, None, 110))
        .unwrap();
    store.tx(|tx| ledger::batch(tx, id)).unwrap()
}

fn setup_forward() -> (TwoRepos, ledger::Batch, i64) {
    let repos = TwoRepos::new();
    outbox::stage_note(&repos.wiki(false), &note(1)).unwrap();
    assert_eq!(send_b(&repos).notes, 1);
    let note_id = material(&repos).notes[0].id;
    let batch = approved(&repos, note_id);
    (repos, batch, note_id)
}

fn to_host(repos: &TwoRepos, batch: i64) -> ToHostFile {
    let _result = repos.replicate(true, "refs/heads/main");
    let wiki = repos.wiki(false);
    let file = wiki
        .root
        .join(format!(".krill/to-host/{}/{batch}.toml", b_id()));
    ToHostFile::parse(&fs::read_to_string(file).unwrap()).unwrap()
}

#[test]
fn note_on_non_curator_flows_into_curator_material() {
    let repos = TwoRepos::new();
    outbox::stage_note(&repos.wiki(false), &note(1)).unwrap();
    let _report = send_b(&repos);
    let _duplicate = send_b(&repos);
    let material = material(&repos);
    assert_eq!(material.notes.len(), 1);
    let text = render_shared_curate(&material, "# Index", &repos.wiki(true)).unwrap();
    assert!(text.contains(&format!("origin {}/1", b_id())), "{text}");
    assert!(text.contains("beta"), "{text}");
}

#[test]
fn notes_left_while_curator_off_all_arrive() {
    let repos = TwoRepos::new();
    for id in 1..=5 {
        outbox::stage_note(&repos.wiki(false), &note(id)).unwrap();
    }
    assert_eq!(send_b(&repos).notes, 5);
    assert_eq!(material(&repos).notes.len(), 5);
}

#[test]
fn curator_own_note_takes_same_path() {
    let repos = TwoRepos::new();
    let wiki = repos.wiki(true);
    let note = note(1);
    outbox::stage_note(&wiki, &note).unwrap();
    let mut store = repos.store();
    store
        .write(|tx| {
            let row =
                ledger::add_note(tx, &note.actor, note.source.as_deref(), &note.body, note.at)?;
            assert_eq!(row, note.id);
            ledger::mark_forwarded(tx, ledger::MaterialKind::Note, row, &a_id())
        })
        .unwrap();
    let worktree = wiki.own_worktree().unwrap();
    let tip = git(&worktree, &["rev-parse", "HEAD"]);
    assert_eq!(material(&repos).notes, []);
    assert_eq!(
        ingest::from_host(&wiki, &mut store, &a_id(), &tip, &worktree, &TimeZone::UTC)
            .unwrap()
            .notes,
        1
    );
    assert_eq!(material(&repos).notes[0].origin, Some((a_id(), 1)));
}

#[test]
fn non_curator_curate_job_skips_with_not_curator() {
    assert_eq!(
        crate::wiki::curate::sharing_skip(&TwoRepos::new().wiki(false)),
        Some("not_curator")
    );
}

#[test]
fn batch_with_host_scope_forwards_and_marks_forwarded() {
    let (repos, batch, _) = setup_forward();
    assert_eq!(batch.status, BatchStatus::Applied);
    assert_eq!(batch.decisions[0].1, Decision::Forwarded);
    assert_eq!(repos.store().tx(ledger::pending_batch).unwrap(), None);
    assert!(
        !repos
            .wiki(true)
            .root
            .join("hosts/beta/pages/build.md")
            .exists()
    );
    assert_eq!(to_host(&repos, batch.id).changes[0].path, "pages/build.md");
}

#[test]
fn host_applies_to_host_file_and_reports_applied() {
    let (repos, batch, note) = setup_forward();
    let file = to_host(&repos, batch.id);
    let wiki = repos.wiki(false);
    let result = apply_to_host(&wiki, &file).unwrap();
    let repeated = apply_to_host(&wiki, &file).unwrap();
    assert_eq!(result, repeated);
    assert_eq!(
        result.results,
        [("pages/build.md".into(), AppliedResult::Applied)]
    );
    assert!(
        wiki.own_worktree()
            .unwrap()
            .join("pages/build.md")
            .is_file()
    );
    let _report = send_b(&repos);
    assert_eq!(
        repos
            .store()
            .tx(|tx| ledger::note_status(tx, note))
            .unwrap(),
        MaterialStatus::Used
    );
    assert!(
        !repos
            .wiki(true)
            .root
            .join(format!(".krill/to-host/{}/{}.toml", b_id(), batch.id))
            .exists()
    );
}

#[test]
fn host_conflict_returns_sources_to_pending() {
    let (repos, batch, note) = setup_forward();
    let file = to_host(&repos, batch.id);
    let wiki = repos.wiki(false);
    let worktree = wiki.own_worktree().unwrap();
    fs::create_dir_all(worktree.join("pages")).unwrap();
    fs::write(worktree.join("pages/build.md"), "owner edit").unwrap();
    wiki.commit_host(&worktree, "user edit").unwrap();
    let result = apply_to_host(&wiki, &file).unwrap();
    assert_eq!(result.results[0].1, AppliedResult::Conflict);
    assert_eq!(
        fs::read_to_string(worktree.join("pages/build.md")).unwrap(),
        "owner edit"
    );
    let _result =
        reconcile_applied(&repos.wiki(true), &mut repos.store(), &b_id(), &result).unwrap();
    assert_eq!(
        repos
            .store()
            .tx(|tx| ledger::note_status(tx, note))
            .unwrap(),
        MaterialStatus::Pending
    );
}

#[test]
fn forwarded_page_marked_do_not_edit_in_next_material() {
    let (repos, _, _) = setup_forward();
    let text = render_shared_curate(&material(&repos), "# Index", &repos.wiki(true)).unwrap();
    assert!(
        text.contains("Do not edit") && text.contains(HOST_PAGE),
        "{text}"
    );
}

#[test]
fn notes_touching_forwarded_page_stay_pending() {
    let (repos, _, _) = setup_forward();
    let mut next = note(2);
    next.body = format!("Please update {HOST_PAGE}.");
    outbox::stage_note(&repos.wiki(false), &next).unwrap();
    let _report = send_b(&repos);
    let pending = material(&repos);
    assert_eq!(pending.notes.len(), 1);
    let rendered = render_shared_curate(&pending, "# Index", &repos.wiki(true)).unwrap();
    assert!(rendered.contains("Leave these notes pending"), "{rendered}");
    assert!(!rendered.contains(&next.body), "{rendered}");
}

#[test]
fn resolved_written_only_after_used_or_dropped() {
    let (repos, batch, _) = setup_forward();
    let wiki = repos.wiki(true);
    let resolved = wiki.root.join(format!(".krill/resolved/{}.toml", b_id()));
    let _result = write_resolved(&wiki, &mut repos.store()).unwrap();
    assert!(!resolved.exists());
    let result = apply_to_host(&repos.wiki(false), &to_host(&repos, batch.id)).unwrap();
    let _result = reconcile_applied(&wiki, &mut repos.store(), &b_id(), &result).unwrap();
    let _result = write_resolved(&wiki, &mut repos.store()).unwrap();
    assert!(
        fs::read_to_string(resolved)
            .unwrap()
            .contains("notes = [1]")
    );
}

#[test]
fn outbox_cleared_after_resolved() {
    let (repos, batch, _) = setup_forward();
    let b = repos.wiki(false);
    let path = b.own_worktree().unwrap().join(".krill/outbox/notes/1.toml");
    assert!(path.exists());
    let _result = outbox::clear_resolved(&b, &mut repos.store()).unwrap();
    assert!(path.exists());
    let _result = apply_to_host(&b, &to_host(&repos, batch.id)).unwrap();
    let _report = send_b(&repos);
    let _result = write_resolved(&repos.wiki(true), &mut repos.store()).unwrap();
    let _result = repos.replicate(true, "refs/heads/main");
    let _result = outbox::clear_resolved(&b, &mut repos.store()).unwrap();
    assert!(!path.exists());
}

#[test]
fn batch_apply_on_non_curator_returns_wiki_not_curator_with_name() {
    let error = TwoRepos::new().wiki(false).require_curator().unwrap_err();
    assert_eq!(error.message, "wiki_not_curator");
    assert_eq!(error.data.unwrap()["detail"], "alpha");
}

#[test]
fn one_batch_per_day_across_hosts() {
    let repos = TwoRepos::new();
    let mut store = repos.store();
    store
        .write(|tx| {
            let _result = ledger::ingest_note(tx, &b_id(), &note(1))?;
            let _result = ledger::ingest_note(tx, &c_id(), &note(1))?;
            Ok(())
        })
        .unwrap();
    let notes = material(&repos).notes;
    assert_eq!(notes.len(), 2);
    let first = approved(&repos, notes[0].id);
    assert_eq!(first.status, BatchStatus::Applied);
    let second = NewBatch {
        changes: &[],
        dismiss: &[notes[1].id],
        dismiss_raw: &[],
    };
    let error = store
        .write(|tx| ledger::create_daily_batch(tx, &Party::Me, &second, 200, 0, |_| None))
        .unwrap_err();
    assert!(
        matches!(
            error,
            krill_core::store::StoreError::Orchestration {
                code: "wiki_batch_pending",
                ..
            }
        ),
        "{error}"
    );
}

#[test]
fn raw_same_content_is_one_blob() {
    let repos = TwoRepos::new();
    let wiki = repos.wiki(false);
    for id in 1..=2 {
        let raw = OutboxRaw {
            id,
            kind: RawKind::File,
            name: "file.bin".into(),
            added_at: 0,
        };
        outbox::stage_raw(&wiki, &raw, "file.bin", b"same bytes").unwrap();
    }
    assert_eq!(send_b(&repos).raw, 2);
    let wiki = repos.wiki(true);
    let blobs: Vec<_> = material(&repos)
        .raw
        .iter()
        .map(|raw| git(&wiki.root, &["rev-parse", &format!("HEAD:{}", raw.path)]))
        .collect();
    assert_eq!(blobs.len(), 2);
    assert_eq!(blobs[0], blobs[1]);
}

#[test]
fn hosts_remove_updates_hosts_toml_on_curator() {
    let repos = TwoRepos::new();
    let wiki = repos.wiki(true);
    wiki.remove_from_roster("beta").unwrap();
    let text = git(&wiki.root, &["show", "main:.krill/hosts.toml"]);
    let roster = HostsFile::parse(&text).unwrap();
    assert!(!roster.hosts.iter().any(|host| host.id == b_id()));
    assert!(roster.hosts.iter().any(|host| host.id == a_id()));
}

#[test]
fn outbox_id_survives_ledger_rollback() {
    let repos = TwoRepos::new();
    let wiki = repos.wiki(false);
    // Simulate a daemon stopped after publishing the commit but before SQLite committed.
    outbox::stage_note(&wiki, &note(5)).unwrap();
    let floor = outbox::origin_floor(&wiki, ledger::MaterialKind::Note).unwrap();
    let mut store = repos.store();
    let id = store
        .write(|tx| {
            ledger::reserve_origin_floor(tx, ledger::MaterialKind::Note, floor)?;
            ledger::add_note(tx, &Party::Me, None, "next source", 6)
        })
        .unwrap();
    assert!(id > 5, "{id}");
    let mut next = note(id);
    next.body = "next source".into();
    outbox::stage_note(&wiki, &next).unwrap();
    assert_eq!(send_b(&repos).notes, 2);
}
