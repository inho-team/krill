use std::io;
use std::sync::PoisonError;
use std::time::{Duration, Instant};

use krill_core::bots::registry;
use krill_core::orch::messages::{Address, Batch, NewMessage};
use krill_core::orch::{dispatches, messages, runs, tasks};
use krill_core::receipts;
use krill_core::store::{StoreError, Transaction};
use krill_protocol::rpc::RpcError;
use krill_protocol::{errors, orch as wire};
use serde_json::{Value, json};

use crate::runtime::TermId;

use super::{
    Receipt, Server, close_worker, invalid, missing, notify, now, read, reject, required_dispatch,
    store_error, write,
};

const MAX_BATCH: u32 = 1000;
const MAX_WAIT_MS: u64 = 30 * 60 * 1000;

#[derive(Default)]
struct Effects {
    wake: Option<u32>,
    close: Option<dispatches::WorkerIdentity>,
    verify: bool,
}

impl Effects {
    fn apply(self, server: &Server) {
        if let Some(terminal) = self.wake {
            notify(server, terminal);
        }
        if let Some(worker) = self.close {
            close_worker(server, worker);
        }
        if self.verify {
            server.kick_verifier();
        }
    }
}

pub(super) fn send(server: &Server, request: &wire::Send) -> Result<Value, RpcError> {
    let _launch = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let receipt = Receipt::new(wire::SEND, &request.key, request)?;
    let mut effects = Effects::default();
    let result = receipt.mutate(server, |tx| {
        if request.kind == wire::MessageType::WorkerDone {
            return settle(server, tx, request, &mut effects);
        }
        if request.outcome.is_some() {
            return Err(invalid("--outcome is only valid with worker_done"));
        }
        send_ordinary(tx, request, &mut effects)
    })?;
    effects.apply(server);
    Ok(result)
}

fn send_ordinary(
    tx: &Transaction<'_>,
    request: &wire::Send,
    effects: &mut Effects,
) -> Result<Value, StoreError> {
    let caller = request.key.caller.terminal;
    let active = dispatches::current(tx, caller)?;
    let explicit = if request.dispatch_id.is_some() {
        caller_dispatch(tx, caller, request.dispatch_id)?
    } else {
        None
    };
    let dispatch = explicit.as_ref().or(active.as_ref());
    if request
        .task_id
        .is_some_and(|task| dispatch.is_none_or(|d| d.task_id != task))
    {
        return Err(invalid("task does not match the caller dispatch"));
    }
    let fixed = match request.kind {
        wire::MessageType::Question | wire::MessageType::Escalation | wire::MessageType::Status => {
            active.as_ref()
        }
        _ => None,
    };
    let recipient = match fixed {
        Some(worker) => worker_destination(tx, request.to.as_deref(), worker)?,
        None => destination(request.to.as_deref(), dispatch)?,
    };
    let payload = (request.kind == wire::MessageType::Escalation)
        .then(|| json!({"reason": request.reason.unwrap_or(wire::EscalationReason::Blocked)}));
    let message = NewMessage {
        sender: sender(caller, dispatch),
        recipient,
        run_id: None,
        kind: request.kind.as_str(),
        subject: &request.subject,
        body: &request.body,
        thread: None,
        payload: payload.as_ref(),
        hop: 0,
        wake: true,
    };
    send_message(tx, &message, fixed.or(dispatch), effects)
}

