//! Ticket RPC handlers and the wake fan-out that follows each change.

use std::fmt::Write as _;
use std::str::FromStr;

use krill_ai::bots::inbox::{self, InboxKind, NewInbox};
use krill_ai::bots::tickets::{
    self, Change, EventKind, NewTicket, Priority, TicketFilter, TicketPatch, WakeReason, WakeTarget,
};
use krill_ai::bots::{Party, hop, registry};
use krill_ai::orch::messages::{self, Address, NewMessage};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::bots::{self as wire, Patch, TicketResult};
use krill_protocol::orch::RequestKey;
use krill_protocol::rpc::RpcError;
use serde::Serialize;
use serde_json::{Value, json};

use super::deliver;
use crate::bots::convert::{core_priority, core_status, wire_ticket, wire_ticket_event};
use crate::bots::memory;
use crate::runtime::{DomainEvent, TermId, diagnostic};
use crate::server::Server;
use crate::server::methods::orch::{Receipt, now, read, reject};
use crate::server::methods::{params, rpc_error};

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::TICKET_CREATE => create(server, &params(args)?),
        wire::TICKET_LIST => list(server, &params(args)?),
        wire::TICKET_SHOW => show(server, &params(args)?),
        wire::TICKET_UPDATE => update(server, &params(args)?),
        wire::TICKET_ASSIGN => assign(server, &params(args)?),
        wire::TICKET_WATCH => watch(server, &params(args)?, true),
        wire::TICKET_UNWATCH => watch(server, &params(args)?, false),
        wire::TICKET_COMMENT => comment(server, &params(args)?),
        wire::TICKET_LINK_RUN => link_run(server, &params(args)?),
        wire::TICKET_CONFIRM => confirm(server, &params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

/// Names the party a terminal speaks for.
///
/// Terminal `0` is the person. A bot's Home Chat and a terminal running one of its scheduled
/// jobs speak for that bot; any other terminal stands for the person.
///
/// # Errors
///
/// Returns a store error when the lookup fails.
pub(crate) fn actor_of(server: &Server, caller: TermId) -> Result<Party, RpcError> {
    if caller.0 == 0 {
        return Ok(Party::Me);
    }
    read(server, |tx| {
        Ok(super::caller_bot(tx, caller.0)?.map_or(Party::Me, Party::Bot))
    })
}

fn party(text: &str) -> Result<Party, StoreError> {
    Party::from_str(text)
}

fn parties(texts: &[String]) -> Result<Vec<Party>, StoreError> {
    texts.iter().map(|text| party(text)).collect()
}

/// What a committed change leaves to do outside the transaction.
#[derive(Default)]
struct Fanout {
    ticket: i64,
    woken: Vec<String>,
    inbox: Vec<i64>,
    work_log: Option<(String, String)>,
}

fn reason_text(reason: WakeReason) -> &'static str {
    match reason {
        WakeReason::Assigned => "it was assigned to you",
        WakeReason::Comment => "a comment was added",
        WakeReason::Mentioned => "you were mentioned",
        WakeReason::Blocked => "it is blocked",
        WakeReason::Done => "it is done",
        WakeReason::HandedToMe => "it was handed to you",
    }
}

fn describe(change: &Change, lead: &str) -> String {
    let ticket = &change.ticket;
    let mut text = format!(
        "Ticket #{} \"{}\": {lead}.\nStatus: {}",
        ticket.id,
        ticket.title,
        ticket.status.as_str()
    );
    if let Some(reason) = &ticket.blocked_reason {
        let _written = write!(text, "\nBlocked because: {reason}");
    }
    if let Some(body) = change.event.body.as_deref().filter(|body| !body.is_empty()) {
        let _written = write!(text, "\nLatest: {body}");
    }
    let _written = write!(text, "\nRead it with krill ticket show {}.", ticket.id);
    text
}

fn sender(actor: &Party) -> Address {
    match actor {
        Party::Me => Address::User,
        Party::Bot(name) => Address::Bot(name.clone()),
    }
}

