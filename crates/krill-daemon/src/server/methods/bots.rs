//! Bot registry RPC handlers.

use std::io;

mod agenda;
mod inbox;
mod jobs;
pub(super) mod memory;
mod tickets;

pub(super) use tickets::actor_of;

use krill_ai::bots::inbox::{self as core_inbox, InboxKind, NewInbox};
use krill_ai::bots::jobs as core_jobs;
use krill_ai::bots::registry::{self, Bot, BotPatch, BotRole, NewBot};
use krill_ai::bots::{Party, hop};
use krill_ai::orch::messages::{self, Address, NewMessage};
use krill_core::store::StoreError;
use krill_protocol::bots::{self as wire, BotResult, BotSendResult};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::orch::{Receipt, now, read, reject, store_error};
use super::{Server, params, rpc_error};
use crate::bots::convert::{core_agent, core_role, wire_bot};
use crate::bots::{home, home_chat, look_around};
use crate::platform::TERMINATE_SIGNAL;
use crate::runtime::{DomainEvent, TermId, diagnostic};
use crate::wiki::curate;

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::BOT_CREATE => create(server, &params(args)?),
        wire::BOT_LIST => list(server, &params(args)?),
        wire::BOT_SHOW => show(server, &params(args)?),
        wire::BOT_SET => set(server, &params(args)?),
        wire::BOT_ARCHIVE => archive(server, &params(args)?),
        wire::BOT_OPEN => open(server, &params(args)?),
        wire::BOT_SEND => send(server, &params(args)?),
        method if method.starts_with("bots.ticket_") => tickets::call(server, method, args),
        method if method.starts_with("bots.agenda_") => agenda::call(server, method, args),
        method if method.starts_with("bots.job_") => jobs::call(server, method, args),
        wire::NOTIFY => inbox::call(server, method, args),
        method if method.starts_with("bots.inbox_") => inbox::call(server, method, args),
        method if method.starts_with("bots.memory_") => memory::call(server, method, args),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

/// Saves reported sessions only for terminals already assigned to a bot.
pub(super) fn persist_reported_session(server: &Server, terminal: TermId) {
    let id = i64::from(terminal.0);
    let bindings = server.store.with(|store| {
        store.tx(|tx| {
            let home = registry::by_home_terminal(tx, id)?.is_some();
            let job = core_jobs::running(tx)?
                .into_iter()
                .any(|(_, _, terminal)| terminal == Some(id));
            Ok((home, job))
        })
    });
    match bindings {
        Ok((home, job)) => {
            if home {
                let _changed = home_chat::persist_session(server, terminal);
            }
            if job {
                crate::bots::jobs::persist_session(server, terminal);
            }
        }
        Err(error) => diagnostic(format_args!(
            "cannot check bot session bindings for terminal {id}: {error}"
        )),
    }
}

