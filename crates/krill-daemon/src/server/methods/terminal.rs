use std::collections::BTreeSet;
use std::sync::Arc;
use std::time::{Duration, Instant};

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use krill_core::status::AgentState;
use krill_core::text::{Lines, latest_stream_cursor, read_lines};
use krill_ide::screen;
use krill_protocol::api::{
    DEFAULT_TERM_WAIT_TIMEOUT_MS, Empty, SendParams, TermReadParams, TermReadResult,
    TermReadSource, TermWaitParams, TermWaitResult, WaitFor,
};
use krill_protocol::errors;
use krill_protocol::holder::InputResult;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::{Runtime, RuntimeError, TermId, TermInfo, TermState};
use crate::server::deferred::ReplySink;

use super::{Server, rpc_error, term_info, value};

pub(super) fn retire(server: &Server, ids: &BTreeSet<u32>, signal: i32) -> BTreeSet<u32> {
    let runtime = &server.runtime;
    for &id in ids {
        if !exited_or_missing(runtime, TermId(id)) {
            drop(runtime.signal(TermId(id), signal));
        }
    }
    let deadline = Instant::now() + Duration::from_secs(2);
    ids.iter()
        .copied()
        .filter(|&id| {
            let term = TermId(id);
            if !exited_or_missing(runtime, term) {
                let remaining = deadline.saturating_duration_since(Instant::now());
                drop(runtime.wait_terminal(term, remaining, |info| {
                    matches!(info.state, TermState::Exited(_))
                }));
            }
            match runtime.remove_exited(term) {
                Ok(()) | Err(RuntimeError::UnknownTerminal(_)) => {
                    server.browser.terminal_removed(id);
                    true
                }
                Err(_) => false,
            }
        })
        .collect()
}

fn exited_or_missing(runtime: &Runtime, id: TermId) -> bool {
    match runtime.terminal(id) {
        Ok(info) => matches!(info.state, TermState::Exited(_)),
        Err(RuntimeError::UnknownTerminal(_)) => true,
        Err(_) => false,
    }
}

pub(super) fn send_confirmed(
    runtime: &Runtime,
    sink: &Arc<ReplySink>,
    request: u64,
    params: SendParams,
) -> Result<(), RpcError> {
    let bytes = STANDARD
        .decode(params.bytes_b64)
        .map_err(|error| rpc_error(-32602, error.to_string()))?;
    let reply = if matches!(bytes.as_slice(), [1..=31 | 127]) {
        sink.defer_control(request)
    } else {
        sink.defer(request)
    }
    .ok_or_else(|| rpc_error(-32006, errors::TERMINAL_INPUT_QUEUE_FULL))?;
    runtime.input_confirmed(
        TermId(params.id),
        bytes,
        Box::new(move |result| {
            let result = result.map_err(RpcError::from).and_then(input_result);
            reply.send(result);
        }),
    );
    Ok(())
}

pub(super) fn input_result(result: InputResult) -> Result<Value, RpcError> {
    match result {
        InputResult::Accepted => value(Empty {}),
        InputResult::QueueFull => Err(rpc_error(-32006, errors::TERMINAL_INPUT_QUEUE_FULL)),
        InputResult::Closed => Err(rpc_error(-32007, errors::TERMINAL_INPUT_CLOSED)),
        InputResult::WriteFailed { written } => Err(RpcError {
            code: -32008,
            message: errors::TERMINAL_INPUT_WRITE_FAILED.into(),
            data: Some(serde_json::json!({"written": written})),
        }),
    }
}

pub(super) fn read(runtime: &Runtime, params: TermReadParams) -> Result<Value, RpcError> {
    let (info, tail) = runtime.output_snapshot(TermId(params.id))?;
    let limit = params.limit.unwrap_or(120).min(2_000) as usize;
    let (source, page) = if let Some(start) = params.cursor {
        let offset = usize::try_from(start.saturating_sub(tail.start)).unwrap_or(usize::MAX);
        (
            TermReadSource::Stream,
            read_lines(&tail.bytes, offset, limit),
        )
    } else {
        let rendered =
            screen::replay(&tail.bytes, info.rows, info.cols, limit).ok_or_else(|| {
                RpcError::with_next(
                    -32602,
                    errors::INVALID_PARAMS,
                    "Read the output with --cursor instead; the screen is too large to replay.",
                )
            })?;
        (
            TermReadSource::Screen,
            Lines {
                lines: rendered.lines,
                next: latest_stream_cursor(&tail.bytes),
                limited: rendered.limited,
            },
        )
    };
    value(TermReadResult {
        state: term_info(info).state,
        source,
        lines: page.lines,
        next_cursor: tail.start + page.next as u64,
        oldest_cursor: tail.start,
        truncated: params.cursor.is_some_and(|start| start < tail.start),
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
