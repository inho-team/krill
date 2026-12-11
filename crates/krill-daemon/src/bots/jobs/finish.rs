//! Records how a job run ended and tells the bot and the user.

use std::path::Path;

use krill_core::bots::inbox::{self, InboxKind, NewInbox};
use krill_core::bots::jobs::{self, JOB_NOT_FOUND, Job, Notify, RunStatus};
use krill_core::orch::messages::{self, Address, NewMessage};
use krill_core::store::{StoreError, Transaction};
use krill_core::transcript::{ReadOutcome, Reader};
use krill_protocol::agent::{AgentSession, ChatItem, ChatRole};
use krill_protocol::api::AgentKind;

use super::write;
use crate::bots::clock::wall_ms;
use crate::bots::look_around::one_line;
use crate::bots::memory;
use crate::runtime::{DomainEvent, TermId, diagnostic};
use crate::server::Server;

/// The reply a job gives when it has nothing worth reporting.
pub(crate) const SILENT: &str = "[SILENT]";
/// How much of the end of a transcript is read to find the final reply.
const TRANSCRIPT_WINDOW: u64 = 256 * 1024;
const READ_BATCH: usize = 256;

/// How a run ended, before its summary is read.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Outcome {
    /// Final status; never [`RunStatus::Running`].
    pub(crate) status: RunStatus,
    /// Why the run failed.
    pub(crate) reason: Option<String>,
    /// The session's terminal, whose transcript holds the final reply.
    pub(crate) terminal: Option<TermId>,
    /// Whether the bot had no captured shell environment.
    pub(crate) env_missing: bool,
    /// Whether the launch could have started without a confirmed terminal.
    pub(crate) launch_uncertain: bool,
}

impl Outcome {
    /// A failure with the given reason.
    pub(crate) fn failed(reason: impl Into<String>) -> Self {
        Self {
            status: RunStatus::Failed,
            reason: Some(reason.into()),
            terminal: None,
            env_missing: false,
            launch_uncertain: false,
        }
    }

    /// A run with no conclusive evidence of launch or exit.
    pub(crate) fn uncertain(reason: impl Into<String>) -> Self {
        Self {
            launch_uncertain: true,
            ..Self::failed(reason)
        }
    }

    /// A run that never started; it leaves the failure streak alone and posts nothing.
    pub(crate) fn skipped(reason: impl Into<String>) -> Self {
        Self {
            status: RunStatus::Skipped,
            ..Self::failed(reason)
        }
    }

    /// A failure because the bot has no captured shell environment.
    pub(crate) fn env_missing() -> Self {
        Self {
            env_missing: true,
            ..Self::failed("the bot has no captured shell environment")
        }
    }

    /// A session that ended with `status` and no extra reason.
    pub(crate) const fn ended(status: RunStatus, terminal: Option<TermId>) -> Self {
        Self {
            status,
            reason: None,
            terminal,
            env_missing: false,
            launch_uncertain: false,
        }
    }
}

/// Returns the last assistant message in the final part of a transcript.
fn last_reply(path: &Path, agent: AgentKind) -> Option<String> {
    let (mut reader, _whole) = Reader::open_tail_window(path, agent, TRANSCRIPT_WINDOW).ok()?;
    let mut last = None;
    while let Ok(ReadOutcome::Entries(entries)) = reader.read_available(READ_BATCH) {
        if entries.is_empty() {
            break;
        }
        for entry in entries {
            if let ChatItem::Message {
                role: ChatRole::Assistant,
                text,
            } = entry.item
            {
                last = Some(text);
            }
        }
    }
    last.map(|text| text.trim().to_owned())
        .filter(|text| !text.is_empty())
}

fn session_reply(session: &AgentSession) -> Option<String> {
    let path = session.transcript.as_deref()?;
    last_reply(Path::new(path), session.agent)
}

/// Text stored in `job_runs.summary`: the reply, with the failure reason first.
fn summary(outcome: &Outcome, reply: Option<&str>) -> Option<String> {
    match (outcome.reason.as_deref(), reply) {
        (Some(reason), Some(reply)) => Some(format!("{reason}\n\n{reply}")),
        (Some(reason), None) => Some(reason.to_owned()),
        (None, reply) => reply.map(str::to_owned),
    }
}