fn settle(
    server: &Server,
    tx: &Transaction<'_>,
    request: &wire::Send,
    effects: &mut Effects,
) -> Result<Value, StoreError> {
    let caller = request.key.caller.terminal;
    let dispatch = caller_dispatch(tx, caller, request.dispatch_id)?
        .ok_or_else(|| invalid("worker_done requires a dispatch"))?;
    let recipient = Address::Run(dispatch.run_id);
    if request
        .to
        .as_deref()
        .map(str::parse)
        .transpose()?
        .is_some_and(|to: Address| to != recipient)
        || request.task_id.is_some_and(|task| task != dispatch.task_id)
    {
        return Err(invalid(
            "worker_done must report to the dispatch coordinator and task",
        ));
    }
    let holder_pid = server
        .runtime
        .terminal(TermId(caller))
        .map_err(|_| worker_changed())?
        .holder_pid;
    let worker = dispatches::WorkerIdentity {
        terminal_id: caller,
        holder_pid,
    };
    let outcome = match request.outcome {
        Some(wire::WorkerOutcome::Succeeded) => dispatches::Outcome::Succeeded,
        Some(wire::WorkerOutcome::Failed) => dispatches::Outcome::Failed,
        None => return Err(invalid("worker_done requires --outcome")),
    };
    let report = dispatches::WorkerReport {
        worker,
        outcome,
        subject: &request.subject,
        body: &request.body,
        payload: None,
    };
    if outcome == dispatches::Outcome::Succeeded
        && dispatch.status == "dispatched"
        && verify_completion(tx, &dispatch)?
    {
        let verifying = dispatches::begin_verify(tx, dispatch.id, &report, now())?;
        effects.verify = true;
        return Ok(
            json!({"sequence":null,"dispatch":verifying,"next":"End your turn and return to an idle prompt."}),
        );
    }
    let settled = dispatches::settle(
        tx,
        dispatch.id,
        &report,
        &server.verifier.settings().policy(),
        now(),
    )?;
    if dispatch.status == "dispatched" {
        effects.wake = Some(messages::resolve_address(tx, &recipient)?);
        effects.close = (!settled.keep_open).then_some(worker);
    }
    Ok(
        json!({"sequence":settled.report_sequence,"dispatch":settled,"next":"End your turn and return to an idle prompt."}),
    )
}

fn verify_completion(
    tx: &Transaction<'_>,
    dispatch: &dispatches::Dispatch,
) -> Result<bool, StoreError> {
    Ok(dispatch.mode == dispatches::Mode::Takeover
        || tasks::get(tx, dispatch.task_id)?
            .and_then(|task| task.fence)
            .is_some_and(|snapshot| snapshot.fence.is_active()))
}

fn worker_changed() -> StoreError {
    reject(
        errors::WORKER_IDENTITY_CHANGED,
        "worker terminal or holder does not match the dispatch",
    )
}

fn caller_dispatch(
    tx: &Transaction<'_>,
    caller: u32,
    id: Option<i64>,
) -> Result<Option<dispatches::Dispatch>, StoreError> {
    if let Some(id) = id {
        let dispatch = required_dispatch(tx, id)?;
        if dispatch.terminal_id != Some(caller) {
            return Err(worker_changed());
        }
        return Ok(Some(dispatch));
    }
    dispatches::current(tx, caller)
}

fn sender(caller: u32, dispatch: Option<&dispatches::Dispatch>) -> Address {
    dispatch.map_or(Address::Terminal(caller), |dispatch| {
        Address::Dispatch(dispatch.id)
    })
}

fn destination(
    explicit: Option<&str>,
    dispatch: Option<&dispatches::Dispatch>,
) -> Result<Address, StoreError> {
    if let Some(to) = explicit {
        return to.parse();
    }
    dispatch
        .map(|d| Address::Run(d.run_id))
        .ok_or_else(|| invalid("supply --to or send from a worker"))
}

fn worker_destination(
    tx: &Transaction<'_>,
    explicit: Option<&str>,
    worker: &dispatches::Dispatch,
) -> Result<Address, StoreError> {
    let coordinator = Address::Run(worker.run_id);
    let Some(explicit) = explicit else {
        return Ok(coordinator);
    };
    let refuse = || invalid("워커는 코디네이터에게만 보낼 수 있습니다");
    let recipient: Address = explicit.parse().map_err(|_| refuse())?;
    if recipient == coordinator {
        return Ok(recipient);
    }
    if let Address::Terminal(terminal) = recipient
        && coordinates(tx, terminal, Some(worker))?
        && registry::by_home_terminal(tx, i64::from(terminal))?.is_some()
    {
        return Ok(recipient);
    }
    Err(refuse())
}

