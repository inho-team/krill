//! Wiki change batch RPC handlers: propose, review, apply and reject.

use std::collections::{BTreeSet, HashMap};
use std::fmt::Write as _;
use std::fs;
use std::path::Path;

use krill_ai::bots::Party;
use krill_ai::bots::inbox::{self, InboxKind, NewInbox};
use krill_ai::bots::jobs;
use krill_ai::bots::registry::{self, BotRole};
use krill_ai::wiki::apply::{append_log, apply as apply_changes};
use krill_ai::wiki::batch_file::{BatchFile, parse_batch_file, validate_host_paths};
use krill_ai::wiki::index::log_entry;
use krill_ai::wiki::ledger::{self, BatchStatus, MaterialKind, NewBatch, NewChange};
use krill_ai::wiki::model::{Change, ChangeOp, Decision};
use krill_ai::wiki::share::names::split_host_path;
use krill_core::store::{StoreError, Transaction};
use krill_ide::git::commit::commit_all;
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use krill_protocol::wiki as wire;
use serde_json::Value;

use super::{Caller, caller_class, forbidden, to_value};
use crate::runtime::{DomainEvent, TermId, diagnostic};
use crate::server::Server;
use crate::server::methods::orch::{Receipt, invalid, now, read, reject, store_error};
use crate::wiki::{Snapshot, diff, git_error, readable, stamp, wiki_error};

#[cfg(unix)]
use crate::share::curator_flow::{self, SharedWiki};
#[cfg(unix)]
use crate::wiki::curate::day_start;

