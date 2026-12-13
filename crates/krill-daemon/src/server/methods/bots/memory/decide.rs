//! Human review and ordered application of memory proposals.

use std::collections::{BTreeMap, BTreeSet};

use krill_ai::bots::memory::store::{Proposal, ProposalOp, ProposalStatus};
use krill_ai::bots::memory::{MemoryDoc, MemoryOp, store};
use krill_ai::bots::registry::{self, Bot};
use krill_ai::orch::messages::{self, Address, NewMessage};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::bots::{self as wire, WireDecision};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::super::super::orch::{Receipt, invalid, now, read, store_error};
use super::super::super::wiki::{Caller, caller_class};
use super::{Server, forbidden, params, to_value, wire_proposal, write_error};
use crate::bots::memory::{self, Changes, MemoryWriteError, Published, Snapshot};
use crate::runtime::TermId;

struct Review {
    proposal: Proposal,
    choice: WireDecision,
    conflict: Option<String>,
}

impl Review {
    fn status(&self) -> ProposalStatus {
        match self.choice {
            WireDecision::Approve if self.conflict.is_some() => ProposalStatus::Conflict,
            WireDecision::Approve => ProposalStatus::Approved,
            WireDecision::Reject => ProposalStatus::Rejected,
        }
    }
}

struct Batch {
    bots: BTreeMap<i64, Bot>,
    reviews: Vec<Review>,
}

/// Reviews proposals through the same connection and caller checks as wiki approval.
pub(in crate::server::methods) fn decide(
    server: &Server,
    approver: bool,
    args: Value,
) -> Result<Value, RpcError> {
    if !approver {
        return Err(forbidden("Krill 앱이나 페어링한 기기에서 승인하세요."));
    }
    let request: wire::MemoryDecide = params(args)?;
    if caller_class(server, TermId(request.key.caller.terminal))? != Caller::Human {
        return Err(forbidden(
            "메모리 제안은 사용자만 승인하거나 거절할 수 있습니다.",
        ));
    }
    let _lock = memory::lock(server);
    let receipt = Receipt::for_user(wire::BOT_MEMORY_DECIDE, &request.key, &request)?;
    if let Some(result) = receipt.peek(server)? {
        return Ok(result);
    }
    let mut batch = read_batch(server, &request.decisions)?;
    let now = now();
    let changes = prepare(server, &batch.bots, &mut batch.reviews, now)?;
    commit(server, &receipt, &batch, &changes, now)
}

fn read_batch(server: &Server, decisions: &[(i64, WireDecision)]) -> Result<Batch, RpcError> {
    read(server, |tx| {
        let mut pending: BTreeMap<_, _> = store::pending_proposals(tx, None)?
            .into_iter()
            .map(|proposal| (proposal.id, proposal))
            .collect();
        let mut reviews = Vec::with_capacity(decisions.len());
        let mut bot_ids = BTreeSet::new();
        for &(id, choice) in decisions {
            let proposal = pending.remove(&id).ok_or_else(|| {
                invalid(format!(
                    "대기 중인 {id}번 메모리 제안을 한 번만 지정하세요."
                ))
            })?;
            let _inserted = bot_ids.insert(proposal.bot_id);
            reviews.push(Review {
                proposal,
                choice,
                conflict: None,
            });
        }
        let bots: BTreeMap<_, _> = registry::list(tx, true)?
            .into_iter()
            .filter(|bot| bot_ids.contains(&bot.id))
            .map(|bot| (bot.id, bot))
            .collect();
        if bots.len() != bot_ids.len() {
            return Err(invalid("메모리 제안의 봇을 찾을 수 없습니다."));
        }
        Ok(Batch { bots, reviews })
    })
}

fn requested_op(proposal: &Proposal) -> Result<MemoryOp, StoreError> {
    let section = proposal.section;
    let malformed = || {
        invalid(format!(
            "저장된 {}번 메모리 제안의 내용이 잘못되었습니다.",
            proposal.id
        ))
    };
    let text = || proposal.text.clone().ok_or_else(malformed);
    if proposal.op == ProposalOp::Add {
        return Ok(MemoryOp::Add {
            section,
            text: text()?,
        });
    }
    let index = proposal
        .index
        .and_then(|index| usize::try_from(index).ok())
        .ok_or_else(malformed)?;
    let expected = proposal.target_text.clone().ok_or_else(malformed)?;
    match proposal.op {
        ProposalOp::Replace => Ok(MemoryOp::Replace {
            section,
            index,
            expected,
            text: text()?,
        }),
        _ => Ok(MemoryOp::Remove {
            section,
            index,
            expected,
        }),
    }
}

