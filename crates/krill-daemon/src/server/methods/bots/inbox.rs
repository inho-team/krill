//! User Inbox and notify RPC handlers.

use krill_ai::bots::inbox::{self, InboxItem, InboxKind, NewInbox};
use krill_ai::bots::jobs;
use krill_ai::bots::registry::{self, BotRole};
use krill_ai::orch::messages::{self, Address, NewMessage};
use krill_ai::wiki::ledger::{self, BatchStatus};
use krill_core::store::{StoreError, Transaction, kv};
use krill_protocol::bots::{self as wire, InboxListResult, InboxResult};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{deliver, live};
use crate::bots::convert::{inbox_edit_key, wire_inbox_item};
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::Server;
use crate::server::methods::orch::{Receipt, now, read, reject};
use crate::server::methods::{params, rpc_error};

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::INBOX_LIST => list(server, &params(args)?),
        wire::INBOX_SHOW => show(server, &params(args)?),
        wire::INBOX_DONE => done(server, &params(args)?),
        wire::INBOX_RESEND => resend(server, &params(args)?),
        wire::NOTIFY => notify(server, &params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn result(
    tx: &Transaction<'_>,
    item: InboxItem,
    wiki_batch: Option<i64>,
    next: &str,
) -> Result<Value, StoreError> {
    serde_json::to_value(InboxResult {
        item: inbox_wire(tx, item, wiki_batch)?,
        next: Some(next.into()),
    })
    .map_err(StoreError::from)
}

fn inbox_wire(
    tx: &Transaction<'_>,
    item: InboxItem,
    batch: Option<i64>,
) -> Result<wire::WireInboxItem, StoreError> {
    let edit_id = if item.kind == InboxKind::WikiConflict {
        kv::get(tx, &inbox_edit_key(item.id))?
    } else {
        None
    };
    Ok(wire_inbox_item(item, batch, edit_id))
}

fn missing(id: i64) -> StoreError {
    reject(
        errors::INBOX_NOT_FOUND,
        format!("inbox item {id} was not found"),
    )
}

fn published(
    server: &Server,
    id: i64,
    outcome: Result<Value, RpcError>,
) -> Result<Value, RpcError> {
    if outcome.is_ok() {
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
    outcome
}

fn list(server: &Server, request: &wire::InboxList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let items = inbox::list(tx, request.include_done)?;
        let wiki_items: Vec<_> = items
            .iter()
            .filter(|item| item.kind == InboxKind::WikiBatch)
            .map(|item| item.id)
            .collect();
        let batches = ledger::batches_by_inbox(tx, &wiki_items)?;
        serde_json::to_value(InboxListResult {
            items: items
                .into_iter()
                .map(|item| {
                    let batch = batches.get(&item.id).copied();
                    inbox_wire(tx, item, batch)
                })
                .collect::<Result<_, _>>()?,
            next: Some("Show one with krill inbox show ID.".into()),
        })
        .map_err(StoreError::from)
    })
}

/// Returns the wiki batch a `wiki_batch` item announced, with its status.
fn announced_batch(
    tx: &Transaction<'_>,
    item: &InboxItem,
) -> Result<Option<(i64, BatchStatus)>, StoreError> {
    if item.kind != InboxKind::WikiBatch {
        return Ok(None);
    }
    ledger::batch_by_inbox(tx, item.id)
}

fn show(server: &Server, request: &wire::InboxId) -> Result<Value, RpcError> {
    read(server, |tx| {
        let item = inbox::get(tx, request.id)?.ok_or_else(|| missing(request.id))?;
        let batch = announced_batch(tx, &item)?;
        let next = match batch {
            Some((batch, BatchStatus::Pending)) => format!(
                "Review it with krill wiki batch show {batch}, \
                 then apply or reject it in the app or on a paired device."
            ),
            Some((batch, _)) => format!("See the outcome with krill wiki batch show {batch}."),
            None => "Dismiss it with krill inbox done ID.".into(),
        };
        result(tx, item, batch.map(|(id, _)| id), &next)
    })
}