fn is_live(tx: &Transaction<'_>, name: &str) -> Result<bool, StoreError> {
    Ok(registry::get(tx, name)?.is_some_and(|bot| bot.archived_at.is_none()))
}

/// Everything the fan-out needs to store messages for one change.
struct Fan<'a> {
    change: &'a Change,
    actor: &'a Party,
    hop: u32,
}

impl Fan<'_> {
    fn store(
        &self,
        tx: &Transaction<'_>,
        name: &str,
        (lead, reason): (&str, &str),
        wake: bool,
    ) -> Result<(), StoreError> {
        let body = describe(self.change, lead);
        let payload = json!({"ticket": self.change.ticket.id, "reason": reason});
        let message = NewMessage {
            sender: sender(self.actor),
            recipient: Address::Bot(name.to_owned()),
            run_id: None,
            kind: "ticket",
            subject: &self.change.ticket.title,
            body: &body,
            thread: None,
            payload: Some(&payload),
            hop: self.hop,
            wake,
        };
        messages::insert_pending(tx, &message, now()).map(drop)
    }

    fn for_user(&self, tx: &Transaction<'_>, target: &WakeTarget) -> Result<i64, StoreError> {
        let ticket = &self.change.ticket;
        let kind = if target.reason == WakeReason::Blocked {
            InboxKind::TicketBlocked
        } else {
            InboxKind::TicketToMe
        };
        let title = format!("Ticket #{}: {}", ticket.id, ticket.title);
        let body = describe(self.change, reason_text(target.reason));
        Ok(inbox::push(
            tx,
            &NewInbox {
                decision_id: None,
                kind,
                title: &title,
                body: &body,
                ticket_id: Some(ticket.id),
                job_id: None,
                agenda_id: None,
                message_id: None,
                bot: None,
            },
            now(),
        )?
        .id)
    }

    fn refused(&self, tx: &Transaction<'_>, name: &str) -> Result<i64, StoreError> {
        let ticket = &self.change.ticket;
        let title = format!(
            "Ticket #{} wake of bot {name} stopped at hop {}",
            ticket.id, self.hop
        );
        let body = describe(self.change, "the bot was not woken");
        Ok(inbox::push(
            tx,
            &NewInbox {
                decision_id: None,
                kind: InboxKind::HopRefused,
                title: &title,
                body: &body,
                ticket_id: Some(ticket.id),
                job_id: None,
                agenda_id: None,
                message_id: None,
                bot: Some(name),
            },
            now(),
        )?
        .id)
    }
}

/// Stores the wake messages, quiet notes and Inbox items one change calls for.
fn fan_out(
    tx: &Transaction<'_>,
    change: &Change,
    actor: &Party,
    caller: u32,
) -> Result<Fanout, StoreError> {
    // A job session is not a Home Chat, so `next_hop` gives its changes hop 0: a scheduled run
    // is a fresh chain by design.
    let hop = hop::next_hop(tx, (caller != 0).then_some(i64::from(caller)))?;
    let fan = Fan { change, actor, hop };
    let admitted = hop::admit(hop);
    let mut out = Fanout {
        ticket: change.ticket.id,
        work_log: work_log(change),
        ..Fanout::default()
    };
    for target in &change.wake {
        match &target.who {
            Party::Me => {
                // Only a handover or a block reaches the user's Inbox in this phase.
                if matches!(target.reason, WakeReason::HandedToMe | WakeReason::Blocked) {
                    out.inbox.push(fan.for_user(tx, target)?);
                }
            }
            Party::Bot(name) if !is_live(tx, name)? => {}
            Party::Bot(name) if admitted => {
                let reason = serde_json::to_value(target.reason)?;
                let reason = reason.as_str().unwrap_or("wake");
                fan.store(tx, name, (reason_text(target.reason), reason), true)?;
                out.woken.push(name.clone());
            }
            Party::Bot(name) => out.inbox.push(fan.refused(tx, name)?),
        }
    }
    if admitted {
        quiet_notes(tx, &fan)?;
    }
    Ok(out)
}