/// Names the bot a caller terminal speaks for: its Home Chat or a running job session.
///
/// Terminal `0` and any other terminal speak for no bot.
fn caller_bot(
    tx: &krill_core::store::Transaction<'_>,
    caller: u32,
) -> Result<Option<String>, StoreError> {
    if caller == 0 {
        return Ok(None);
    }
    let terminal = i64::from(caller);
    if let Some(bot) = registry::by_home_terminal(tx, terminal)? {
        return Ok(Some(bot.name));
    }
    for (_run, job, run_terminal) in core_jobs::running(tx)? {
        if run_terminal == Some(terminal)
            && let Some(job) = core_jobs::get(tx, job)?
        {
            return Ok(Some(job.bot));
        }
    }
    Ok(None)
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
    let timezone = server.jobs.config().timezone;
    let outcome =
        Receipt::for_user(wire::BOT_CREATE, &request.key, request)?.mutate(server, |tx| {
            let role = request.role.map_or(BotRole::Member, core_role);
            // The daemon alone decides the home path; clients never supply one.
            let path = root.join(&request.name);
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
            // Deliberately inside the transaction: a failed write rolls the row back, and every
            // file step is idempotent, so a retry with the same request converges.
            write_home(&bot, request.soul.as_deref())?;
            if role == BotRole::Secretary {
                for job in look_around::default_jobs(&bot.name) {
                    let _job = core_jobs::create(tx, &job, now(), &timezone)?;
                }
                curate::mark_seeded(tx)?;
            }
            result(bot, "Open its Home Chat with krill bot open.")
        });
    if outcome.is_ok() && request.role.map(core_role) == Some(BotRole::Secretary) {
        server.clock.rearm();
        #[cfg(unix)]
        crate::share::host_ref::refresh_facts(server);
    }
    published(server, request.name.as_str(), outcome)
}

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
    // The snapshot must come from the person's shell: a bot's Home Chat or a scheduled job
    // session carries an agent's environment, which would replace the one launches rely on.
    // Such callers keep their other changes; only the environment is dropped.
    let agent_session = matches!(
        actor_of(server, TermId(request.key.caller.terminal))?,
        Party::Bot(_)
    );
    let env = request.env.as_deref().filter(|_| !agent_session);
    let outcome = Receipt::for_user(wire::BOT_SET, &request.key, request)?.mutate(server, |tx| {
        let _live = live(tx, &request.name)?;
        let bot = registry::update(
            tx,
            &request.name,
            &BotPatch {
                display_name: request.display_name.as_deref(),
                agent: request.agent.map(core_agent),
                model: request.model.as_deref(),
                env,
            },
        )?;
        // Deliberately inside the transaction: a failed write rolls the row back, and every
        // file step is idempotent, so a retry with the same request converges.
        write_home(&bot, request.soul.as_deref())?;
        result(bot, "Open its Home Chat with krill bot open.")
    });
    published(server, request.name.as_str(), outcome)
}

fn archive(server: &Server, request: &wire::BotArchive) -> Result<Value, RpcError> {
    let mut home_terminal = None;
    let mut owned_jobs = Vec::new();
    let outcome =
        Receipt::for_user(wire::BOT_ARCHIVE, &request.key, request)?.mutate(server, |tx| {
            home_terminal = registry::get(tx, &request.name)?.and_then(|bot| bot.home_terminal);
            owned_jobs = core_jobs::list(tx, Some(&request.name))?
                .into_iter()
                .map(|job| job.id)
                .collect();
            registry::archive(tx, &request.name, now())?;
            let bot = registry::get(tx, &request.name)?.ok_or_else(|| {
                reject(
                    errors::BOT_NOT_FOUND,
                    format!("bot {} was not found", request.name),
                )
            })?;
            result(bot, "Its home folder was kept.")
        });
    if outcome.is_ok() {
        retire(server, &request.name, home_terminal, &owned_jobs);
        #[cfg(unix)]
        crate::share::host_ref::refresh_facts(server);
    }
    published(server, request.name.as_str(), outcome)
}

/// Ends what an archived bot left running: its Home Chat and its scheduled runs.
fn retire(server: &Server, name: &str, home_terminal: Option<i64>, jobs: &[i64]) {
    if let Some(id) = home_terminal.and_then(|id| u32::try_from(id).ok())
        && let Err(error) = server.runtime.signal(TermId(id), TERMINATE_SIGNAL)
    {
        diagnostic(format_args!(
            "cannot stop Home Chat {id} of archived bot {name}: {error}"
        ));
    }
    server.jobs.cancel_bot(server, jobs);
}

/// Starts the bot's Home Chat when needed and returns the bot with its terminal.
///
/// Opening is idempotent by nature, so it records no receipt: a replayed terminal id could
/// name a Home Chat that has since ended.
fn open(server: &Server, request: &wire::BotOpen) -> Result<Value, RpcError> {
    let _terminal = home_chat::ensure_home_chat(server, &request.name)?;
    read(server, |tx| {
        result(
            live(tx, &request.name)?,
            "Attach to it with krill attach ID.",
        )
    })
}

