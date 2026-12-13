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
use krill_ai::wiki::batch_file::{BatchFile, parse_batch_file};
use krill_ai::wiki::index::log_entry;
use krill_ai::wiki::ledger::{self, BatchStatus, MaterialKind, NewBatch, NewChange};
use krill_ai::wiki::model::{Change, ChangeOp, Decision};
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
    let _wiki = server.wiki.open()?;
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
        let (id, item) = store_batch(tx, &bot, job, &file)?;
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
) -> Result<(i64, i64), StoreError> {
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
    let id = ledger::create_batch(tx, &Party::Bot(bot.to_owned()), &batch, now())?;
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
    }
}

pub(super) fn show(server: &Server, request: &wire::BatchShowParams) -> Result<Value, RpcError> {
    let wiki = server.wiki.open()?;
    let batch = read(server, |tx| ledger::batch(tx, request.id))?;
    let decided: HashMap<i64, Decision> = batch.decisions.iter().copied().collect();
    let changes = batch
        .changes
        .iter()
        .map(|change| {
            let current = readable(&wiki.root, &change.path)
                .ok()
                .and_then(|file| fs::read_to_string(file).ok());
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
                scope: wire::ChangeScope::Shared,
                host: None,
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

#[derive(Default)]
struct Counts {
    applied: u32,
    excluded: u32,
    conflict: u32,
}

impl Counts {
    fn of(decisions: &[(i64, Decision)]) -> Self {
        let mut counts = Self::default();
        for (_, decision) in decisions {
            let slot = match decision {
                Decision::Applied => &mut counts.applied,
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
    }
}

pub(super) fn apply(server: &Server, request: &wire::BatchApplyParams) -> Result<Value, RpcError> {
    human_only(server, request.key.caller.terminal, "apply")?;
    let receipt = Receipt::for_user(wire::WIKI_BATCH_APPLY, &request.key, request)?;
    let tz = server.jobs.config().timezone;
    let wiki = server.wiki.open()?;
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
    if let Some(path) = request
        .exclude
        .iter()
        .find(|path| !batch.changes.iter().any(|change| &change.path == *path))
    {
        return Err(store_error(invalid(format!(
            "wiki batch {} does not change {path}",
            batch.id
        ))));
    }
    let now = now();
    // Edits the user made by hand are committed first, so the snapshot below is `HEAD`.
    let _synced = wiki.sync_direct_edits(now, &tz)?;
    let mut paths: Vec<&str> = batch
        .changes
        .iter()
        .map(|change| change.path.as_str())
        .filter(|path| !request.exclude.iter().any(|excluded| excluded == path))
        .collect();
    paths.extend(["index.md", "log.md"]);
    let snapshot = Snapshot::take(&wiki.root, paths);
    let (decisions, commit) =
        match write_batch(&wiki.root, &batch, &request.exclude, &stamp(now, &tz)) {
            Ok(written) => written,
            Err(error) => {
                // Nothing was committed: put the working tree back and leave the batch pending.
                snapshot.restore();
                return Err(error);
            }
        };
    let counts = Counts::of(&decisions);
    let mut conflict_item = None;
    let result = receipt.mutate(server, |tx| {
        let status = ledger::settle(tx, batch.id, &decisions, commit.as_deref(), now)?;
        conflict_item = settle_inbox(tx, &batch, &decisions, now)?;
        to_value(wire::BatchApplyResult {
            status: wire_status(status),
            applied: counts.applied,
            excluded: counts.excluded,
            conflict: counts.conflict,
            dismissed: count(batch.dismissed.len()),
            commit: commit.clone(),
            next: (counts.conflict > 0).then(|| {
                "Conflicting notes return to the next curation; see the Inbox.".to_owned()
            }),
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
    if let Err(error) = server.wiki.index.with(|index| index.refresh(&wiki.root)) {
        diagnostic(format_args!("cannot refresh the wiki index: {error}"));
    }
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
) -> Result<(Decisions, Option<String>), RpcError> {
    let decisions = apply_changes(root, &batch.changes, exclude).map_err(wiki_error)?;
    let counts = Counts::of(&decisions);
    let mut heading = format!(
        "batch #{} · 적용 {}, 제외 {}, 충돌 {}",
        batch.id, counts.applied, counts.excluded, counts.conflict
    );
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
    let _wiki = server.wiki.open()?;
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
        server.runtime.publish_domain(DomainEvent::Wiki {
            kind: "rejected",
            batch: request.id,
        });
    }
    Ok(result)
}
