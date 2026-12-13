use krill_ai::bots::{inbox, registry};
use krill_ai::orch::decisions::{self, AnswerOutcome, Decision};
use krill_ai::orch::messages::{self, Address, NewMessage};
use krill_ai::orch::{dispatches, runs};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::rpc::RpcError;
use krill_protocol::{errors, orch as wire};
use serde_json::{Value, json};

use crate::runtime::DomainEvent;

use super::{
    Receipt, Server, coordinator_run, invalid, is_home_chat, missing, notify, now, read, reject,
};

const MAX_DECISION_BYTES: usize = 512 * 1024;
const DEFAULT_PAGE_SIZE: u32 = 50;
const MAX_PAGE_SIZE: u32 = 200;

pub(super) fn decide(server: &Server, request: &wire::Decide) -> Result<Value, RpcError> {
    let receipt = Receipt::new(wire::DECIDE, &request.key, request)?;
    let mut inbox_id = None;
    let mut opened = None;
    let result = receipt.mutate(server, |tx| {
        let terminal = request.key.caller.terminal;
        let time = now();
        let decision = match (&request.draft, request.append_to, request.cancel) {
            (Some(draft), None, None) => {
                let run = coordinator_run(tx, terminal, None)?;
                let decision = decisions::create(tx, run.id, draft, time)?;
                home_chat_note(tx, terminal, &decision, time)?;
                opened = Some(decision.id);
                decision
            }
            (Some(draft), Some(id), None) => {
                authorize_run(tx, terminal, id)?;
                decisions::append(tx, id, &draft.items, time)?
            }
            (None, None, Some(id)) => {
                authorize_run(tx, terminal, id)?;
                decisions::cancel(tx, id, time)?
            }
            _ => return Err(invalid("send draft to create, draft and append_to to append, or cancel to cancel")),
        };
        if request.cancel.is_none() {
            require_size(&decision)?;
        }
        inbox_id = decision.inbox_id;
        Ok(json!({"decision": decision, "next": "Inspect the decision with krill orchestration decision-list."}))
    })?;
    publish_inbox(server, inbox_id);
    if let Some(id) = opened {
        schedule_push(server, id);
    }
    Ok(result)
}

fn authorize_run(tx: &Transaction<'_>, terminal: u32, id: i64) -> Result<(), StoreError> {
    let decision = required_decision(tx, id)?;
    coordinator_run(tx, terminal, Some(decision.run_id)).map(drop)
}

fn home_chat_note(
    tx: &Transaction<'_>,
    terminal: u32,
    decision: &Decision,
    time: i64,
) -> Result<(), StoreError> {
    let Some(bot) = registry::by_home_terminal(tx, i64::from(terminal))? else {
        return Ok(());
    };
    let inbox_id = decision
        .inbox_id
        .ok_or_else(|| invalid("decision has no Inbox item"))?;
    let item = inbox::get(tx, inbox_id)?.ok_or_else(|| missing("inbox item", inbox_id))?;
    let body = format!(
        "Decision #{} in Inbox #{}: {}\n{}",
        decision.id, inbox_id, item.title, item.body
    );
    let payload = json!({"decision_id": decision.id, "inbox_id": inbox_id});
    let note = NewMessage {
        sender: Address::Run(decision.run_id),
        recipient: Address::Bot(bot.name),
        run_id: Some(decision.run_id),
        kind: wire::MessageType::Note.as_str(),
        subject: &item.title,
        body: &body,
        thread: None,
        payload: Some(&payload),
        hop: 0,
        wake: false,
    };
    messages::insert(tx, &note, time).map(drop)
}

