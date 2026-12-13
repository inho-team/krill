//! Curator status, handover, and takeover RPC handlers.

use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{Server, rpc_error};

pub(in crate::server::methods) fn call(
    _server: &Server,
    _approver: bool,
    _method: &str,
    _args: Value,
) -> Result<Value, RpcError> {
    Err(rpc_error(-32601, "method_not_found"))
}