fn publish_inbox(server: &Server, ids: &[i64]) {
    for &id in ids {
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
}

fn human_only(server: &Server, caller: u32, what: &str) -> Result<(), RpcError> {
    match caller_class(server, TermId(caller))? {
        Caller::Human => Ok(()),
        _ => Err(forbidden(&format!(
            "only the user may {what} a wiki batch, not an agent session"
        ))),
    }
}

pub(super) fn propose(server: &Server, request: &wire::ProposeParams) -> Result<Value, RpcError> {
    let Caller::Bot(bot) = caller_class(server, TermId(request.key.caller.terminal))? else {
        return Err(forbidden("only the secretary may propose wiki changes"));
    };
    let file = parse_batch_file(&request.batch).map_err(wiki_error)?;
    let receipt = Receipt::for_user(wire::WIKI_PROPOSE, &request.key, request)?;
    let wiki = server.wiki.open()?;
    #[cfg(unix)]
    let shared = require_curator(&wiki)?;
    #[cfg(not(unix))]
    let _guard = wiki;
    if let Some(result) = receipt.peek(server)? {
        return Ok(result);
    }
    let at = now();
    #[cfg(unix)]
    let rules = if let Some(shared) = &shared {
        let timezone = server.jobs.config().timezone;
        let rules = shared_proposal_rules(server, shared, &file, day_start(at, &timezone)?)?;
        // The one-off migration batch is exempt from the inherited daily limit too.
        if rules.migration.is_none() && crate::share::curator::reviewed_on(shared, at, &timezone)? {
            return Err(store_error(reject(
                errors::WIKI_BATCH_PENDING,
                "the previous curator already proposed a batch today",
            )));
        }
        rules
    } else {
        standalone_proposal_rules(&file)?
    };
    #[cfg(not(unix))]
    let rules = standalone_proposal_rules(&file)?;
    let mut ready = None;
    let result = receipt.mutate(server, |tx| {
        let secretary = registry::get(tx, &bot)?
            .is_some_and(|found| found.role == BotRole::Secretary && found.archived_at.is_none());
        if !secretary {
            return Err(reject(
                errors::WIKI_FORBIDDEN,
                "only the secretary may propose wiki changes",
            ));
        }
        let job = proposing_job(tx, &bot, request.key.caller.terminal)?;
        let (id, item) = store_batch(tx, &bot, job, &file, &rules, at)?;
        ready = Some((id, item));
        to_value(wire::ProposeResult {
            batch: id,
            changes: count(file.changes.len()),
            dismissed: count(dismissals(&file)),
            next: Some("The user reviews it from their Inbox.".into()),
        })
    })?;
    if let Some((batch, item)) = ready {
        server.schedule_inbox(item);
        publish_inbox(server, &[item]);
        server.runtime.publish_domain(DomainEvent::Wiki {
            kind: "batch_ready",
            batch,
        });
    }
    Ok(result)
}

#[derive(Default)]
struct ProposalRules {
    hosts: HashMap<String, String>,
    day_start: Option<i64>,
    blocked: BTreeSet<String>,
    #[cfg(unix)]
    migration: Option<crate::share::migrate::Migration>,
}

fn standalone_proposal_rules(file: &BatchFile) -> Result<ProposalRules, RpcError> {
    validate_host_paths(file, |_| false).map_err(wiki_error)?;
    Ok(ProposalRules::default())
}

#[cfg(unix)]
fn shared_proposal_rules(
    server: &Server,
    shared: &SharedWiki,
    file: &BatchFile,
    day: i64,
) -> Result<ProposalRules, RpcError> {
    let mut hosts = HashMap::new();
    for host in &shared.roster.hosts {
        let worktree = shared.worktree(&host.id)?;
        if worktree.is_dir()
            && let Some(name) = worktree.file_name().and_then(|name| name.to_str())
        {
            let _existing = hosts.insert(name.into(), host.id.clone());
        }
    }
    validate_host_paths(file, |folder| hosts.contains_key(folder)).map_err(wiki_error)?;
    let blocked = curator_flow::forwarded_paths(shared)?;
    if file
        .changes
        .iter()
        .any(|change| blocked.contains(&change.path))
    {
        return Err(curator_flow::invalid(
            "a host page is already waiting for its owner",
        ));
    }
    let migration = crate::share::migrate::migration_daily_exception(server, shared, file)?;
    Ok(ProposalRules {
        hosts,
        day_start: migration.is_none().then_some(day),
        blocked,
        migration,
    })
}

fn check_deferred(
    tx: &Transaction<'_>,
    file: &BatchFile,
    rules: &ProposalRules,
) -> Result<(), StoreError> {
    if rules.blocked.is_empty() {
        return Ok(());
    }
    let notes = file
        .dismiss
        .iter()
        .chain(file.changes.iter().flat_map(|change| &change.notes))
        .copied()
        .collect::<BTreeSet<_>>();
    if ledger::notes_mentioning(tx, &notes, &rules.blocked)? {
        return Err(invalid(
            "a note refers to a host page already waiting for its owner",
        ));
    }
    Ok(())
}

fn count(len: usize) -> u32 {
    u32::try_from(len).unwrap_or(u32::MAX)
}

/// Distinct notes and sources a batch file dismisses.
fn dismissals(file: &BatchFile) -> usize {
    let notes: BTreeSet<&i64> = file.dismiss.iter().collect();
    let raw: BTreeSet<&i64> = file.dismiss_raw.iter().collect();
    notes.len() + raw.len()
}

/// Returns the job of `bot` whose running session is `terminal`, if any.
///
/// A batch proposed from a job run, such as `wiki-curate`, names that job in its Inbox item.
fn proposing_job(
    tx: &Transaction<'_>,
    bot: &str,
    terminal: u32,
) -> Result<Option<i64>, StoreError> {
    let terminal = i64::from(terminal);
    for (_run, job, run_terminal) in jobs::running(tx)? {
        if run_terminal == Some(terminal)
            && let Some(job) = jobs::get(tx, job)?
            && job.bot == bot
        {
            return Ok(Some(job.id));
        }
    }
    Ok(None)
}

/// Stores the batch and its Inbox item; returns the batch and item ids.
fn store_batch(
    tx: &Transaction<'_>,
    bot: &str,
    job: Option<i64>,
    file: &BatchFile,
    rules: &ProposalRules,
    at: i64,
) -> Result<(i64, i64), StoreError> {
    check_deferred(tx, file, rules)?;
    let changes = &file.changes;
    let new: Vec<NewChange<'_>> = changes
        .iter()
        .map(|change| NewChange {
            path: &change.path,
            op: change.op,
            base_hash: change.base_hash.as_deref(),
            content: change.content.as_deref(),
            reason: &change.reason,
            notes: &change.notes,
            raw: &change.raw,
        })
        .collect();
    let batch = NewBatch {
        changes: &new,
        dismiss: &file.dismiss,
        dismiss_raw: &file.dismiss_raw,
    };
    let by = Party::Bot(bot.to_owned());
    let id = if let Some(start) = rules.day_start {
        #[cfg(unix)]
        if crate::share::migrate::regular_proposed_since(tx, start)? {
            return Err(reject(
                errors::WIKI_BATCH_PENDING,
                "a wiki batch was already proposed today",
            ));
        }
        // Keep host-scoped insertion after checking the daily limit without migration reviews.
        #[cfg(unix)]
        let start = i64::MAX;
        ledger::create_daily_batch(tx, &by, &batch, at, start, |path| {
            split_host_path(path)
                .and_then(|(folder, _)| rules.hosts.get(folder).map(String::as_str))
        })?
    } else {
        ledger::create_batch(tx, &by, &batch, at)?
    };
    #[cfg(unix)]
    if let Some(migration) = &rules.migration {
        crate::share::migrate::record_review(tx, migration, id)?;
    }
    let dismissed = dismissals(file);
    let title = if dismissed == 0 {
        format!("위키 변경 {}건", changes.len())
    } else {
        format!("위키 변경 {}건, 버릴 노트 {dismissed}건", changes.len())
    };
    let mut body: Vec<String> = changes
        .iter()
        .map(|change| format!("{} {}", change.op, change.path))
        .collect();
    body.extend(file.dismiss.iter().map(|id| format!("dismiss note:{id}")));
    body.extend(
        file.dismiss_raw
            .iter()
            .map(|id| format!("dismiss raw:{id}")),
    );
    body.push(format!("krill wiki batch show {id}"));
    let item = inbox::push(
        tx,
        &NewInbox {
            decision_id: None,
            kind: InboxKind::WikiBatch,
            title: &title,
            body: &body.join("\n"),
            ticket_id: None,
            job_id: job,
            agenda_id: None,
            message_id: None,
            bot: Some(bot),
        },
        now(),
    )?;
    ledger::set_batch_inbox(tx, id, item.id)?;
    Ok((id, item.id))
}

const fn wire_status(status: BatchStatus) -> wire::BatchStatus {
    match status {
        BatchStatus::Pending => wire::BatchStatus::Pending,
        BatchStatus::Applied => wire::BatchStatus::Applied,
        BatchStatus::Partial => wire::BatchStatus::Partial,
        BatchStatus::Rejected => wire::BatchStatus::Rejected,
    }
}

const fn wire_op(op: ChangeOp) -> wire::ChangeOp {
    match op {
        ChangeOp::Create => wire::ChangeOp::Create,
        ChangeOp::Update => wire::ChangeOp::Update,
        ChangeOp::Delete => wire::ChangeOp::Delete,
    }
}

fn wire_dismissed(item: &ledger::Dismissed) -> wire::Dismissed {
    wire::Dismissed {
        kind: match item.kind {
            MaterialKind::Note => wire::MaterialKind::Note,
            MaterialKind::Raw => wire::MaterialKind::Raw,
        },
        id: item.id,
        first_line: item.first_line.clone(),
    }
}

const fn wire_decision(decision: Decision) -> wire::Decision {
    match decision {
        Decision::Applied => wire::Decision::Applied,
        Decision::Excluded => wire::Decision::Excluded,
        Decision::Conflict => wire::Decision::Conflict,
        Decision::Forwarded => wire::Decision::Forwarded,
    }
}

pub(super) fn show(server: &Server, request: &wire::BatchShowParams) -> Result<Value, RpcError> {
    let wiki = server.wiki.open()?;
    #[cfg(unix)]
    let shared = require_curator(&wiki)?;
    let batch = read(server, |tx| ledger::batch(tx, request.id))?;
    let decided: HashMap<i64, Decision> = batch.decisions.iter().copied().collect();
    let changes = batch
        .changes
        .iter()
        .map(|change| {
            let current = readable(&wiki.root, &change.path)
                .ok()
                .and_then(|file| fs::read_to_string(file).ok());
            #[cfg(unix)]
            let (current, host) =
                if let Some((shared, id)) = shared.as_ref().zip(change.host.as_deref()) {
                    let current = host_page(shared, id, &change.path);
                    (current, shared.host(id).map(|host| host.name.clone()))
                } else {
                    (current, None)
                };
            #[cfg(not(unix))]
            let host = None;
            wire::BatchChange {
                path: change.path.clone(),
                op: wire_op(change.op),
                reason: change.reason.clone(),
                // The ledger keeps no decision until the batch is settled.
                decision: decided
                    .get(&change.id)
                    .copied()
                    .map_or(wire::Decision::Pending, wire_decision),
                diff: diff::unified(&change.path, current.as_deref(), change.content.as_deref()),
                scope: if change.host.is_some() {
                    wire::ChangeScope::Host
                } else {
                    wire::ChangeScope::Shared
                },
                host,
            }
        })
        .collect();
    let next = (batch.status == BatchStatus::Pending)
        .then(|| "Approve or reject it in the Krill app or on a paired device.".to_owned());
    crate::server::methods::value(wire::BatchShowResult {
        id: batch.id,
        status: wire_status(batch.status),
        changes,
        dismiss: batch.dismissed.iter().map(wire_dismissed).collect(),
        next,
    })
}

#[cfg(unix)]
fn require_curator(wiki: &crate::wiki::Wiki<'_>) -> Result<Option<SharedWiki>, RpcError> {
    let shared = SharedWiki::for_wiki(wiki)?;
    if let Some(shared) = &shared {
        shared.require_curator()?;
    }
    Ok(shared)
}

#[cfg(unix)]
fn host_page(shared: &SharedWiki, id: &str, path: &str) -> Option<String> {
    let worktree = shared.worktree(id).ok()?;
    let (_, rel) = split_host_path(path)?;
    let relative = format!("pages/{rel}");
    curator_flow::read_text(&worktree, &relative, krill_protocol::wire::MAX_PAYLOAD)
        .ok()
        .flatten()
}

#[derive(Default)]
struct Counts {
    applied: u32,
    forwarded: u32,
    excluded: u32,
    conflict: u32,
}

impl Counts {
    fn of(decisions: &[(i64, Decision)]) -> Self {
        let mut counts = Self::default();
        for (_, decision) in decisions {
            let slot = match decision {
                Decision::Applied => &mut counts.applied,
                Decision::Forwarded => &mut counts.forwarded,
                Decision::Excluded => &mut counts.excluded,
                Decision::Conflict => &mut counts.conflict,
            };
            *slot = slot.saturating_add(1);
        }
        counts
    }
}

const fn label(decision: Decision) -> &'static str {
    match decision {
        Decision::Applied => "적용",
        Decision::Excluded => "제외",
        Decision::Conflict => "충돌",
        Decision::Forwarded => "넘김",
    }
}