/// The user Inbox item a finished run produces, if any.
fn inbox_kind(notify: Notify, outcome: &Outcome, silent: bool) -> Option<InboxKind> {
    if outcome.env_missing {
        return Some(InboxKind::EnvMissing);
    }
    match (outcome.status, notify) {
        (RunStatus::Failed, Notify::Always | Notify::OnFailure) => Some(InboxKind::JobFailed),
        (RunStatus::Ok, Notify::Always) if !silent => Some(InboxKind::Notify),
        _ => None,
    }
}

fn inbox_title(kind: InboxKind, job: &Job) -> String {
    match kind {
        InboxKind::EnvMissing => format!(
            "Bot {0} has no captured shell environment; run krill bot set {0} --refresh-env",
            job.bot
        ),
        InboxKind::JobFailed => format!("Job {} of bot {} failed", job.name, job.bot),
        InboxKind::JobDisabled => format!(
            "Job {} of bot {} was turned off after repeated failures",
            job.name, job.bot
        ),
        _ => format!("Job {} of bot {} finished", job.name, job.bot),
    }
}

fn push(
    tx: &Transaction<'_>,
    job: &Job,
    kind: InboxKind,
    body: &str,
    now: i64,
) -> Result<i64, StoreError> {
    let item = inbox::push(
        tx,
        &NewInbox {
            decision_id: None,
            kind,
            title: &inbox_title(kind, job),
            body,
            ticket_id: None,
            job_id: Some(job.id),
            agenda_id: None,
            message_id: None,
            bot: Some(&job.bot),
        },
        now,
    )?;
    Ok(item.id)
}

/// Leaves the summary in the bot's Home Chat as a quiet note that does not wake it.
fn note(tx: &Transaction<'_>, job: &Job, status: RunStatus, text: &str) -> Result<(), StoreError> {
    let body = one_line(&format!("Job {} ({}): {text}", job.name, status.as_str()));
    let message = NewMessage {
        sender: Address::Bot(job.bot.clone()),
        recipient: Address::Bot(job.bot.clone()),
        run_id: None,
        kind: "note",
        subject: "",
        body: &body,
        thread: None,
        payload: None,
        hop: 0,
        wake: false,
    };
    let _sequence = messages::insert_pending(tx, &message, wall_ms())?;
    Ok(())
}

struct Closed {
    inbox: Vec<i64>,
    disabled: bool,
    work_log: Option<(String, String)>,
}

fn record(
    tx: &Transaction<'_>,
    (run, job_id): (i64, i64),
    outcome: &Outcome,
    reply: Option<&str>,
) -> Result<Closed, StoreError> {
    let now = wall_ms();
    let text = summary(outcome, reply);
    let finish = if outcome.launch_uncertain {
        jobs::finish_uncertain(tx, run, text.as_deref(), now)?
    } else {
        jobs::finish_run(tx, run, outcome.status, text.as_deref(), now)?
    };
    let mut closed = Closed {
        inbox: Vec::new(),
        disabled: finish.disabled,
        work_log: None,
    };
    let Some(job) = jobs::get(tx, job_id)? else {
        return Ok(closed);
    };
    let silent = outcome.status == RunStatus::Ok && reply == Some(SILENT);
    // A skipped run never started, so the bot has nothing to read about it.
    let quiet = silent || outcome.status == RunStatus::Skipped;
    if let Some(text) = text.as_deref().filter(|_| !quiet) {
        note(tx, &job, outcome.status, text)?;
    }
    let body = text.as_deref().unwrap_or_default();
    if let Some(kind) = inbox_kind(job.notify, outcome, silent) {
        closed.inbox.push(push(tx, &job, kind, body, now)?);
    }
    if finish.disabled {
        let resume = format!("Turn it back on with krill job resume {}.", job.id);
        closed
            .inbox
            .push(push(tx, &job, InboxKind::JobDisabled, &resume, now)?);
    }
    if !quiet
        && reply != Some(SILENT)
        && let Some(first) = body.lines().next()
    {
        let line = format!("[job {}] {first}", job.name);
        closed.work_log = Some((job.bot, line));
    }
    Ok(closed)
}

