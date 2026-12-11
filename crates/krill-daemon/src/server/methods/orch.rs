use std::io;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use krill_core::bots::registry;
use krill_core::orch::{dispatches, messages, runs};
use krill_core::receipts::{self, Reservation};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::rpc::RpcError;
use krill_protocol::{errors, orch as wire};
use serde::Serialize;
use serde_json::{Value, json};

use crate::orch::{Mailbox, MailboxState};
use crate::runtime::{TermId, TermInfo, TermState, diagnostic};
use crate::store_handle::StoreHandle;

use super::{Server, params, rpc_error};

mod decision;
mod mail;
mod task;
mod worker;

pub(in crate::server) struct DatabaseMailbox(pub(in crate::server) Arc<StoreHandle>);

impl Mailbox for DatabaseMailbox {
    fn state(&self, terminal: TermId) -> io::Result<MailboxState> {
        self.0
            .with(|store| {
                store.tx(|tx| {
                    let state = messages::pointer_state(tx, terminal.0)?;
                    Ok(MailboxState {
                        unread: state.unread,
                        pointer_outstanding: state.pointer_outstanding,
                        through: state.through,
                    })
                })
            })
            .map_err(io::Error::other)
    }

    fn mark_pointer_delivered(&self, terminal: TermId, through: u64) -> io::Result<()> {
        self.0
            .with(|store| {
                store.write(|tx| {
                    let _count = messages::mark_pointer_delivered(tx, terminal.0, through, now())?;
                    consume_home_chat_mail(tx, terminal, through)
                })
            })
            .map_err(io::Error::other)
    }

    fn compose(&self, terminal: TermId, through: u64) -> io::Result<Option<String>> {
        self.0
            .with(|store| store.tx(|tx| compose_home_chat(tx, terminal, through)))
            .map_err(io::Error::other)
    }
}

fn compose_home_chat(
    tx: &Transaction<'_>,
    terminal: TermId,
    through: u64,
) -> Result<Option<String>, StoreError> {
    if !is_home_chat(tx, terminal)? {
        return Ok(None);
    }
    let (notes, mail) = composed(tx, terminal, through)?;
    Ok(Some(crate::bots::home_chat::compose(&notes, &mail)))
}

fn is_home_chat(tx: &Transaction<'_>, terminal: TermId) -> Result<bool, StoreError> {
    Ok(registry::by_home_terminal(tx, i64::from(terminal.0))?.is_some())
}

/// Marks the mail a Home Chat received as text read, since nothing is left to check.
fn consume_home_chat_mail(
    tx: &Transaction<'_>,
    terminal: TermId,
    through: u64,
) -> Result<(), StoreError> {
    if !is_home_chat(tx, terminal)? {
        return Ok(());
    }
    let (notes, mail) = composed(tx, terminal, through)?;
    let sequences: Vec<i64> = notes.iter().chain(&mail).map(|m| m.sequence).collect();
    messages::mark_read(tx, &sequences)
}

/// Splits a Home Chat's unread mail through `through` into quiet notes and messages.
///
/// Notes and messages consumed elsewhere, such as by `check`, are simply absent.
fn composed(
    tx: &Transaction<'_>,
    terminal: TermId,
    through: u64,
) -> Result<(Vec<messages::Message>, Vec<messages::Message>), StoreError> {
    let through = i64::try_from(through).map_err(|_| invalid("invalid mailbox sequence"))?;
    let unread = messages::peek(
        tx,
        terminal.0,
        &messages::Batch {
            types: &[],
            limit: u32::MAX,
        },
    )?;
    let quiet: Vec<i64> = messages::quiet_notes(tx, i64::from(terminal.0))?
        .iter()
        .map(|note| note.sequence)
        .collect();
    Ok(unread
        .into_iter()
        .filter(|message| message.sequence <= through)
        .partition(|message| quiet.contains(&message.sequence)))
}

pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        wire::RUN_CREATE => task::run_create(server, &params(args)?),
        wire::RUN_CURRENT => task::run_current(server, &params(args)?),
        wire::RUN_LIST => task::run_list(server, params(args)?),
        wire::RUN_CONTRACT => task::run_contract(server, &params(args)?),
        wire::TASK_CREATE => task::task_create(server, &params(args)?),
        wire::TASK_LIST => task::task_list(server, &params(args)?),
        wire::TASK_UPDATE => task::task_update(server, &params(args)?),
        wire::TASK_TAKEOVER => task::task_takeover(server, &params(args)?),
        wire::DECIDE => decision::decide(server, &params(args)?),
        wire::DECISION_ANSWER => decision::answer(server, &params(args)?),
        wire::DECISION_SHOW => decision::show(server, &params(args)?),
        wire::DECISION_LIST => decision::list(server, &params(args)?),
        wire::WORKER_PREPARE => worker::prepare(server, &params(args)?),
        wire::WORKER_SPAWN => worker::spawn(server, params(args)?),
        wire::SEND => mail::send(server, &params(args)?),
        wire::CHECK => mail::check(server, &params(args)?),
        wire::PEEK => mail::peek(server, &params(args)?),
        wire::INBOX => mail::inbox(server, &params(args)?),
        wire::ASK => mail::ask(server, &params(args)?),
        wire::REPLY => mail::reply(server, &params(args)?),
        wire::WORKER_SHOW => worker::show(server, &params(args)?),
        wire::WORKER_READ => worker::read(server, &params(args)?),
        wire::WORKER_STOP => worker::stop(server, &params(args)?),
        wire::REQUEST_SHOW => request_show(server, &params(args)?),
        wire::REQUEST_REPLAY => request_replay(server, params(args)?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

pub(in crate::server) fn restore(server: &Server) {
    for terminal in server.runtime.list() {
        if matches!(terminal.state, TermState::Exited(_)) {
            reconcile_exit(server, &terminal);
            continue;
        }
        let state = read(server, |tx| {
            let mail = messages::pointer_state(tx, terminal.id.0)?;
            let verifying = dispatches::current(tx, terminal.id.0)?
                .is_some_and(|dispatch| dispatch.status == "verifying");
            let close = if verifying {
                None
            } else {
                dispatches::auto_close_at(tx, terminal.id.0, terminal.holder_pid)?
            };
            Ok((mail.unread != 0 && !mail.pointer_outstanding, close))
        });
        match state {
            Ok((unannounced, close)) => restore_terminal(server, &terminal, unannounced, close),
            Err(error) => diagnostic(format_args!(
                "cannot restore orchestration state for terminal {}: {}",
                terminal.id.0, error.message
            )),
        }
    }
    match write(server, dispatches::clear_verify_claims) {
        Ok(_) => server.kick_verifier(),
        Err(error) => diagnostic(format_args!(
            "cannot restore the verification queue: {}",
            error.message
        )),
    }
}

pub(in crate::server) fn reconcile_exit(server: &Server, terminal: &TermInfo) {
    if let Err(error) = reconcile(server, terminal) {
        diagnostic(format_args!(
            "cannot reconcile worker terminal {}: {}",
            terminal.id.0, error.message
        ));
    }
}

fn confirmed_exit(state: TermState) -> bool {
    matches!(state, TermState::Exited(exit) if exit.code.is_some() || exit.signal.is_some())
}

fn generation(server: &Server) -> i64 {
    i64::try_from(server.runtime.generation()).unwrap_or(i64::MAX)
}

fn reconcile(server: &Server, terminal: &TermInfo) -> Result<(), RpcError> {
    let TermState::Exited(exit) = terminal.state else {
        return Ok(());
    };
    let reason = match (exit.code, exit.signal) {
        (_, Some(signal)) => format!("The worker terminated with signal {signal}."),
        (Some(code), None) => format!("The worker exited with code {code}."),
        _ => return Ok(()),
    };
    let policy = server.verifier.settings().policy();
    let identity = dispatches::WorkerIdentity {
        terminal_id: terminal.id.0,
        holder_pid: terminal.holder_pid,
    };
    let current_generation = generation(server);
    let result = write(server, |tx| {
        dispatches::reconcile_exit(tx, identity, current_generation, &reason, &policy, now())
    })?;
    if let Some((dispatch, coordinator)) = result {
        notify(server, coordinator);
        wake_returned_mail(server, dispatch)?;
    }
    Ok(())
}

fn wake_returned_mail(server: &Server, dispatch: i64) -> Result<(), RpcError> {
    let mut after = 0;
    loop {
        let recipients = read(server, |tx| messages::returned_to(tx, dispatch, after))?;
        if recipients.is_empty() {
            return Ok(());
        }
        for terminal in recipients {
            notify(server, terminal);
            after = terminal;
        }
    }
}

fn restore_terminal(server: &Server, terminal: &TermInfo, unannounced: bool, close: Option<i64>) {
    if unannounced {
        notify(server, terminal.id.0);
    }
    if let Some(settled_at) = close {
        let remaining = settled_at.saturating_add(120_000).saturating_sub(now());
        let delay = Duration::from_millis(u64::try_from(remaining).unwrap_or_default());
        if let Err(error) = server
            .wake
            .close_worker_later(terminal.id, terminal.holder_pid, delay)
        {
            diagnostic(format_args!("cannot restore worker shutdown: {error}"));
        }
    }
}

fn request_replay(server: &Server, mut replay: wire::RequestReplay) -> Result<Value, RpcError> {
    match replay.method.as_str() {
        wire::RUN_CREATE
        | wire::RUN_CONTRACT
        | wire::TASK_CREATE
        | wire::TASK_UPDATE
        | wire::TASK_TAKEOVER
        | wire::DECIDE
        | wire::DECISION_ANSWER
        | wire::WORKER_PREPARE
        | wire::WORKER_SPAWN
        | wire::WORKER_STOP
        | wire::SEND
        | wire::CHECK
        | wire::ASK
        | wire::REPLY => {}
        _ => {
            return Err(store_error(invalid(
                "this method has no orchestration receipt",
            )));
        }
    }
    let key = replay
        .request
        .get_mut("key")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| store_error(invalid("replay requires the original terminal request key")))?;
    let _prior = key.insert("replay_only".into(), Value::Bool(true));
    call(server, &replay.method, replay.request)
}

