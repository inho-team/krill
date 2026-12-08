use krill_core::text::read_lines;
use krill_protocol::api::{TermReadParams, TermReadResult};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::{Runtime, TermId};

use super::{term_info, value};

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