fn work_log(change: &Change) -> Option<(String, String)> {
    if change.event.kind != EventKind::Status {
        return None;
    }
    let status = change.event.to.as_deref()?;
    let ticket = &change.ticket;
    let Some(Party::Bot(bot)) = &ticket.assignee else {
        return None;
    };
    let line = match (status, ticket.blocked_reason.as_deref()) {
        ("blocked", Some(reason)) => format!(
            "[ticket #{} blocked] {} — {reason}",
            ticket.id, ticket.title
        ),
        ("done" | "blocked", _) => format!("[ticket #{} {status}] {}", ticket.id, ticket.title),
        _ => return None,
    };
    Some((bot.clone(), line))
}

/// Leaves a note for watcher bots the change did not wake.
fn quiet_notes(tx: &Transaction<'_>, fan: &Fan<'_>) -> Result<(), StoreError> {
    for watcher in &fan.change.ticket.watchers {
        let Party::Bot(name) = watcher else { continue };
        let woken = fan.change.wake.iter().any(|target| target.who == *watcher);
        if woken || watcher == fan.actor || !is_live(tx, name)? {
            continue;
        }
        fan.store(tx, name, ("it changed", "watching"), false)?;
    }
    Ok(())
}

fn ticket_result(change: Change, next: &str) -> Result<Value, StoreError> {
    serde_json::to_value(TicketResult {
        ticket: wire_ticket(change.ticket),
        events: vec![wire_ticket_event(change.event)],
        next: Some(next.into()),
    })
    .map_err(StoreError::from)
}

