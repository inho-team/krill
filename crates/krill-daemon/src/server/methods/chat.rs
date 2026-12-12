use std::sync::Arc;

use krill_ai::transcript::MAX_TEXT;
use krill_protocol::agent::{ChatReplyParams, ChatReplyResult};
use krill_protocol::api::{Empty, PROMPT_PENDING};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::{Runtime, RuntimeError, TermId};
use crate::server::deferred::ReplySink;

use super::{rpc_error, terminal::input_result, value};

pub(super) fn reply(
    runtime: &Runtime,
    sink: &Arc<ReplySink>,
    request: u64,
    params: &ChatReplyParams,
) -> Result<(Value, bool), RpcError> {
    if params.text.len() > MAX_TEXT
        || params
            .text
            .bytes()
            .any(|byte| matches!(byte, 0..=8 | 11..=31 | 127))
    {
        return Err(rpc_error(-32602, "invalid_params"));
    }
    let input = format!("\x1b[200~{}\x1b[201~\r", params.text);
    let id = TermId(params.id);
    if !params.confirm {
        return if runtime.chat_input(id, input.as_bytes())? {
            Ok((value(Empty {})?, false))
        } else {
            Err(rpc_error(PROMPT_PENDING, "prompt_pending"))
        };
    }
    let reply = sink
        .defer(request)
        .ok_or_else(|| rpc_error(-32006, errors::TERMINAL_INPUT_QUEUE_FULL))?;
    runtime.chat_input_confirmed(
        id,
        input.into_bytes(),
        Box::new(move |result| {
            reply.send(
                result
                    .map_err(|error| match error {
                        RuntimeError::Disconnected => {
                            rpc_error(-32007, errors::TERMINAL_INPUT_CLOSED)
                        }
                        other => RpcError::from(other),
                    })
                    .and_then(input_result)
                    .and_then(|_| value(ChatReplyResult { confirmed: true })),
            );
        }),
    );
    Ok((Value::Null, true))
}
