//! Bot registry RPC handlers.

use std::io;

use krill_core::bots::registry::{self, Bot, BotPatch, BotRole, NewBot};
use krill_core::store::StoreError;
use krill_protocol::bots::{self as wire, BotResult};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::orch::{Receipt, now, read, reject, store_error};
use super::{Server, params, rpc_error};
use crate::bots::convert::{core_agent, core_role, wire_bot};
use crate::bots::home;

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::BOT_CREATE => create(server, &params(args)?),
        wire::BOT_LIST => list(server, &params(args)?),
        wire::BOT_SHOW => show(server, &params(args)?),
        wire::BOT_SET => set(server, &params(args)?),
        wire::BOT_ARCHIVE => archive(server, &params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn io_error(error: &io::Error) -> StoreError {
    reject(errors::COMMAND_FAILED, format!("bot home files: {error}"))
}

fn result(bot: Bot, next: &str) -> Result<Value, StoreError> {
    serde_json::to_value(BotResult {
        bot: wire_bot(bot),
        next: Some(next.into()),
    })
    .map_err(StoreError::from)
}

fn create(server: &Server, request: &wire::BotCreate) -> Result<Value, RpcError> {
    let root = home::bots_root().map_err(|error| store_error(io_error(&error)))?;
    Receipt::new(wire::BOT_CREATE, &request.key, request)?.mutate(server, |tx| {
        let role = request.role.map_or(BotRole::Member, core_role);
        let path = request
            .home
            .clone()
            .unwrap_or_else(|| root.join(&request.name));
        let env = request.env.as_deref();
        let bot = registry::create(
            tx,
            &NewBot {
                name: &request.name,
                display_name: request.display_name.as_deref().unwrap_or(&request.name),
                role,
                agent: core_agent(request.agent),
                model: request.model.as_deref(),
                home: &path,
                env,
            },
            now(),
        )?;
        write_home(&bot, request.soul.as_deref())?;
        if role == BotRole::Secretary {
            on_secretary_created(&bot);
        }
        result(bot, "Open its Home Chat with krill bot open.")
    })
}

/// Seam for the secretary's default scheduled jobs.
///
/// Task 12 adds the look-around and briefing jobs here; until then nothing is created.
fn on_secretary_created(_bot: &Bot) {}

fn write_home(bot: &Bot, soul: Option<&str>) -> Result<(), StoreError> {
    home::ensure_home(bot).map_err(|error| io_error(&error))?;
    if let Some(soul) = soul {
        home::write_soul(bot, soul).map_err(|error| io_error(&error))?;
    }
    home::write_instructions(bot).map_err(|error| io_error(&error))
}

fn list(server: &Server, request: &wire::BotList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let bots = registry::list(tx, request.include_archived)?;
        serde_json::to_value(wire::BotListResult {
            bots: bots.into_iter().map(wire_bot).collect(),
            next: Some("Show one with krill bot show NAME.".into()),
        })
        .map_err(StoreError::from)
    })
}

fn live(tx: &krill_core::store::Transaction<'_>, name: &str) -> Result<Bot, StoreError> {
    registry::get(tx, name)?
        .filter(|bot| bot.archived_at.is_none())
        .ok_or_else(|| reject(errors::BOT_NOT_FOUND, format!("bot {name} was not found")))
}

fn show(server: &Server, request: &wire::BotName) -> Result<Value, RpcError> {
    read(server, |tx| {
        let bot = registry::get(tx, &request.name)?.ok_or_else(|| {
            reject(
                errors::BOT_NOT_FOUND,
                format!("bot {} was not found", request.name),
            )
        })?;
        result(bot, "Change it with krill bot set NAME.")
    })
}

fn set(server: &Server, request: &wire::BotSet) -> Result<Value, RpcError> {
    Receipt::new(wire::BOT_SET, &request.key, request)?.mutate(server, |tx| {
        let _live = live(tx, &request.name)?;
        let bot = registry::update(
            tx,
            &request.name,
            &BotPatch {
                display_name: request.display_name.as_deref(),
                agent: request.agent.map(core_agent),
                model: request.model.as_deref(),
                env: request.env.as_deref(),
            },
        )?;
        write_home(&bot, request.soul.as_deref())?;
        result(bot, "Open its Home Chat with krill bot open.")
    })
}

fn archive(server: &Server, request: &wire::BotArchive) -> Result<Value, RpcError> {
    Receipt::new(wire::BOT_ARCHIVE, &request.key, request)?.mutate(server, |tx| {
        registry::archive(tx, &request.name, now())?;
        let bot = registry::get(tx, &request.name)?.ok_or_else(|| {
            reject(
                errors::BOT_NOT_FOUND,
                format!("bot {} was not found", request.name),
            )
        })?;
        result(bot, "Its home folder was kept.")
    })
}
