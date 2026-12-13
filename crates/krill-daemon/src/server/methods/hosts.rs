//! Host pairing and roster RPC handlers.

#[cfg(unix)]
use std::time::Duration;

#[cfg(unix)]
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_core::remote::hosts::Host;
#[cfg(unix)]
use krill_protocol::errors::{HOST_NOT_FOUND, HOST_OFFER_ROLE};
#[cfg(unix)]
use krill_protocol::hosts::{
    HOSTS_JOIN, HOSTS_OFFER, HOSTS_REMOVE, HostsJoinParams, HostsJoinResult, HostsOfferParams,
    HostsRemoveParams, HostsRemoveResult,
};
use krill_protocol::hosts::{
    HOSTS_LIST, HostSummary, HostsListParams, HostsListResult, ListenerState,
};
#[cfg(unix)]
use krill_protocol::orch::Caller as TerminalCaller;
#[cfg(unix)]
use krill_protocol::remote::{Intro, OfferRole, PairOffer};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

#[cfg(unix)]
use crate::remote::{host_name, now};
#[cfg(unix)]
use crate::runtime::{DomainEvent, TermId};
#[cfg(unix)]
use crate::share::dial::{HostTarget, connect};

use super::orch::store_error;
#[cfg(unix)]
use super::wiki;
use super::{ConnectionOrigin, Server, params, rpc_error, value};

#[cfg(unix)]
const JOIN_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(unix)]
const MAX_OFFER_URI_BYTES: usize = 1024;