fn send_message(
    tx: &Transaction<'_>,
    message: &NewMessage<'_>,
    dispatch: Option<&dispatches::Dispatch>,
    effects: &mut Effects,
) -> Result<Value, StoreError> {
    let terminal = bot_mail_guard(tx, &message.recipient, dispatch)?;
    let sequence = messages::insert(tx, message, now())?;
    effects.wake = Some(terminal);
    let next = match message.kind {
        "question" => "End your turn. Krill wakes you when the answer arrives.",
        "escalation" => "Wait for the coordinator with krill orchestration check --wait.",
        _ => "Use krill orchestration check to read new messages.",
    };
    Ok(json!({"sequence":sequence, "next":next}))
}

/// Resolves the recipient and refuses bots, whose mail must go through `bot send`.
///
/// Orchestration mail carries hop 0 and the caller's terminal as sender, so letting it
/// reach a bot would skip the bot hop limit and let any terminal pose as the user.
/// The one exception is a worker writing to the Home Chat that coordinates its own
/// active dispatch: the bot started that run, so the worker's status, questions and
/// answers are part of the bot's own conversation rather than a spoofed request.
fn bot_mail_guard(
    tx: &Transaction<'_>,
    recipient: &Address,
    dispatch: Option<&dispatches::Dispatch>,
) -> Result<u32, StoreError> {
    let refuse = |name: &str| {
        invalid(format!(
            "orchestration mail cannot reach bot {name} ({recipient}); use `krill bot send {name} <text>`"
        ))
    };
    if let Address::Bot(name) = recipient {
        return Err(refuse(name));
    }
    let terminal = messages::resolve_address(tx, recipient)?;
    if let Some(bot) = registry::by_home_terminal(tx, i64::from(terminal))?
        && !coordinates(tx, terminal, dispatch)?
    {
        return Err(refuse(&bot.name));
    }
    Ok(terminal)
}

/// Reports whether `terminal` coordinates the run of the caller's active dispatch.
fn coordinates(
    tx: &Transaction<'_>,
    terminal: u32,
    dispatch: Option<&dispatches::Dispatch>,
) -> Result<bool, StoreError> {
    let Some(dispatch) = dispatch.filter(|d| d.status == "dispatched") else {
        return Ok(false);
    };
    Ok(runs::get(tx, dispatch.run_id)?.is_some_and(|run| run.coordinator_terminal_id == terminal))
}

pub(super) fn ask(server: &Server, request: &wire::Ask) -> Result<Value, RpcError> {
    let _launch = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let mut effects = Effects::default();
    let result = Receipt::new(wire::ASK, &request.key, request)?.mutate(server, |tx| {
        let caller = request.key.caller.terminal;
        let dispatch = dispatches::current(tx, caller)?;
        let recipient = match dispatch.as_ref() {
            Some(worker) => worker_destination(tx, request.to.as_deref(), worker)?,
            None => destination(request.to.as_deref(), None)?,
        };
        send_message(
            tx,
            &NewMessage {
                sender: sender(caller, dispatch.as_ref()),
                recipient,
                run_id: None,
                kind: "question",
                subject: "Question",
                body: &request.question,
                thread: None,
                payload: None,
                hop: 0,
                wake: true,
            },
            dispatch.as_ref(),
            &mut effects,
        )
    })?;
    effects.apply(server);
    Ok(result)
}

pub(super) fn reply(server: &Server, request: &wire::Reply) -> Result<Value, RpcError> {
    let mut effects = Effects::default();
    let result = Receipt::new(wire::REPLY, &request.key, request)?.mutate(server, |tx| {
        let original =
            messages::get(tx, request.id)?.ok_or_else(|| missing("message", request.id))?;
        if original.recipient_terminal_id != request.key.caller.terminal
            || original.kind != "question"
        {
            return Err(invalid("replies require a question sent to the caller"));
        }
        let route = original.recipient.parse()?;
        let dispatch = dispatches::current(tx, request.key.caller.terminal)?;
        send_message(
            tx,
            &NewMessage {
                sender: route,
                recipient: original.sender.parse()?,
                run_id: original.run_id,
                kind: "answer",
                subject: &original.subject,
                body: &request.body,
                thread: Some(request.id),
                payload: None,
                hop: 0,
                wake: true,
            },
            dispatch.as_ref(),
            &mut effects,
        )
    })?;
    effects.apply(server);
    Ok(result)
}