pub(super) fn apply(server: &Server, request: &wire::BatchApplyParams) -> Result<Value, RpcError> {
    human_only(server, request.key.caller.terminal, "apply")?;
    let receipt = Receipt::for_user(wire::WIKI_BATCH_APPLY, &request.key, request)?;
    let tz = server.jobs.config().timezone;
    let wiki = server.wiki.open()?;
    #[cfg(unix)]
    let shared = require_curator(&wiki)?;
    #[cfg(unix)]
    if let Some(shared) = &shared {
        shared.require_main()?;
    }
    // A replay returns its recorded result, and a reused ID with other arguments fails,
    // before any file is touched.
    if let Some(result) = receipt.peek(server)? {
        return Ok(result);
    }
    let batch = read(server, |tx| ledger::batch(tx, request.id))?;
    if batch.status != BatchStatus::Pending {
        // Nothing is written for a closed batch: settling reports `wiki_batch_closed`.
        return receipt.mutate(server, |tx| {
            ledger::settle(tx, request.id, &[], None, now()).map(|_| Value::Null)
        });
    }
    validate_excluded(&batch, &request.exclude)?;
    let now = now();
    // Edits the user made by hand are committed first, so the snapshot below is `HEAD`.
    #[cfg(unix)]
    if let Some(shared) = &shared {
        crate::share::edits::capture_current(server, shared);
    }
    let _synced = wiki.sync_direct_edits(now, &tz)?;
    #[cfg(unix)]
    let forwarding = |batch: &ledger::Batch, exclude: &[String]| {
        if let Some(shared) = &shared {
            let _forwarded = curator_flow::forward_host_changes(shared, batch, exclude)?;
        }
        Ok(())
    };
    #[cfg(not(unix))]
    let forwarding = |_: &ledger::Batch, _: &[String]| Ok(());
    let (decisions, commit) = commit_batch(
        &wiki.root,
        &batch,
        &request.exclude,
        &stamp(now, &tz),
        forwarding,
    )?;
    let result = record_application(server, &receipt, &batch, &decisions, commit.as_deref(), now)?;
    #[cfg(unix)]
    if let Some(shared) = &shared {
        publish_resolved(server, shared);
        curator_flow::apply_local_batch(server, shared, batch.id);
    }
    if let Err(error) = server.wiki.index.with(|index| index.refresh(&wiki.root)) {
        diagnostic(format_args!("cannot refresh the wiki index: {error}"));
    }
    #[cfg(unix)]
    if shared.is_some() {
        drop(wiki);
        server.notify_shared_main();
        server.notify_local_host_ref();
    }
    Ok(result)
}