#[cfg(unix)]
pub(super) fn call(
    server: &Server,
    origin: &ConnectionOrigin,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    if matches!(method, HOSTS_OFFER | HOSTS_JOIN) && !matches!(origin, ConnectionOrigin::Local) {
        return Err(rpc_error(-32000, "local_only"));
    }
    match method {
        HOSTS_OFFER => {
            let _: HostsOfferParams = params(args)?;
            value(server.remote.host_offer(&server.store)?)
        }
        HOSTS_JOIN => {
            let request: HostsJoinParams = params(args)?;
            human_only(server, request.caller.as_ref())?;
            value(join(server, &request.uri)?)
        }
        HOSTS_LIST => {
            let _: HostsListParams = params(args)?;
            value(list(server)?)
        }
        HOSTS_REMOVE => {
            let request: HostsRemoveParams = params(args)?;
            human_only(server, request.caller.as_ref())?;
            remove(server, &request.name)?;
            changed(server);
            value(HostsRemoveResult {})
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

#[cfg(unix)]
fn remove(server: &Server, name: &str) -> Result<(), RpcError> {
    use crate::share::curator_flow::{SharedWiki, may_share};

    if may_share()? {
        let wiki = server.wiki.open()?;
        if let Some(shared) = SharedWiki::for_wiki(&wiki)?
            && shared.is_curator()
            && shared
                .roster
                .hosts
                .iter()
                .any(|host| host.name == name && host.id != shared.local)
        {
            let active = server
                .store
                .with(|db| db.host_by_name(name))
                .map_err(store_error)?;
            shared.remove_from_roster(name)?;
            let result = if active.is_some() {
                server.remote.remove_host(&server.store, name)
            } else {
                Ok(())
            };
            drop(wiki);
            server.notify_shared_main();
            return result;
        }
    }
    server.remote.remove_host(&server.store, name)
}

#[cfg(unix)]
fn join(server: &Server, uri: &str) -> Result<HostsJoinResult, RpcError> {
    if uri.len() > MAX_OFFER_URI_BYTES {
        return Err(rpc_error(-32602, "invalid pairing URI length"));
    }
    let offer = PairOffer::parse(uri).map_err(|error| rpc_error(-32602, error.to_string()))?;
    if offer.role != OfferRole::Host {
        return Err(rpc_error(-32000, HOST_OFFER_ROLE));
    }
    let identity = server.remote.identity().map_err(io_error)?;
    if offer.daemon_key == identity.public {
        return Err(rpc_error(-32000, HOST_OFFER_ROLE));
    }
    server
        .store
        .with(|db| db.check_host_registration(&offer.daemon_key))
        .map_err(store_error)?;
    let target = HostTarget {
        key: offer.daemon_key,
        addresses: offer.addresses,
    };
    let intro = Intro::PairHost {
        secret: URL_SAFE_NO_PAD.encode(offer.secret),
        host_name: host_name(&identity.public),
        addresses: server.remote.host_addresses().map_err(io_error)?,
    };
    let channel = connect(&target, &identity, intro, JOIN_TIMEOUT).map_err(io_error)?;
    let host = Host {
        id: Host::id_for(&target.key),
        name: channel.peer_name().to_owned(),
        public_key: target.key,
        addresses: target.addresses,
        paired_at: now(),
        removed_at: None,
    };
    drop(channel);
    let host = server
        .store
        .with(|db| {
            db.upsert_host(&host)?;
            db.host_by_key(&host.public_key)
        })
        .map_err(store_error)?
        .ok_or_else(|| rpc_error(-32000, HOST_NOT_FOUND))?;
    changed(server);
    Ok(HostsJoinResult {
        host: summary(host),
    })
}

fn list(server: &Server) -> Result<HostsListResult, RpcError> {
    let local = local_summary(server)?;
    #[cfg(unix)]
    if let Some(hosts) = shared_roster(server, &local)? {
        return Ok(HostsListResult {
            self_id: local.id,
            hosts,
        });
    }
    let hosts = server.store.with(|db| db.hosts()).map_err(store_error)?;
    let self_id = local.id.clone();
    let peers = hosts
        .into_iter()
        .filter(|host| host.id != self_id)
        .map(summary);
    Ok(HostsListResult {
        hosts: std::iter::once(local).chain(peers).collect(),
        self_id,
    })
}

#[cfg(unix)]
fn shared_roster(
    server: &Server,
    local: &HostSummary,
) -> Result<Option<Vec<HostSummary>>, RpcError> {
    let Some(service) = server.share_service() else {
        return Ok(None);
    };
    let Some(mut members) = service.roster_view().map_err(io_error)? else {
        return Ok(None);
    };
    server
        .store
        .with(|db| {
            let known = db.hosts()?;
            for member in &mut members {
                if member.id == local.id {
                    member.listener = local.listener;
                } else {
                    let state = db.peer_sync(&member.id)?;
                    member.last_sync_at = state.last_ok_at;
                    member.unreachable_since = state.unreachable_since;
                    member.removed = known
                        .iter()
                        .any(|host| host.id == member.id && host.removed_at.is_some());
                }
            }
            Ok(())
        })
        .map_err(store_error)?;
    if let Some(index) = members.iter().position(|member| member.id == local.id) {
        members.rotate_left(index);
    }
    Ok(Some(members))
}

#[cfg(unix)]
fn local_summary(server: &Server) -> Result<HostSummary, RpcError> {
    let identity = server.remote.identity().map_err(io_error)?;
    let listener = if server.remote.listening() {
        ListenerState::Enabled
    } else {
        ListenerState::Disabled
    };
    Ok(local_host(
        Host::id_for(&identity.public),
        host_name(&identity.public),
        listener,
    ))
}

#[cfg(not(unix))]
fn local_summary(_server: &Server) -> Result<HostSummary, RpcError> {
    use krill_core::remote::hosts::clean_name;
    use krill_core::remote::load_or_create_identity;
    use krill_protocol::paths::SessionPaths;

    let paths = SessionPaths::resolve().map_err(|error| rpc_error(-32000, error.to_string()))?;
    let identity = load_or_create_identity(&paths.remote_identity()).map_err(io_error)?;
    let id = Host::id_for(&identity.public);
    let machine = std::env::var("COMPUTERNAME").unwrap_or_default();
    let name = machine
        .split('.')
        .next()
        .and_then(clean_name)
        .unwrap_or(&id)
        .to_owned();
    Ok(local_host(id, name, ListenerState::Disabled))
}

fn local_host(id: String, name: String, listener: ListenerState) -> HostSummary {
    HostSummary {
        id,
        name,
        curator: false,
        listener,
        last_sync_at: None,
        unreachable_since: None,
        removed: false,
    }
}

fn summary(host: Host) -> HostSummary {
    HostSummary {
        id: host.id,
        name: host.name,
        curator: false,
        listener: ListenerState::Unknown,
        last_sync_at: None,
        unreachable_since: None,
        removed: host.removed_at.is_some(),
    }
}

#[cfg(unix)]
fn human_only(server: &Server, caller: Option<&TerminalCaller>) -> Result<(), RpcError> {
    let terminal = TermId(caller.map_or(0, |caller| caller.terminal));
    if wiki::caller_class(server, terminal)? == wiki::Caller::Human {
        Ok(())
    } else {
        Err(rpc_error(-32000, "host_human_only"))
    }
}

#[cfg(unix)]
fn changed(server: &Server) {
    server.runtime.publish_domain(DomainEvent::HostsChanged);
}

fn io_error(error: impl std::fmt::Display) -> RpcError {
    rpc_error(-32000, error.to_string())
}

#[cfg(not(unix))]
pub(super) fn call(
    server: &Server,
    _origin: &ConnectionOrigin,
    method: &str,
    args: Value,
) -> Result<Value, RpcError> {
    if method != HOSTS_LIST {
        return Err(rpc_error(-32601, "method_not_found"));
    }
    let _: HostsListParams = params(args)?;
    value(list(server)?)
}