/// Ends a run, stores its summary and posts the note, Inbox items and events it calls for.
///
/// A run whose job was removed meanwhile is dropped silently.
pub(crate) fn close(server: &Server, run: i64, job: i64, outcome: &Outcome) {
    let session = outcome
        .terminal
        .and_then(|terminal| server.runtime.terminal(terminal).ok()?.session);
    let reply = session.as_ref().and_then(session_reply);
    match write(server, |tx| {
        record(tx, (run, job), outcome, reply.as_deref())
    }) {
        Ok(closed) => {
            if let Some(session) = &session
                && let Err(error) = write(server, |tx| super::record_session(tx, run, job, session))
            {
                diagnostic(format_args!(
                    "cannot save session for job {job} run {run}: {error}"
                ));
            }
            if let Some((bot, line)) = closed.work_log {
                memory::record_auto(server, &bot, &line);
            }
            server.runtime.publish_domain(DomainEvent::Job {
                id: job,
                run,
                status: outcome.status.as_str().into(),
            });
            for id in closed.inbox {
                server.schedule_inbox(id);
                server.runtime.publish_domain(DomainEvent::Inbox { id });
            }
            if closed.disabled {
                server.clock.rearm();
            }
        }
        Err(StoreError::Orchestration { code, .. }) if code == JOB_NOT_FOUND => {}
        Err(error) => diagnostic(format_args!("cannot finish job {job} run {run}: {error}")),
    }
}

/// Tells the user that a job session waits for them; the session keeps running.
pub(crate) fn report_blocked(server: &Server, job_id: i64, terminal: TermId) {
    let body = format!(
        "It is waiting for an answer. Attach with krill attach {}.",
        terminal.0
    );
    let pushed = write(server, |tx| {
        let Some(job) = jobs::get(tx, job_id)? else {
            return Ok(None);
        };
        push(tx, &job, InboxKind::JobBlocked, &body, wall_ms()).map(Some)
    });
    match pushed {
        Ok(Some(id)) => {
            server.schedule_inbox(id);
            server.runtime.publish_domain(DomainEvent::Inbox { id });
        }
        Ok(None) => {}
        Err(error) => diagnostic(format_args!("cannot report blocked job {job_id}: {error}")),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use serde_json::json;

    use super::*;

    #[test]
    fn inbox_follows_notify_setting() {
        let ok = Outcome::ended(RunStatus::Ok, None);
        let failed = Outcome::failed("boom");
        assert_eq!(
            inbox_kind(Notify::Always, &ok, false),
            Some(InboxKind::Notify)
        );
        assert_eq!(inbox_kind(Notify::Always, &ok, true), None);
        assert_eq!(inbox_kind(Notify::OnFailure, &ok, false), None);
        assert_eq!(
            inbox_kind(Notify::OnFailure, &failed, false),
            Some(InboxKind::JobFailed)
        );
        assert_eq!(inbox_kind(Notify::Never, &failed, false), None);
        assert_eq!(
            inbox_kind(Notify::Never, &Outcome::env_missing(), false),
            Some(InboxKind::EnvMissing)
        );
    }

    #[test]
    fn summary_puts_reason_before_reply() {
        let failed = Outcome::failed("timed out");
        assert_eq!(
            summary(&failed, Some("half done")).as_deref(),
            Some("timed out\n\nhalf done")
        );
        assert_eq!(summary(&failed, None).as_deref(), Some("timed out"));
        let ok = Outcome::ended(RunStatus::Ok, None);
        assert_eq!(summary(&ok, Some("done")).as_deref(), Some("done"));
        assert_eq!(summary(&ok, None), None);
    }

    #[test]
    fn last_reply_reads_final_assistant_text() {
        let dir = std::env::temp_dir().join(format!("krill-job-reply-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("t.jsonl");
        let lines = [
            json!({"type": "assistant", "message": {"content": [{"type": "text", "text": "first"}]}}),
            json!({"type": "assistant", "message": {"content": [{"type": "text", "text": " [SILENT]\n"}]}}),
            json!({"type": "user", "message": {"content": "thanks"}}),
        ];
        let body = lines
            .iter()
            .fold(String::new(), |text, line| text + &line.to_string() + "\n");
        fs::write(&path, body).unwrap();
        assert_eq!(
            last_reply(&path, AgentKind::Claude).as_deref(),
            Some(SILENT)
        );
        assert_eq!(
            last_reply(&dir.join("missing.jsonl"), AgentKind::Claude),
            None
        );
        drop(fs::remove_dir_all(&dir));
    }
}
