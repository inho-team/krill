//! RPC handlers for reading and updating bot memory.

mod decide;
pub(in crate::server::methods) use decide::decide;

use krill_core::bots::memory::store::{NewProposal, Proposal, ProposalOp, ProposalStatus};
use krill_core::bots::memory::{MemoryDoc, MemoryError, MemoryOp, Section, store};
use krill_core::bots::registry::{self, Bot};
use krill_core::store::StoreError;
use krill_protocol::bots::{self as wire, WireOp, WireSection};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::super::orch::{Receipt, invalid, now, read, reject, store_error};
use super::super::wiki::{Caller, caller_class};
use super::super::{Server, params, rpc_error};
use crate::bots::memory::{self, Changes, MemoryWriteError, Published, Snapshot};
use crate::runtime::TermId;

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::BOT_MEMORY_SHOW => show(server, &params(args)?),
        wire::BOT_MEMORY_LOG => log(server, &params(args)?),
        wire::BOT_MEMORY_PROPOSE => propose(server, &params(args)?),
        wire::BOT_RECALL => {
            let args: wire::Recall = params(args)?;
            let _target = target(server, args.key.caller.terminal, args.bot.as_deref(), false)?;
            Err(rpc_error(-32601, "method_not_found"))
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn to_value(value: impl serde::Serialize) -> Result<Value, StoreError> {
    serde_json::to_value(value).map_err(StoreError::from)
}

fn forbidden(message: &str) -> RpcError {
    store_error(reject(wire::BOT_MEMORY_FORBIDDEN, message))
}

fn item_error(error: &MemoryError) -> RpcError {
    let code = if matches!(error, MemoryError::TooLong { .. }) {
        wire::BOT_MEMORY_TOO_LONG
    } else {
        errors::INVALID_PARAMS
    };
    store_error(reject(code, error.to_string()))
}

fn write_error(error: MemoryWriteError) -> RpcError {
    match error {
        MemoryWriteError::Broken(error) => {
            store_error(reject(wire::BOT_MEMORY_BROKEN, error.to_string()))
        }
        MemoryWriteError::Item(error) => item_error(&error),
        MemoryWriteError::Io(error) => store_error(reject(
            errors::COMMAND_FAILED,
            format!("봇 메모리 파일을 처리할 수 없습니다. {error}"),
        )),
        MemoryWriteError::Db(error) => store_error(error),
    }
}

fn target(
    server: &Server,
    terminal: u32,
    selected: Option<&str>,
    write: bool,
) -> Result<(Caller, Bot), RpcError> {
    let caller = caller_class(server, TermId(terminal))?;
    let name = match &caller {
        Caller::Bot(me) if selected.is_none_or(|selected| selected == me) => me,
        Caller::Bot(_) => return Err(forbidden("다른 봇의 메모리에는 접근할 수 없습니다.")),
        Caller::OtherAgent if write => {
            return Err(forbidden("일반 에이전트는 봇 메모리를 바꿀 수 없습니다."));
        }
        Caller::Human | Caller::OtherAgent => {
            selected.ok_or_else(|| store_error(invalid("봇 이름을 지정하세요.")))?
        }
    };
    let bot = read(server, |tx| {
        registry::get(tx, name)?
            .filter(|bot| !write || bot.archived_at.is_none())
            .ok_or_else(|| {
                reject(
                    errors::BOT_NOT_FOUND,
                    format!("봇 {name}을 찾을 수 없습니다."),
                )
            })
    })?;
    Ok((caller, bot))
}

fn show(server: &Server, request: &wire::MemoryShow) -> Result<Value, RpcError> {
    let (_, bot) = target(
        server,
        request.key.caller.terminal,
        request.bot.as_deref(),
        false,
    )?;
    let _lock = memory::lock(server);
    let snapshot = Snapshot::read(&bot).map_err(|error| write_error(error.into()))?;
    let text = snapshot.text().map_err(|error| write_error(error.into()))?;
    let broken = krill_core::bots::memory::parse(text)
        .err()
        .map(|error| error.to_string());
    let pending = read(server, |tx| {
        store::pending_proposals(tx, Some(bot.id))?
            .into_iter()
            .map(wire_proposal)
            .collect()
    })?;
    to_value(wire::MemoryShowResult {
        bot: bot.name,
        text: text.to_owned(),
        pending,
        broken,
    })
    .map_err(store_error)
}

fn log(server: &Server, request: &wire::MemoryLog) -> Result<Value, RpcError> {
    let (_, bot) = target(
        server,
        request.key.caller.terminal,
        request.bot.as_deref(),
        true,
    )?;
    let _lock = memory::lock(server);
    let receipt = Receipt::for_user(wire::BOT_MEMORY_LOG, &request.key, request)?;
    if let Some(result) = receipt.peek(server)? {
        return Ok(result);
    }
    let (changes, result) = memory::prepare_log(
        &server.store,
        &bot,
        &memory::stamp(),
        &request.text,
        false,
        now(),
    )
    .map_err(write_error)?;
    persist(
        server,
        &receipt,
        &changes,
        to_value(result).map_err(store_error)?,
    )
}

fn persist(
    server: &Server,
    receipt: &Receipt,
    changes: &Changes<'_>,
    result: Value,
) -> Result<Value, RpcError> {
    let mut published = Published::default();
    changes.publish(&mut published).map_err(write_error)?;
    let mut ids = Vec::new();
    let result = receipt.mutate(server, |tx| {
        ids = changes.finish(tx)?;
        Ok(result)
    })?;
    published.confirm();
    memory::notify(server, ids);
    Ok(result)
}

fn propose(server: &Server, request: &wire::MemoryPropose) -> Result<Value, RpcError> {
    let (caller, bot) = target(
        server,
        request.key.caller.terminal,
        request.bot.as_deref(),
        true,
    )?;
    let _lock = memory::lock(server);
    let receipt = Receipt::for_user(wire::BOT_MEMORY_PROPOSE, &request.key, request)?;
    if let Some(result) = receipt.peek(server)? {
        return Ok(result);
    }
    let snapshot = Snapshot::read(&bot).map_err(|error| write_error(error.into()))?;
    let mut doc = snapshot.parse().map_err(write_error)?;
    let op = requested_op(&doc, request)?;
    if caller == Caller::Human {
        let (changes, results) = memory::prepare_ops(&server.store, &bot, snapshot, &[op], now())
            .map_err(write_error)?;
        for result in results {
            result.map_err(|error| item_error(&error))?;
        }
        let result = to_value(wire::MemoryProposeResult {
            applied: true,
            proposal: None,
        })
        .map_err(store_error)?;
        return persist(server, &receipt, &changes, result);
    }
    doc.apply(&op).map_err(|error| item_error(&error))?;
    submit(server, &receipt, &new_proposal(bot.id, &op))
}

fn requested_op(doc: &MemoryDoc, request: &wire::MemoryPropose) -> Result<MemoryOp, RpcError> {
    let section = match request.section {
        WireSection::Pref => Section::Pref,
        WireSection::Process => Section::Process,
    };
    let text = || {
        request
            .text
            .clone()
            .ok_or_else(|| store_error(invalid("새 항목의 내용을 입력하세요.")))
    };
    if request.op == WireOp::Add && request.index.is_none() {
        return Ok(MemoryOp::Add {
            section,
            text: text()?,
        });
    }
    if request.op == WireOp::Add || (request.op == WireOp::Remove && request.text.is_some()) {
        return Err(store_error(invalid(
            "제안 종류에 맞는 항목 번호와 내용을 입력하세요.",
        )));
    }
    let index = request.index.unwrap_or(0) as usize;
    let expected = index
        .checked_sub(1)
        .and_then(|at| doc.items(section).get(at).copied())
        .ok_or_else(|| item_error(&MemoryError::NoSuchItem(index)))?
        .to_owned();
    match request.op {
        WireOp::Replace => Ok(MemoryOp::Replace {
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

fn new_proposal(bot_id: i64, op: &MemoryOp) -> NewProposal<'_> {
    let (section, op, index, target_text, text) = match op {
        MemoryOp::Add { section, text } => {
            (*section, ProposalOp::Add, None, None, Some(text.as_str()))
        }
        MemoryOp::Replace {
            section,
            index,
            expected,
            text,
        } => (
            *section,
            ProposalOp::Replace,
            i64::try_from(*index).ok(),
            Some(expected.as_str()),
            Some(text.as_str()),
        ),
        MemoryOp::Remove {
            section,
            index,
            expected,
        } => (
            *section,
            ProposalOp::Remove,
            i64::try_from(*index).ok(),
            Some(expected.as_str()),
            None,
        ),
    };
    NewProposal {
        bot_id,
        section,
        op,
        index,
        target_text,
        text,
    }
}

fn submit(server: &Server, receipt: &Receipt, new: &NewProposal<'_>) -> Result<Value, RpcError> {
    let now = now();
    let mut id = None;
    let result = receipt.mutate(server, |tx| {
        let proposal = wire_proposal(store::insert_proposal(tx, new, now)?)?;
        id = memory::sync_proposal_item(tx, now)?;
        to_value(wire::MemoryProposeResult {
            applied: false,
            proposal: Some(proposal),
        })
    })?;
    memory::notify(server, id.into_iter().collect());
    Ok(result)
}

fn wire_proposal(proposal: Proposal) -> Result<wire::WireProposal, StoreError> {
    let section = match proposal.section {
        Section::Pref => WireSection::Pref,
        Section::Process => WireSection::Process,
        Section::Log => return Err(invalid("작업 기록은 변경 제안의 대상이 될 수 없습니다.")),
    };
    let index = proposal
        .index
        .map(u32::try_from)
        .transpose()
        .map_err(|_| invalid("저장된 제안의 항목 번호가 잘못되었습니다."))?;
    let op = match proposal.op {
        ProposalOp::Add => WireOp::Add,
        ProposalOp::Replace => WireOp::Replace,
        ProposalOp::Remove => WireOp::Remove,
    };
    let status = match proposal.status {
        ProposalStatus::Pending => wire::WireProposalStatus::Pending,
        ProposalStatus::Approved => wire::WireProposalStatus::Approved,
        ProposalStatus::Rejected => wire::WireProposalStatus::Rejected,
        ProposalStatus::Conflict => wire::WireProposalStatus::Conflict,
    };
    Ok(wire::WireProposal {
        id: proposal.id,
        bot_id: proposal.bot_id,
        section,
        op,
        index,
        target_text: proposal.target_text,
        text: proposal.text,
        status,
        reason: proposal.reason,
        created_at: proposal.created_at,
        decided_at: proposal.decided_at,
    })
}
