//! Shared wiki status and migration RPC handlers.

use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{ConnectionOrigin, Server, rpc_error};

pub(super) fn call(
    _server: &Server,
    _origin: &ConnectionOrigin,
    _method: &str,
    _args: Value,
) -> Result<Value, RpcError> {
    Err(rpc_error(-32601, "method_not_found"))
}
