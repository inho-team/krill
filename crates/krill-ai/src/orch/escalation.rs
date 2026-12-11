//! Automatic failure messages for coordinators and workers.

use krill_protocol::orch::{EscalationReason, MessageType};
use rusqlite::Transaction;

use super::dispatches::Dispatch;
use super::handover;
use super::messages::{self, Address, NewMessage};
use crate::transcript::MAX_TEXT;
use krill_core::store::StoreError;

pub(super) struct Failure<'a> {
    pub(super) key: &'a str,
    pub(super) summary: &'a str,
    pub(super) body: &'a str,
    pub(super) output: &'a str,
}

pub(super) fn tail(output: &str) -> &str {
    let start = output.ceil_char_boundary(output.len().saturating_sub(MAX_TEXT));
    output.get(start..).unwrap_or_default()
}

pub(super) fn send(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    reason: EscalationReason,
    failure: &Failure<'_>,
    now: i64,
) -> Result<i64, StoreError> {
    send_with_queue(tx, dispatch, reason, failure, now, None)
}

pub(super) fn send_with_queue(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    reason: EscalationReason,
    failure: &Failure<'_>,
    now: i64,
    queued_checks: Option<u32>,
) -> Result<i64, StoreError> {
    let mut last_failures = handover::last_failures(tx, dispatch.id)?;
    if let Some(latest) = last_failures
        .first_mut()
        .filter(|latest| latest.dispatch_id == dispatch.id)
    {
        tail(failure.body).clone_into(&mut latest.body);
    }
    for event in &mut last_failures {
        truncate_tail(&mut event.body);
        truncate_tail(&mut event.output_tail);
    }
    let takeover = format!(
        "krill orchestration task-takeover --task {}",
        dispatch.task_id
    );
    let mut recommended = vec![takeover];
    if reason == EscalationReason::RepeatedFailure
        && dispatch.promote_allowed
        && super::dispatches::has_retry_capacity(tx, dispatch.id)?
        && !handover::was_promoted(tx, dispatch.id)?
    {
        recommended.push(format!(
            "krill orchestration worker-start --task {} --retry-of {} --promote",
            dispatch.task_id, dispatch.id
        ));
    }
    let mut payload = serde_json::json!({
        "reason": reason.as_str(), "check_key": failure.key, "last_failures": last_failures,
        "base_commit": dispatch.base_commit, "workdir": dispatch.workdir, "recommended": recommended,
    });
    if let Some(queued_checks) = queued_checks
        && let Some(fields) = payload.as_object_mut()
    {
        let _previous = fields.insert("queued_checks".into(), queued_checks.into());
    }
    let subject = match reason {
        EscalationReason::RepeatedFailure => "Task has failed repeatedly",
        _ => "Task verification failed",
    };
    let body = format!(
        "{}\n{}\nNext action: {}",
        failure.summary,
        tail(failure.output),
        recommended.join(" or ")
    );
    messages::insert(
        tx,
        &NewMessage {
            sender: Address::Dispatch(dispatch.id),
            recipient: Address::Run(dispatch.run_id),
            run_id: Some(dispatch.run_id),
            kind: MessageType::Escalation.as_str(),
            subject,
            body: &body,
            thread: None,
            payload: Some(&payload),
            hop: 0,
            wake: true,
        },
        now,
    )
}

fn truncate_tail(text: &mut String) {
    let start = text.ceil_char_boundary(text.len().saturating_sub(MAX_TEXT));
    if start > 0 {
        text.replace_range(..start, "");
    }
}

pub(super) fn bounce(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    failure: &Failure<'_>,
    now: i64,
) -> Result<i64, StoreError> {
    let body = format!(
        "{} ({})\n{}\nFix the failure, then send worker_done again.",
        failure.summary,
        failure.key,
        tail(failure.output)
    );
    let payload = serde_json::json!({
        "check_key": failure.key, "verify_round": dispatch.bounce_count,
        "report_body": tail(failure.body)
    });
    messages::insert(
        tx,
        &NewMessage {
            sender: Address::Run(dispatch.run_id),
            recipient: Address::Dispatch(dispatch.id),
            run_id: Some(dispatch.run_id),
            kind: MessageType::Note.as_str(),
            subject: "Fix the failed task check",
            body: &body,
            thread: None,
            payload: Some(&payload),
            hop: 0,
            wake: true,
        },
        now,
    )
}