fn validate_excluded(batch: &ledger::Batch, exclude: &[String]) -> Result<(), RpcError> {
    if let Some(path) = exclude
        .iter()
        .find(|path| !batch.changes.iter().any(|change| &change.path == *path))
    {
        return Err(store_error(invalid(format!(
            "wiki batch {} does not change {path}",
            batch.id
        ))));
    }
    Ok(())
}

fn commit_batch(
    root: &Path,
    batch: &ledger::Batch,
    exclude: &[String],
    stamp: &str,
    forward: impl FnOnce(&ledger::Batch, &[String]) -> Result<(), RpcError>,
) -> Result<(Decisions, Option<String>), RpcError> {
    let mut paths: Vec<&str> = batch
        .changes
        .iter()
        .filter(|change| change.host.is_none() && !exclude.contains(&change.path))
        .map(|change| change.path.as_str())
        .collect();
    paths.extend(["index.md", "log.md"]);
    let snapshot = Snapshot::take(root, paths);
    let result = write_batch(root, batch, exclude, stamp, forward);
    if result.is_err() {
        snapshot.restore();
    }
    result
}

fn record_application(
    server: &Server,
    receipt: &Receipt,
    batch: &ledger::Batch,
    decisions: &Decisions,
    commit: Option<&str>,
    now: i64,
) -> Result<Value, RpcError> {
    let counts = Counts::of(decisions);
    let mut conflict_item = None;
    let result = receipt.mutate(server, |tx| {
        let status = ledger::settle(tx, batch.id, decisions, commit, now)?;
        conflict_item = settle_inbox(tx, batch, decisions, now)?;
        to_value(wire::BatchApplyResult {
            status: wire_status(status),
            applied: counts.applied,
            excluded: counts.excluded,
            conflict: counts.conflict,
            dismissed: count(batch.dismissed.len()),
            commit: commit.map(str::to_owned),
            next: if counts.conflict > 0 {
                Some("Conflicting notes return to the next curation; see the Inbox.".into())
            } else if counts.forwarded > 0 {
                Some("The host owners will apply their forwarded changes.".into())
            } else {
                None
            },
        })
    })?;
    if let Some(id) = conflict_item {
        server.schedule_inbox(id);
    }
    publish_inbox(server, conflict_item.as_slice());
    publish_inbox(server, batch.inbox_id.as_slice());
    server.runtime.publish_domain(DomainEvent::Wiki {
        kind: "applied",
        batch: batch.id,
    });
    Ok(result)
}