fn apply_reviewed(doc: &mut MemoryDoc, op: &MemoryOp) -> Result<(), String> {
    if let MemoryOp::Add { section, text } = op
        && doc.items(*section).contains(&text.as_str())
    {
        return Err("이미 같은 항목이 있습니다".into());
    }
    doc.apply(op).map_err(|error| error.to_string())
}

fn prepare<'a>(
    server: &Server,
    bots: &'a BTreeMap<i64, Bot>,
    reviews: &mut [Review],
    now: i64,
) -> Result<Vec<Changes<'a>>, RpcError> {
    let mut changes = Vec::new();
    for bot in bots.values() {
        let approved: Vec<_> = reviews
            .iter_mut()
            .filter(|review| {
                review.proposal.bot_id == bot.id && review.choice == WireDecision::Approve
            })
            .collect();
        if approved.is_empty() {
            continue;
        }
        let ops = approved
            .iter()
            .map(|review| requested_op(&review.proposal))
            .collect::<Result<Vec<_>, _>>()
            .map_err(store_error)?;
        let snapshot = Snapshot::read(bot).map_err(|error| write_error(error.into()))?;
        let (edit, results) =
            match memory::prepare_ops(&server.store, bot, snapshot, &ops, apply_reviewed, now) {
                Ok(prepared) => prepared,
                Err(MemoryWriteError::Broken(error)) => {
                    let reason = error.to_string();
                    for review in approved {
                        review.conflict = Some(reason.clone());
                    }
                    continue;
                }
                Err(error) => return Err(write_error(error)),
            };
        for (review, result) in approved.into_iter().zip(results) {
            review.conflict = result.err();
        }
        changes.push(edit);
    }
    Ok(changes)
}

fn commit(
    server: &Server,
    receipt: &Receipt,
    batch: &Batch,
    changes: &[Changes<'_>],
    now: i64,
) -> Result<Value, RpcError> {
    let mut published = Published::default();
    for change in changes {
        change.publish(&mut published).map_err(write_error)?;
    }
    let mut inbox = Vec::new();
    let result = receipt.mutate(server, |tx| {
        for change in changes {
            inbox.extend(change.finish(tx)?);
        }
        let result = write_reviews(tx, batch, now)?;
        inbox.extend(memory::sync_proposal_item(tx, now)?);
        to_value(result)
    })?;
    published.confirm();
    #[cfg(unix)]
    Changes::export_all(server, changes);
    memory::notify(server, inbox);
    Ok(result)
}

fn write_reviews(
    tx: &Transaction<'_>,
    batch: &Batch,
    now: i64,
) -> Result<wire::MemoryDecideResult, StoreError> {
    let mut proposals = Vec::with_capacity(batch.reviews.len());
    let mut notes = BTreeMap::<i64, Vec<String>>::new();
    for review in &batch.reviews {
        let decided = store::decide_proposal(
            tx,
            review.proposal.id,
            review.status(),
            review.conflict.as_deref(),
            now,
        )?;
        notes
            .entry(decided.bot_id)
            .or_default()
            .push(summary(&decided));
        proposals.push(wire_proposal(decided)?);
    }
    for (bot_id, notes) in notes {
        let bot = batch
            .bots
            .get(&bot_id)
            .ok_or_else(|| invalid("메모리 제안의 봇을 찾을 수 없습니다."))?;
        note(tx, bot, &notes.join("\n"), now)?;
    }
    Ok(wire::MemoryDecideResult { proposals })
}

fn summary(proposal: &Proposal) -> String {
    let id = proposal.id;
    let section = proposal.section.heading().trim_start_matches("# ");
    match proposal.status {
        ProposalStatus::Approved if proposal.op == ProposalOp::Remove => {
            let text = proposal.target_text.as_deref().unwrap_or_default();
            format!("제안 #{id}을 승인해 {section}에서 다음 항목을 삭제했습니다. {text}")
        }
        ProposalStatus::Approved => {
            let text = proposal.text.as_deref().unwrap_or_default();
            format!("제안 #{id}을 승인했습니다. {section}: {text}")
        }
        ProposalStatus::Rejected => format!("제안 #{id}을 거절했습니다."),
        ProposalStatus::Conflict => {
            let reason = proposal.reason.as_deref().unwrap_or_default();
            format!("제안 #{id}을 반영하지 못했습니다. {reason}")
        }
        ProposalStatus::Pending => format!("제안 #{id}은 승인 대기 중입니다."),
    }
}

fn note(tx: &Transaction<'_>, bot: &Bot, body: &str, now: i64) -> Result<(), StoreError> {
    let message = NewMessage {
        sender: Address::User,
        recipient: Address::Bot(bot.name.clone()),
        run_id: None,
        kind: "note",
        subject: "",
        body,
        thread: None,
        payload: None,
        hop: 0,
        wake: false,
    };
    messages::insert_pending(tx, &message, now).map(drop)
}