fn send(server: &Server, request: &wire::BotSend) -> Result<Value, RpcError> {
    let caller = request.key.caller.terminal;
    let mut created = false;
    let stored =
        Receipt::for_user(wire::BOT_SEND, &request.key, request)?.mutate(server, |tx| {
            let target = live(tx, &request.to)?;
            // An archived bot's leftover session must not fall back to speaking as the person.
            let sender = caller_bot(tx, caller)?
                .map(|name| live(tx, &name))
                .transpose()?;
            // Until bot-to-bot rules exist, an ordinary bot may only talk to the secretary.
            if sender
                .as_ref()
                .is_some_and(|bot| bot.role == BotRole::Member)
                && target.role != BotRole::Secretary
            {
                return Err(reject(
                    errors::BOT_SEND_FORBIDDEN,
                    format!("a bot may only message the secretary, not {}", target.name),
                ));
            }
            // A job session's terminal is no Home Chat, so it starts at hop 0 (R8).
            let hop = hop::next_hop(tx, (caller != 0).then_some(i64::from(caller)))?;
            if !hop::admit(hop) {
                created = true;
                return refuse(tx, request, hop);
            }
            // A terminal that speaks for no bot is the person, as for tickets (`actor_of`).
            let sender = sender.map_or(Address::User, |bot| Address::Bot(bot.name));
            let message = NewMessage {
                sender,
                recipient: Address::Bot(target.name),
                run_id: None,
                kind: "note",
                subject: "",
                body: &request.body,
                thread: None,
                payload: None,
                hop,
                wake: true,
            };
            let sequence = messages::insert_pending(tx, &message, now())?;
            sent(sequence, hop, None, "The bot reads it in its Home Chat.")
        })?;
    let mut outcome: BotSendResult =
        serde_json::from_value(stored).map_err(|error| store_error(StoreError::from(error)))?;
    if let Some(id) = outcome.inbox_id {
        if created {
            server.schedule_inbox(id);
        }
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    } else if let Err(error) = deliver(server, &request.to) {
        // The message is stored either way; it reaches the Home Chat once it starts.
        let detail = error
            .data
            .as_ref()
            .and_then(|data| data.get("detail"))
            .and_then(Value::as_str)
            .unwrap_or(&error.message);
        outcome.next = Some(format!(
            "Queued, but the Home Chat could not start: {detail}. \
             After fixing it, run krill bot open {}.",
            request.to
        ));
    }
    serde_json::to_value(outcome).map_err(|error| store_error(StoreError::from(error)))
}

/// Starts the recipient's Home Chat if needed and wakes it for the new message.
fn deliver(server: &Server, bot: &str) -> Result<(), RpcError> {
    let terminal = home_chat::ensure_home_chat(server, bot)?;
    let Ok(id) = u32::try_from(terminal) else {
        diagnostic(format_args!(
            "bot {bot} has an invalid Home Chat terminal {terminal}"
        ));
        return Ok(());
    };
    let _changed = home_chat::persist_session(server, TermId(id));
    if let Err(error) = server.wake.notify(TermId(id)) {
        diagnostic(format_args!("cannot wake terminal {id}: {error}"));
    }
    Ok(())
}

/// Records a message stopped by the hop limit in the user's Inbox.
fn refuse(
    tx: &krill_core::store::Transaction<'_>,
    request: &wire::BotSend,
    hop: u32,
) -> Result<Value, StoreError> {
    let title = format!("Message to bot {} stopped at hop {hop}", request.to);
    let item = core_inbox::push(
        tx,
        &NewInbox {
            decision_id: None,
            kind: InboxKind::HopRefused,
            title: &title,
            body: &request.body,
            ticket_id: None,
            job_id: None,
            agenda_id: None,
            message_id: None,
            bot: Some(&request.to),
        },
        now(),
    )?;
    sent(
        0,
        hop,
        Some(item.id),
        "Resend it with krill inbox resend ID.",
    )
}

fn sent(message_id: i64, hop: u32, inbox_id: Option<i64>, next: &str) -> Result<Value, StoreError> {
    serde_json::to_value(BotSendResult {
        message_id,
        hop,
        inbox_id,
        next: Some(next.into()),
    })
    .map_err(StoreError::from)
}

/// Publishes the bot change after its transaction has committed.
fn published(
    server: &Server,
    name: &str,
    outcome: Result<Value, RpcError>,
) -> Result<Value, RpcError> {
    if outcome.is_ok() {
        server
            .runtime
            .publish_domain(DomainEvent::Bot { name: name.into() });
    }
    outcome
}
