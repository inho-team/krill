//! Curator status, handover, and takeover RPC handlers.

use krill_protocol::{errors, rpc::RpcError};
use serde_json::Value;

use super::{Server, forbidden, reject, store_error};

#[cfg(unix)]
use krill_protocol::wiki::{
    CuratorHandoverParams, CuratorShowParams, CuratorTakeoverParams, WIKI_CURATOR_HANDOVER,
    WIKI_CURATOR_SHOW, WIKI_CURATOR_TAKEOVER,
};

#[cfg(unix)]
use super::{Caller, caller_class, params, rpc_error};
#[cfg(unix)]
use crate::server::methods::value;
#[cfg(unix)]
use crate::share::curator;

pub(in crate::server::methods) fn call(
    server: &Server,
    approver: bool,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    if !approver {
        return Err(forbidden(
            "curator operations require an approval connection",
        ));
    }
    #[cfg(unix)]
    return match method {
        WIKI_CURATOR_SHOW => {
            let _: CuratorShowParams = params(args)?;
            value(curator::show(server)?)
        }
        WIKI_CURATOR_HANDOVER => {
            let request: CuratorHandoverParams = params(args)?;
            require_person(server, request.caller.as_ref())?;
            value(curator::handover(
                server,
                &request.to,
                request.drop_pending,
            )?)
        }
        WIKI_CURATOR_TAKEOVER => {
            let request: CuratorTakeoverParams = params(args)?;
            require_person(server, request.caller.as_ref())?;
            value(curator::takeover(server, request.confirm)?)
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    };
    #[cfg(not(unix))]
    {
        drop((server, method, args));
        Err(store_error(reject(
            errors::WIKI_SHARE_OFF,
            "wiki sharing is disabled",
        )))
    }
}

#[cfg(unix)]
fn require_person(
    server: &Server,
    caller: Option<&krill_protocol::orch::Caller>,
) -> Result<(), RpcError> {
    if let Some(caller) = caller
        && !matches!(
            caller_class(server, crate::runtime::TermId(caller.terminal))?,
            Caller::Human
        )
    {
        return Err(store_error(reject(
            errors::WIKI_FORBIDDEN,
            "only the user may change the curator",
        )));
    }
    Ok(())
}