fn done(server: &Server, request: &wire::InboxId) -> Result<Value, RpcError> {
    let outcome =
        Receipt::for_user(wire::INBOX_DONE, &request.key, request)?.mutate(server, |tx| {
            let item = inbox::get(tx, request.id)?.ok_or_else(|| missing(request.id))?;
            let batch = announced_batch(tx, &item)?;
            // Dismissing the item would hide a batch that still blocks the next curation.
            if let Some((batch, BatchStatus::Pending)) = batch {
                return Err(reject(
                    errors::WIKI_BATCH_PENDING,
                    format!(
                        "승인을 기다리는 위키 묶음 #{batch}입니다. \
                         앱이나 기기에서 적용하거나 거절하세요"
                    ),
                ));
            }
            result(
                tx,
                inbox::done(tx, request.id, now())?,
                batch.map(|(id, _)| id),
                "List the rest with krill inbox list.",
            )
        });
    published(server, request.id, outcome)
}

/// Re-sends the message a hop-limit refusal stopped, as a fresh chain from the user.
fn resend(server: &Server, request: &wire::InboxId) -> Result<Value, RpcError> {
    let mut target = None;
    let outcome =
        Receipt::for_user(wire::INBOX_RESEND, &request.key, request)?.mutate(server, |tx| {
            let item = inbox::get(tx, request.id)?.ok_or_else(|| missing(request.id))?;
            let bot = resendable(&item)?;
            let _live = live(tx, &bot)?;
            let message = NewMessage {
                sender: Address::User,
                recipient: Address::Bot(bot.clone()),
                run_id: None,
                kind: "note",
                subject: "",
                body: &item.body,
                thread: None,
                payload: None,
                hop: 0,
                wake: true,
            };
            let _sequence = messages::insert_pending(tx, &message, now())?;
            target = Some(bot);
            result(
                tx,
                inbox::done(tx, request.id, now())?,
                None,
                "The bot reads it in its Home Chat.",
            )
        });
    if let (Ok(_), Some(bot)) = (&outcome, &target)
        && let Err(error) = deliver(server, bot)
    {
        // The message is stored either way; it reaches the Home Chat once it starts.
        diagnostic(format_args!(
            "cannot start Home Chat of {bot}: {}",
            error.message
        ));
    }
    published(server, request.id, outcome)
}

/// Returns the recipient of a refused message, or rejects items that cannot be re-sent.
fn resendable(item: &InboxItem) -> Result<String, StoreError> {
    match (&item.kind, &item.bot) {
        (InboxKind::HopRefused, Some(bot)) => Ok(bot.clone()),
        _ => Err(reject(
            errors::INVALID_PARAMS,
            format!("inbox item {} is not a refused message", item.id),
        )),
    }
}

/// Names the bot and job behind a terminal allowed to notify the user.
///
/// Only the secretary's Home Chat and a terminal running a scheduled job qualify.
fn notifier(
    tx: &Transaction<'_>,
    terminal: u32,
) -> Result<Option<(String, Option<i64>)>, StoreError> {
    let terminal = i64::from(terminal);
    if let Some(bot) = registry::by_home_terminal(tx, terminal)? {
        return Ok((bot.role == BotRole::Secretary).then_some((bot.name, None)));
    }
    for (_run, job, run_terminal) in jobs::running(tx)? {
        if run_terminal == Some(terminal)
            && let Some(job) = jobs::get(tx, job)?
        {
            return Ok(Some((job.bot, Some(job.id))));
        }
    }
    Ok(None)
}

fn notify(server: &Server, request: &wire::Notify) -> Result<Value, RpcError> {
    let caller = request.key.caller.terminal;
    let mut pushed = 0;
    let outcome = Receipt::for_user(wire::NOTIFY, &request.key, request)?.mutate(server, |tx| {
        let Some((bot, job)) = notifier(tx, caller)? else {
            return Err(reject(
                errors::NOTIFY_FORBIDDEN,
                "only the secretary or a scheduled job may notify the user",
            ));
        };
        let item = inbox::push(
            tx,
            &NewInbox {
                decision_id: None,
                kind: InboxKind::Notify,
                title: &request.title,
                body: request.body.as_deref().unwrap_or_default(),
                ticket_id: request.ticket_id,
                job_id: job,
                agenda_id: None,
                message_id: None,
                bot: Some(&bot),
            },
            now(),
        )?;
        pushed = item.id;
        result(tx, item, None, "The user sees it in their Inbox.")
    })?;
    // A replayed request pushed nothing, so there is nothing to announce.
    if pushed != 0 {
        server.schedule_inbox(pushed);
        server
            .runtime
            .publish_domain(DomainEvent::Inbox { id: pushed });
    }
    Ok(outcome)
}