/// Decision recorded for each change of a batch, by change id.
type Decisions = Vec<(i64, Decision)>;

/// Writes the batch's files and log entry and commits them; returns decisions and commit.
fn write_batch(
    root: &Path,
    batch: &ledger::Batch,
    exclude: &[String],
    stamp: &str,
    forward: impl FnOnce(&ledger::Batch, &[String]) -> Result<(), RpcError>,
) -> Result<(Decisions, Option<String>), RpcError> {
    let decisions = apply_changes(root, &batch.changes, exclude).map_err(wiki_error)?;
    let counts = Counts::of(&decisions);
    let mut heading = format!(
        "batch #{} · 적용 {}, 제외 {}, 충돌 {}",
        batch.id, counts.applied, counts.excluded, counts.conflict
    );
    if counts.forwarded > 0 {
        let _written = write!(heading, ", 넘김 {}", counts.forwarded);
    }
    if !batch.dismissed.is_empty() {
        let _written = write!(heading, ", 버림 {}", batch.dismissed.len());
    }
    let mut lines = log_lines(&batch.changes, &decisions);
    lines.extend(batch.dismissed.iter().map(|item| {
        let kind = match item.kind {
            MaterialKind::Note => "note",
            MaterialKind::Raw => "raw",
        };
        format!("- 버림 {kind}:{}: {}", item.id, item.first_line)
    }));
    append_log(root, &log_entry(stamp, &heading, &lines)).map_err(wiki_error)?;
    forward(batch, exclude)?;
    let commit =
        commit_all(root, &format!("위키 묶음 #{}", batch.id)).map_err(|error| git_error(&error))?;
    Ok((decisions, commit))
}