pub(super) fn answer(server: &Server, request: &wire::DecisionAnswer) -> Result<Value, RpcError> {
    let key = request.key.clone().unwrap_or_else(|| wire::RequestKey {
        caller: wire::Caller { terminal: 0 },
        request_id: request.request_id.clone(),
        replay_only: false,
    });
    let receipt = Receipt::for_user(wire::DECISION_ANSWER, &key, request)?;
    let mut completed = None;
    let result = receipt.mutate_checked(
        server,
        |tx| require_user(tx, key.caller.terminal),
        |tx| {
            let outcome = decisions::answer(tx, request, now())?;
            let (decision, message) = match outcome {
                AnswerOutcome::Partial(decision) => (decision, None),
                AnswerOutcome::Completed {
                    decision,
                    coordinator_message,
                } => (decision, Some(coordinator_message)),
            };
            require_size(&decision)?;
            let Some(coordinator_message) = message else {
                return Ok(serde_json::to_value(wire::DecisionAnswerResult {
                    decision: decision.into(),
                    coordinator_message: None,
                    next: "Answer the remaining items to resume the linked tasks.".into(),
                })?);
            };
            let run =
                runs::get(tx, decision.run_id)?.ok_or_else(|| missing("run", decision.run_id))?;
            completed = Some((run.coordinator_terminal_id, decision.inbox_id));
            Ok(serde_json::to_value(wire::DecisionAnswerResult {
                decision: decision.into(),
                coordinator_message: Some(coordinator_message),
                next: "The coordinator will receive the answers.".into(),
            })?)
        },
    )?;
    if let Some((terminal, inbox_id)) = completed {
        publish_inbox(server, inbox_id);
        notify(server, terminal);
    }
    Ok(result)
}

pub(super) fn show(server: &Server, request: &wire::DecisionShow) -> Result<Value, RpcError> {
    read(server, |tx| {
        require_user(
            tx,
            request.caller.as_ref().map_or(0, |caller| caller.terminal),
        )?;
        Ok(serde_json::to_value(wire::DecisionShowResult {
            decision: required_decision(tx, request.id)?.into(),
        })?)
    })
}

pub(super) fn list(server: &Server, request: &wire::DecisionList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let run = coordinator_run(tx, request.caller.terminal, request.run_id)?;
        let limit = request
            .limit
            .unwrap_or(DEFAULT_PAGE_SIZE)
            .clamp(1, MAX_PAGE_SIZE);
        let mut decisions = decisions::summaries(
            tx,
            run.id,
            request.include_closed,
            request.before,
            limit + 1,
        )?;
        let mut next_before = None;
        if decisions.len() > limit as usize {
            drop(decisions.pop());
            next_before = decisions.last().map(|summary| summary.id);
        }
        Ok(json!({
            "decisions": decisions,
            "next_before": next_before,
            "next": "Append questions to an open decision or wait for the user's answer."
        }))
    })
}

fn require_size(decision: &Decision) -> Result<(), StoreError> {
    let size = serde_json::to_vec(decision)?.len();
    if size > MAX_DECISION_BYTES {
        return Err(invalid(format!(
            "decision is {size} bytes, exceeding the {MAX_DECISION_BYTES} byte limit"
        )));
    }
    Ok(())
}

fn require_user(tx: &Transaction<'_>, terminal: u32) -> Result<(), StoreError> {
    if terminal != 0
        && (runs::find_by_coordinator(tx, terminal)?.is_some()
            || dispatches::current(tx, terminal)?.is_some()
            || is_home_chat(tx, crate::runtime::TermId(terminal))?)
    {
        return Err(reject(
            errors::DECISION_FORBIDDEN,
            "only the user may open the decision details or submit answers",
        ));
    }
    Ok(())
}

fn required_decision(tx: &Transaction<'_>, id: i64) -> Result<Decision, StoreError> {
    decisions::get(tx, id)?.ok_or_else(|| missing("decision", id))
}

fn publish_inbox(server: &Server, inbox_id: Option<i64>) {
    if let Some(id) = inbox_id {
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
}

#[cfg(unix)]
fn schedule_push(server: &Server, id: i64) {
    server.push.schedule_decision(id);
}

#[cfg(not(unix))]
fn schedule_push(_: &Server, _: i64) {}
