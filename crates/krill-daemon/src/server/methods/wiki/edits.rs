//! RPC handler for resolving a rejected edit to a replica.

use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{ConnectionOrigin, Server, rpc_error};

pub(super) fn resolve(
    _server: &Server,
    _origin: &ConnectionOrigin,
    _args: Value,
) -> Result<Value, RpcError> {
    Err(rpc_error(-32601, "method_not_found"))
}
