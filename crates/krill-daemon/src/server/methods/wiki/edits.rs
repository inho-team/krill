//! RPC handler for resolving a rejected edit to a replica.

use krill_protocol::{errors, rpc::RpcError, wiki::EditResolveParams};
use serde_json::Value;

use super::{ConnectionOrigin, Server, params};
use crate::server::{reject, store_error};

pub(super) fn resolve(
    server: &Server,
    _origin: &ConnectionOrigin,
    args: Value,
) -> Result<Value, RpcError> {
    let request: EditResolveParams = params(args)?;
    resolve_local(server, &request)
}

#[cfg(unix)]
fn resolve_local(server: &Server, request: &EditResolveParams) -> Result<Value, RpcError> {
    use crate::share::{curator_flow::SharedWiki, edits, outbox};
    if let Some(caller) = &request.caller
        && super::actor_of(server, crate::runtime::TermId(caller.terminal))?
            != krill_ai::bots::Party::Me
    {
        return Err(store_error(reject(
            errors::WIKI_FORBIDDEN,
            "replica edits are resolved by the user",
        )));
    }

    let id = outbox::positive_id(&request.id)
        .ok_or_else(|| store_error(reject(errors::INVALID_PARAMS, "invalid replica edit ID")))?;
    let guard = server.wiki.open()?;
    let shared = SharedWiki::for_wiki(&guard)?
        .ok_or_else(|| store_error(reject(errors::WIKI_SHARE_OFF, "wiki sharing is disabled")))?;
    edits::resolve(server, &shared, id, request.choice)?;
    Ok(serde_json::json!({}))
}

#[cfg(not(unix))]
fn resolve_local(_server: &Server, _request: &EditResolveParams) -> Result<Value, RpcError> {
    Err(store_error(reject(
        errors::WIKI_SHARE_OFF,
        "wiki sharing is disabled",
    )))
}