/// Runs one ticket mutation with a receipt, then delivers its wakes and events.
fn mutate(
    server: &Server,
    method: &str,
    key: &RequestKey,
    request: &impl Serialize,
    op: impl FnOnce(&Transaction<'_>, &Party) -> Result<Change, StoreError>,
) -> Result<Value, RpcError> {
    let caller = key.caller.terminal;
    let actor = actor_of(server, TermId(caller))?;
    let mut fanout = None;
    let outcome = Receipt::for_user(method, key, request)?.mutate(server, |tx| {
        let change = op(tx, &actor)?;
        fanout = Some(fan_out(tx, &change, &actor, caller)?);
        ticket_result(change, "Follow it with krill ticket show ID.")
    })?;
    if let Some(done) = fanout {
        finish(server, done);
    }
    Ok(outcome)
}

/// Starts woken Home Chats and publishes events once the transaction has committed.
fn finish(server: &Server, done: Fanout) {
    if let Some((bot, line)) = done.work_log {
        memory::record_auto(server, &bot, &line);
    }
    for name in &done.woken {
        if let Err(error) = deliver(server, name) {
            // The message is stored either way; it reaches the Home Chat once it starts.
            diagnostic(format_args!(
                "cannot start Home Chat of {name}: {}",
                error.message
            ));
        }
    }
    server
        .runtime
        .publish_domain(DomainEvent::Ticket { id: done.ticket });
    for id in done.inbox {
        server.schedule_inbox(id);
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
}

fn create(server: &Server, request: &wire::TicketCreate) -> Result<Value, RpcError> {
    mutate(
        server,
        wire::TICKET_CREATE,
        &request.key,
        request,
        |tx, actor| {
            let assignee = request.assignee.as_deref().map(party).transpose()?;
            let watchers = parties(&request.watchers)?;
            tickets::create(
                tx,
                &NewTicket {
                    title: &request.title,
                    body: request.body.as_deref().unwrap_or_default(),
                    assignee: assignee.as_ref(),
                    due_at: request.due_at,
                    priority: request.priority.map_or(Priority::Normal, core_priority),
                    watchers: &watchers,
                },
                actor,
                now(),
            )
        },
    )
}

fn update(server: &Server, request: &wire::TicketUpdate) -> Result<Value, RpcError> {
    mutate(
        server,
        wire::TICKET_UPDATE,
        &request.key,
        request,
        |tx, actor| {
            let patch = TicketPatch {
                title: request.title.as_deref(),
                body: request.body.as_deref(),
                status: request.status.map(core_status),
                blocked_reason: request.blocked_reason.as_deref(),
                due_at: match request.due_at {
                    Patch::Keep => None,
                    Patch::Clear => Some(None),
                    Patch::Set(at) => Some(Some(at)),
                },
                priority: request.priority.map(core_priority),
            };
            tickets::update(tx, request.id, &patch, actor, now())
        },
    )
}

fn assign(server: &Server, request: &wire::TicketAssign) -> Result<Value, RpcError> {
    mutate(
        server,
        wire::TICKET_ASSIGN,
        &request.key,
        request,
        |tx, actor| {
            let to = request.assignee.as_deref().map(party).transpose()?;
            tickets::assign(tx, request.id, to.as_ref(), actor, now())
        },
    )
}

fn watch(server: &Server, request: &wire::TicketWatch, adding: bool) -> Result<Value, RpcError> {
    let method = if adding {
        wire::TICKET_WATCH
    } else {
        wire::TICKET_UNWATCH
    };
    mutate(server, method, &request.key, request, |tx, actor| {
        let who = request
            .party
            .as_deref()
            .map_or_else(|| Ok(actor.clone()), party)?;
        if adding {
            tickets::watch(tx, request.id, &who, actor, now())
        } else {
            tickets::unwatch(tx, request.id, &who, actor, now())
        }
    })
}

fn comment(server: &Server, request: &wire::TicketComment) -> Result<Value, RpcError> {
    mutate(
        server,
        wire::TICKET_COMMENT,
        &request.key,
        request,
        |tx, actor| tickets::comment(tx, request.id, &request.body, actor, now()),
    )
}

fn confirm(server: &Server, request: &wire::TicketConfirm) -> Result<Value, RpcError> {
    mutate(
        server,
        wire::TICKET_CONFIRM,
        &request.key,
        request,
        |tx, actor| tickets::confirm(tx, request.id, actor, now()),
    )
}

fn missing(id: i64) -> StoreError {
    reject(
        tickets::TICKET_NOT_FOUND,
        format!("ticket {id} was not found"),
    )
}

fn link_run(server: &Server, request: &wire::TicketLinkRun) -> Result<Value, RpcError> {
    let outcome =
        Receipt::for_user(wire::TICKET_LINK_RUN, &request.key, request)?.mutate(server, |tx| {
            tickets::link_run(tx, request.id, request.run_id)?;
            let ticket = tickets::get(tx, request.id)?.ok_or_else(|| missing(request.id))?;
            serde_json::to_value(TicketResult {
                ticket: wire_ticket(ticket),
                events: Vec::new(),
                next: Some("Follow the run with krill orch run-show.".into()),
            })
            .map_err(StoreError::from)
        })?;
    server
        .runtime
        .publish_domain(DomainEvent::Ticket { id: request.id });
    Ok(outcome)
}

fn list(server: &Server, request: &wire::TicketList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let assignee = request.assignee.as_deref().map(party).transpose()?;
        let watcher = request.watcher.as_deref().map(party).transpose()?;
        let found = tickets::list(
            tx,
            &TicketFilter {
                status: request.status.map(core_status),
                assignee: assignee.as_ref(),
                watcher: watcher.as_ref(),
                include_closed: request.include_closed,
            },
        )?;
        serde_json::to_value(wire::TicketListResult {
            tickets: found.into_iter().map(wire_ticket).collect(),
            next: Some("Show one with krill ticket show ID.".into()),
        })
        .map_err(StoreError::from)
    })
}

fn show(server: &Server, request: &wire::TicketId) -> Result<Value, RpcError> {
    read(server, |tx| {
        let ticket = tickets::get(tx, request.id)?.ok_or_else(|| missing(request.id))?;
        let events = tickets::events(tx, request.id)?;
        serde_json::to_value(TicketResult {
            ticket: wire_ticket(ticket),
            events: events.into_iter().map(wire_ticket_event).collect(),
            next: Some("Comment with krill ticket comment ID.".into()),
        })
        .map_err(StoreError::from)
    })
}
