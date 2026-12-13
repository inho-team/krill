//! Shared wiki status and migration RPC handlers.

use krill_protocol::rpc::RpcError;
use krill_protocol::wiki as wire;
use serde_json::Value;

use super::super::value;
use super::{ConnectionOrigin, Server, params, rpc_error};

#[cfg(unix)]
pub(super) fn call(
    server: &Server,
    origin: &ConnectionOrigin,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    use crate::share::migrate;
    match method {
        wire::WIKI_SHARE_STATUS => {
            let _: wire::ShareStatusParams = params(args)?;
            value(migrate::status(server)?)
        }
        wire::WIKI_SHARE_INIT => {
            let request: wire::ShareInitParams = params(args)?;
            require_human(server, origin, request.caller.as_ref())?;
            value(migrate::init(server)?)
        }
        wire::WIKI_SHARE_JOIN => {
            let request: wire::ShareJoinParams = params(args)?;
            require_human(server, origin, request.caller.as_ref())?;
            value(migrate::join(server, &request)?)
        }
        wire::WIKI_SHARE_LEAVE => {
            let request: wire::ShareLeaveParams = params(args)?;
            require_human(server, origin, request.caller.as_ref())?;
            value(migrate::leave(server)?)
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

#[cfg(unix)]
fn require_human(
    server: &Server,
    origin: &ConnectionOrigin,
    caller: Option<&krill_protocol::orch::Caller>,
) -> Result<(), RpcError> {
    use super::{Caller, caller_class, forbidden};
    use crate::runtime::TermId;
    if !matches!(origin, ConnectionOrigin::Local) {
        return Err(rpc_error(-32000, "local_only"));
    }
    if caller_class(server, TermId(caller.map_or(0, |caller| caller.terminal)))? != Caller::Human {
        return Err(forbidden("only a local human may change wiki sharing"));
    }
    Ok(())
}

#[cfg(not(unix))]
pub(super) fn call(
    _server: &Server,
    _origin: &ConnectionOrigin,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    if method == wire::WIKI_SHARE_STATUS {
        let _: wire::ShareStatusParams = params(args)?;
        return value(wire::ShareStatus::default());
    }
    Err(rpc_error(-32000, krill_protocol::errors::WIKI_SHARE_OFF))
}
