use std::time::Duration;

use krill_core::status::AgentState;
use krill_core::text::read_lines;
use krill_protocol::api::{
    DEFAULT_TERM_WAIT_TIMEOUT_MS, TermReadParams, TermReadResult, TermWaitParams, TermWaitResult,
    WaitFor,
};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::{Runtime, TermId, TermInfo, TermState};

use super::{rpc_error, term_info, value};

pub(super) fn read(runtime: &Runtime, params: TermReadParams) -> Result<Value, RpcError> {
    let (info, tail) = runtime.output_snapshot(TermId(params.id))?;
    let start = params.cursor.unwrap_or(tail.start);
    let offset = usize::try_from(start.saturating_sub(tail.start)).unwrap_or(usize::MAX);
    let limit = params.limit.unwrap_or(120).min(2_000) as usize;
    let page = read_lines(&tail.bytes, offset, limit);
    value(TermReadResult {
        state: term_info(info).state,
        lines: page.lines,
        next_cursor: tail.start + page.next as u64,
        oldest_cursor: tail.start,
        truncated: start < tail.start,
        limited: page.limited,
    })
}

pub(super) fn wait(runtime: &Runtime, params: TermWaitParams) -> Result<Value, RpcError> {
    let timeout = Duration::from_millis(params.timeout_ms.unwrap_or(DEFAULT_TERM_WAIT_TIMEOUT_MS));
    let target = params.r#for;
    let info = runtime
        .wait_terminal(TermId(params.id), timeout, |info| {
            satisfied(target, info)
                || (target == WaitFor::Idle && info.status == Some(AgentState::Blocked))
        })?
        .ok_or_else(|| rpc_error(-32003, errors::TIMEOUT))?;
    let satisfied = satisfied(target, &info);
    let info = term_info(info);
    value(TermWaitResult {
        satisfied,
        state: info.state,
        agent: info.status,
        exit_code: info.exit_code,
    })
}

fn satisfied(target: WaitFor, info: &TermInfo) -> bool {
    match target {
        WaitFor::Exit => matches!(info.state, TermState::Exited(_)),
        WaitFor::Idle => matches!(info.status, Some(AgentState::Idle | AgentState::Done)),
    }
}