fn request_show(server: &Server, key: &wire::RequestKey) -> Result<Value, RpcError> {
    read(server, |tx| {
        let caller = receipt_caller(key.caller.terminal);
        let lookup = |operation| -> Result<Value, StoreError> {
            let id = receipt_id(operation, &key.request_id);
            Ok(match receipts::lookup(tx, &caller, &id)? {
                Some(Reservation::Replay(result)) => json!({"status":"completed", "result":result}),
                Some(Reservation::Pending) => json!({"status":"pending"}),
                _ => json!({"status":"absent"}),
            })
        };
        let receipt = lookup("")?;
        let prepare = lookup(wire::WORKER_PREPARE)?;
        let spawn = lookup(wire::WORKER_SPAWN)?;
        Ok(
            json!({"receipt":receipt,"worker_prepare":prepare,"worker_spawn":spawn,
            "next":"Use --retry-request with the original command to replay its receipt."}),
        )
    })
}

pub(crate) fn now() -> i64 {
    i64::try_from(
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis(),
    )
    .unwrap_or(i64::MAX)
}

pub(in crate::server) fn read<T>(
    server: &Server,
    op: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
) -> Result<T, RpcError> {
    server.store.with(|store| store.tx(op)).map_err(store_error)
}

fn write<T>(
    server: &Server,
    op: impl FnOnce(&Transaction<'_>) -> Result<T, StoreError>,
) -> Result<T, RpcError> {
    server
        .store
        .with(|store| store.write(op))
        .map_err(store_error)
}

pub(crate) fn reject(code: &'static str, message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code,
        message: message.into(),
    }
}

pub(in crate::server) fn invalid(message: impl Into<String>) -> StoreError {
    reject(errors::INVALID_PARAMS, message)
}

fn missing(entity: &str, id: i64) -> StoreError {
    reject(errors::NOT_FOUND, format!("{entity} {id} was not found"))
}

pub(crate) fn store_error(error: StoreError) -> RpcError {
    match error {
        StoreError::Orchestration { code, message } => RpcError {
            code: -32003,
            message: code.into(),
            data: Some(json!({"detail":message})),
        },
        error => rpc_error(-32003, error.to_string()),
    }
}

fn receipt_id(operation: &str, request: &str) -> String {
    match operation {
        wire::WORKER_SPAWN | wire::WORKER_PREPARE => format!("{operation}/{request}"),
        _ => request.into(),
    }
}

/// Receipt namespace for requests made by the human user rather than a terminal.
const USER_CALLER: &str = "user";

fn receipt_caller(terminal: u32) -> String {
    match terminal {
        0 => USER_CALLER.to_owned(),
        terminal => terminal.to_string(),
    }
}

pub(in crate::server) struct Receipt {
    caller: String,
    id: String,
    hash: receipts::PayloadHash,
    replay_only: bool,
}

impl Receipt {
    pub(in crate::server) fn new(
        method: &str,
        key: &wire::RequestKey,
        request: &impl Serialize,
    ) -> Result<Self, RpcError> {
        if key.caller.terminal == 0 {
            return Err(store_error(invalid(
                "request ID and caller terminal are required",
            )));
        }
        Self::for_user(method, key, request)
    }

    /// Builds a receipt where caller terminal `0` stands for the human user.
    ///
    /// The user's receipts live in their own `user` namespace, apart from every terminal.
    ///
    /// # Errors
    ///
    /// Rejects an empty, overlong or slash-containing request ID.
    pub(in crate::server) fn for_user(
        method: &str,
        key: &wire::RequestKey,
        request: &impl Serialize,
    ) -> Result<Self, RpcError> {
        if key.request_id.is_empty() || key.request_id.len() > 128 || key.request_id.contains('/') {
            return Err(store_error(invalid(
                "request ID and caller terminal are required",
            )));
        }
        let mut payload = super::value(request)?;
        if let Some(key) = payload.get_mut("key").and_then(Value::as_object_mut) {
            let _mode = key.remove("replay_only");
        }
        Ok(Self {
            caller: receipt_caller(key.caller.terminal),
            id: receipt_id(method, &key.request_id),
            hash: receipts::payload_hash(method, &payload),
            replay_only: key.replay_only,
        })
    }