pub(super) fn check(server: &Server, request: &wire::Check) -> Result<Value, RpcError> {
    let terminal = request.key.caller.terminal;
    let receipt = Receipt::new(wire::CHECK, &request.key, request)?;
    let types = type_names(&request.types);
    let batch = Batch {
        types: &types,
        limit: request.limit.clamp(1, MAX_BATCH),
    };
    let timeout = duration(request.wait_ms)?.filter(|_| !request.key.replay_only);
    let waiter = timeout.map(|_| server.wake.register_waiter(TermId(terminal)));
    let start = Instant::now();
    let mut final_read = timeout.is_none();
    loop {
        let result = write(server, |tx| {
            if !final_read
                && receipts::lookup(tx, &receipt.caller, &receipt.id)?.is_none()
                && !available(tx, terminal, &batch)?
            {
                return Ok(None);
            }
            if let Some(result) = Receipt::existing(receipt.reserve(tx)?)? {
                return Ok(Some(result));
            }
            let result = batch_result(&messages::check(tx, terminal, &batch)?);
            receipt.complete(tx, &result)?;
            Ok(Some(result))
        })?;
        if let Some(result) = result {
            return Ok(result);
        }
        let remaining = timeout.unwrap_or_default().saturating_sub(start.elapsed());
        final_read = if let Some(waiter) = &waiter {
            !waiter
                .wait_for(remaining, || {
                    server
                        .store
                        .with(|store| store.tx(|tx| available(tx, terminal, &batch)))
                        .map_err(io::Error::other)
                })
                .map_err(|error| super::rpc_error(-32003, error.to_string()))?
        } else {
            true
        };
    }
}

pub(super) fn peek(server: &Server, request: &wire::Peek) -> Result<Value, RpcError> {
    let terminal = request.caller.terminal;
    let types = type_names(&request.types);
    let batch = Batch {
        types: &types,
        limit: request.limit.clamp(1, MAX_BATCH),
    };
    if let Some(timeout) = duration(request.wait_ms)? {
        let waiter = server.wake.register_waiter(TermId(terminal));
        let _ready = waiter
            .wait_for(timeout, || {
                server
                    .store
                    .with(|store| store.tx(|tx| available(tx, terminal, &batch)))
                    .map_err(io::Error::other)
            })
            .map_err(|error| super::rpc_error(-32003, error.to_string()))?;
    }
    read(server, |tx| {
        Ok(batch_result(&messages::peek(tx, terminal, &batch)?))
    })
}

pub(super) fn inbox(server: &Server, request: &wire::Inbox) -> Result<Value, RpcError> {
    read(server, |tx| {
        let terminal = messages::resolve_address(tx, &request.recipient.parse()?)?;
        let rows = messages::inbox(
            tx,
            terminal,
            request.after,
            request.limit.clamp(1, MAX_BATCH),
        )?;
        Ok(batch_result(&rows))
    })
}

fn available(tx: &Transaction<'_>, terminal: u32, batch: &Batch<'_>) -> Result<bool, StoreError> {
    Ok(!messages::peek(
        tx,
        terminal,
        &Batch {
            types: batch.types,
            limit: 1,
        },
    )?
    .is_empty())
}

fn duration(wait: Option<u64>) -> Result<Option<Duration>, RpcError> {
    if wait.is_some_and(|millis| millis > MAX_WAIT_MS) {
        return Err(store_error(invalid("maximum mailbox wait is 30 minutes")));
    }
    Ok(wait.map(Duration::from_millis))
}

fn type_names(types: &[wire::MessageType]) -> Vec<&'static str> {
    types.iter().map(|kind| kind.as_str()).collect()
}

fn batch_result(rows: &[messages::Message]) -> Value {
    json!({"messages":rows,"next":"Use krill orchestration reply --id SEQUENCE to answer a question, or check --wait for more mail."})
}
