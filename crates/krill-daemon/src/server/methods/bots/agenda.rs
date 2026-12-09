//! Agenda RPC handlers.

use krill_core::bots::agenda::{self, AGENDA_NOT_FOUND, AgendaKind, AgendaPatch, NewAgenda};
use krill_core::store::StoreError;
use krill_protocol::bots::{self as wire, AgendaListResult, AgendaResult, Empty, Patch};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::tickets::actor_of;
use crate::bots::convert::{core_agenda_kind, wire_agenda_item};
use crate::runtime::TermId;
use crate::server::Server;
use crate::server::methods::orch::{Receipt, now, read, reject};
use crate::server::methods::{params, rpc_error};

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::AGENDA_ADD => add(server, &params(args)?),
        wire::AGENDA_LIST => list(server, &params(args)?),
        wire::AGENDA_SHOW => show(server, &params(args)?),
        wire::AGENDA_UPDATE => update(server, &params(args)?),
        wire::AGENDA_RM => remove(server, &params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn result(item: agenda::AgendaItem, next: &str) -> Result<Value, StoreError> {
    serde_json::to_value(AgendaResult {
        item: wire_agenda_item(item),
        next: Some(next.into()),
    })
    .map_err(StoreError::from)
}

fn add(server: &Server, request: &wire::AgendaAdd) -> Result<Value, RpcError> {
    let actor = actor_of(server, TermId(request.key.caller.terminal))?;
    let outcome =
        Receipt::for_user(wire::AGENDA_ADD, &request.key, request)?.mutate(server, |tx| {
            let item = agenda::add(
                tx,
                &NewAgenda {
                    title: &request.title,
                    kind: request.kind.map_or(AgendaKind::Event, core_agenda_kind),
                    starts_at: request.starts_at,
                    ends_at: request.ends_at,
                    all_day: request.all_day,
                    reminders: &request.reminders,
                    ticket_id: request.ticket_id,
                    note: request.note.as_deref().unwrap_or_default(),
                    created_by: &actor,
                    source: "krill",
                },
                now(),
            )?;
            result(item, "Change it with krill agenda update ID.")
        });
    server.clock.rearm();
    outcome
}

fn list(server: &Server, request: &wire::AgendaList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let items = agenda::range(tx, request.from, request.to)?;
        serde_json::to_value(AgendaListResult {
            items: items.into_iter().map(wire_agenda_item).collect(),
            next: Some("Show one with krill agenda show ID.".into()),
        })
        .map_err(StoreError::from)
    })
}

fn show(server: &Server, request: &wire::AgendaId) -> Result<Value, RpcError> {
    read(server, |tx| {
        let item = agenda::get(tx, request.id)?.ok_or_else(|| {
            reject(
                AGENDA_NOT_FOUND,
                format!("agenda item {} was not found", request.id),
            )
        })?;
        result(item, "Change it with krill agenda update ID.")
    })
}

fn update(server: &Server, request: &wire::AgendaUpdate) -> Result<Value, RpcError> {
    let outcome =
        Receipt::for_user(wire::AGENDA_UPDATE, &request.key, request)?.mutate(server, |tx| {
            let patch = AgendaPatch {
                title: request.title.as_deref(),
                kind: request.kind.map(core_agenda_kind),
                starts_at: request.starts_at,
                ends_at: match request.ends_at {
                    Patch::Keep => None,
                    Patch::Clear => Some(None),
                    Patch::Set(at) => Some(Some(at)),
                },
                all_day: request.all_day,
                note: request.note.as_deref(),
                reminders: request.reminders.as_deref(),
            };
            result(
                agenda::update(tx, request.id, &patch, now())?,
                "Remove it with krill agenda rm ID.",
            )
        });
    server.clock.rearm();
    outcome
}

fn remove(server: &Server, request: &wire::AgendaRm) -> Result<Value, RpcError> {
    let outcome = Receipt::for_user(wire::AGENDA_RM, &request.key, request)?.mutate(server, |tx| {
        agenda::remove(tx, request.id)?;
        serde_json::to_value(Empty {
            next: Some("List the rest with krill agenda list.".into()),
        })
        .map_err(StoreError::from)
    });
    server.clock.rearm();
    outcome
}