    fn reserve(&self, tx: &Transaction<'_>) -> Result<Reservation, StoreError> {
        if self.replay_only {
            return receipts::peek(tx, &self.caller, &self.id, &self.hash)?.ok_or_else(|| {
                reject(
                    errors::REQUEST_RECEIPT_MISSING,
                    "이 터미널과 요청 ID에 해당하는 영수증이 없습니다. 실행 대상을 확인하세요.",
                )
            });
        }
        receipts::reserve_in(tx, &self.caller, &self.id, &self.hash)
    }

    fn complete(&self, tx: &Transaction<'_>, result: &Value) -> Result<(), StoreError> {
        receipts::complete_in(tx, &self.caller, &self.id, result)
    }

    fn existing(reservation: Reservation) -> Result<Option<Value>, StoreError> {
        match reservation {
            Reservation::New => Ok(None),
            Reservation::Replay(result) => Ok(Some(result)),
            Reservation::Pending => Err(reject(
                errors::REQUEST_UNCONFIRMED,
                "inspect the prior request with request-show",
            )),
            Reservation::Conflict => Err(reject(
                errors::REQUEST_CONFLICT,
                "request ID was used with different arguments",
            )),
        }
    }

    /// Checks the request ID without reserving it.
    ///
    /// Returns the recorded result of a completed request, `None` for an unused ID, and an
    /// error when the ID was used with other arguments or is still unconfirmed. Callers that
    /// act outside the database check this before acting, then record with [`Self::mutate`].
    pub(in crate::server) fn peek(&self, server: &Server) -> Result<Option<Value>, RpcError> {
        read(server, |tx| {
            receipts::peek(tx, &self.caller, &self.id, &self.hash)?.map_or(Ok(None), Self::existing)
        })
    }

    pub(in crate::server) fn mutate(
        &self,
        server: &Server,
        op: impl FnOnce(&Transaction<'_>) -> Result<Value, StoreError>,
    ) -> Result<Value, RpcError> {
        self.mutate_checked(server, |_| Ok(()), op)
    }

    fn mutate_checked(
        &self,
        server: &Server,
        check: impl FnOnce(&Transaction<'_>) -> Result<(), StoreError>,
        op: impl FnOnce(&Transaction<'_>) -> Result<Value, StoreError>,
    ) -> Result<Value, RpcError> {
        write(server, |tx| {
            check(tx)?;
            if let Some(result) = Self::existing(self.reserve(tx)?)? {
                return Ok(result);
            }
            let result = op(tx)?;
            self.complete(tx, &result)?;
            Ok(result)
        })
    }
}

pub(crate) fn notify(server: &Server, terminal: u32) {
    if let Err(error) = server.wake.notify(TermId(terminal)) {
        diagnostic(format_args!("cannot wake terminal {terminal}: {error}"));
    }
}

fn coordinator_run(
    tx: &Transaction<'_>,
    terminal: u32,
    run_id: Option<i64>,
) -> Result<runs::Run, StoreError> {
    if let Some(id) = run_id {
        let run = runs::get(tx, id)?.ok_or_else(|| missing("run", id))?;
        if run.coordinator_terminal_id != terminal {
            return Err(invalid(
                "this run belongs to a different coordinator terminal",
            ));
        }
        return Ok(run);
    }
    runs::find_by_coordinator(tx, terminal)?.ok_or_else(|| invalid("create a run or specify --run"))
}

fn required_dispatch(tx: &Transaction<'_>, id: i64) -> Result<dispatches::Dispatch, StoreError> {
    dispatches::get(tx, id)?.ok_or_else(|| missing("dispatch", id))
}

fn required_terminal(server: &Server, id: u32) -> Result<TermInfo, StoreError> {
    server
        .runtime
        .terminal(TermId(id))
        .map_err(|_| missing("terminal", i64::from(id)))
}

pub(crate) fn close_worker(server: &Server, worker: dispatches::WorkerIdentity) {
    if let Err(error) = server.wake.close_worker_later(
        TermId(worker.terminal_id),
        worker.holder_pid,
        Duration::from_mins(2),
    ) {
        diagnostic(format_args!("cannot schedule worker shutdown: {error}"));
    }
}