fn log_lines(changes: &[Change], decisions: &[(i64, Decision)]) -> Vec<String> {
    let decided: HashMap<i64, Decision> = decisions.iter().copied().collect();
    changes
        .iter()
        .filter_map(|change| {
            let decision = decided.get(&change.id)?;
            let reason = change.reason.replace('\n', " ");
            Some(format!("- {} {}: {reason}", label(*decision), change.path))
        })
        .collect()
}

/// Closes the batch's Inbox item and returns the ID of any new conflict item.
fn settle_inbox(
    tx: &Transaction<'_>,
    batch: &ledger::Batch,
    decisions: &[(i64, Decision)],
    now: i64,
) -> Result<Option<i64>, StoreError> {
    let conflicts: Vec<&str> = batch
        .changes
        .iter()
        .filter(|change| decisions.contains(&(change.id, Decision::Conflict)))
        .map(|change| change.path.as_str())
        .collect();
    let conflict = if conflicts.is_empty() {
        None
    } else {
        let title = format!("위키 묶음 #{} 충돌 {}건", batch.id, conflicts.len());
        let body = format!(
            "These pages changed after the proposal and were left as they are:\n{}",
            conflicts.join("\n")
        );
        let item = inbox::push(
            tx,
            &NewInbox {
                decision_id: None,
                kind: InboxKind::WikiConflict,
                title: &title,
                body: &body,
                ticket_id: None,
                job_id: None,
                agenda_id: None,
                message_id: None,
                bot: None,
            },
            now,
        )?;
        Some(item.id)
    };
    if let Some(id) = batch.inbox_id {
        let _item = inbox::done(tx, id, now)?;
    }
    Ok(conflict)
}

pub(super) fn reject_batch(
    server: &Server,
    request: &wire::BatchRejectParams,
) -> Result<Value, RpcError> {
    human_only(server, request.key.caller.terminal, "reject")?;
    let receipt = Receipt::for_user(wire::WIKI_BATCH_REJECT, &request.key, request)?;
    let wiki = server.wiki.open()?;
    #[cfg(not(unix))]
    let _guard = wiki;
    #[cfg(unix)]
    let shared = require_curator(&wiki)?;
    let mut touched = None;
    let mut rejected = false;
    let result = receipt.mutate(server, |tx| {
        let batch = ledger::batch(tx, request.id)?;
        ledger::reject(tx, request.id, now())?;
        rejected = true;
        if let Some(id) = batch.inbox_id {
            let _item = inbox::done(tx, id, now())?;
            touched = Some(id);
        }
        to_value(wire::BatchRejectResult {
            next: Some(
                "Its cited notes and sources will not be proposed again; the ones it meant to \
                 drop return to the next curation."
                    .into(),
            ),
        })
    })?;
    publish_inbox(server, touched.as_slice());
    if rejected {
        #[cfg(unix)]
        if let Some(shared) = &shared {
            publish_resolved(server, shared);
            curator_flow::clear_local_resolved(server, shared);
            drop(wiki);
            server.notify_shared_main();
            server.notify_local_host_ref();
        }
        server.runtime.publish_domain(DomainEvent::Wiki {
            kind: "rejected",
            batch: request.id,
        });
    }
    Ok(result)
}

#[cfg(unix)]
fn publish_resolved(server: &Server, shared: &SharedWiki) {
    let result = server.store.with(|store| {
        if let Err(error) = curator_flow::write_resolved(shared, store) {
            diagnostic(format_args!("cannot acknowledge wiki material: {error:?}"));
        }
        Ok(())
    });
    if let Err(error) = result {
        diagnostic(format_args!(
            "cannot access wiki material for acknowledgement: {error}"
        ));
    }
}
