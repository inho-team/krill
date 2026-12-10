//! RPC entry points and document/event adapters for LSP.

#[cfg(not(unix))]
use krill_protocol::rpc::Request;

#[cfg(not(unix))]
use super::{CallContext, Reply, Server};

#[cfg(not(unix))]
pub(super) fn dispatch<'a>(
    _server: &'a Server,
    _context: &CallContext<'_>,
    _request: Request,
) -> Reply<'a> {
    Reply {
        result: Err(krill_protocol::rpc::RpcError {
            code: -32000,
            message: krill_protocol::errors::LSP_UNAVAILABLE.into(),
            data: Some(serde_json::json!({"reason": "unsupported_platform"})),
        }),
        channel: None,
        stop: false,
        deferred: false,
    }
}

#[cfg(unix)]
mod unix;

#[cfg(unix)]
pub(in crate::server) use unix::{create, dispatch};
