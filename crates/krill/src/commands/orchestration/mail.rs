use std::io::{self, Write};
use std::path::PathBuf;
use std::sync::mpsc;
use std::thread;
use std::time::Duration;

use clap::Args;
use krill_protocol::orch as wire;
use serde_json::Value;

use super::{Session, read_text};
use crate::commands::{Error, RPC_TIMEOUT};

#[derive(Args)]
pub(super) struct Send {
    #[arg(long)]
    to: Option<String>,
    #[arg(long = "type", value_parser = message_type)]
    kind: wire::MessageType,
    #[arg(long)]
    subject: String,
    #[arg(
        long,
        conflicts_with = "body_file",
        required_unless_present = "body_file"
    )]
    body: Option<String>,
    #[arg(long)]
    body_file: Option<PathBuf>,
    #[arg(long)]
    task_id: Option<i64>,
    #[arg(long)]
    dispatch_id: Option<i64>,
    #[arg(long, value_parser = outcome)]
    outcome: Option<wire::WorkerOutcome>,
    #[arg(long, value_parser = reason)]
    reason: Option<wire::EscalationReason>,
}

#[derive(Args)]
pub(super) struct Reply {
    #[arg(long)]
    id: i64,
    #[arg(
        long,
        conflicts_with = "body_file",
        required_unless_present = "body_file"
    )]
    body: Option<String>,
    #[arg(long)]
    body_file: Option<PathBuf>,
}

#[derive(Args)]
pub(super) struct Check {
    #[arg(long)]
    peek: bool,
    #[command(flatten)]
    wait: Peek,
}

#[derive(Args)]
pub(super) struct Peek {
    #[arg(long, value_delimiter = ',', value_parser = message_type)]
    types: Vec<wire::MessageType>,
    #[arg(long, default_value_t = 100)]
    limit: u32,
    #[arg(long)]
    wait: bool,
    #[arg(long, requires = "wait", value_parser = clap::value_parser!(u64).range(..=1_800_000))]
    timeout_ms: Option<u64>,
}

#[derive(Args)]
pub(super) struct Inbox {
    #[arg(long = "to")]
    recipient: Option<String>,
    #[arg(long, default_value_t = 0)]
    after: i64,
    #[arg(long, default_value_t = 100)]
    limit: u32,
}

fn message_type(text: &str) -> Result<wire::MessageType, serde_json::Error> {
    serde_json::from_value(Value::String(text.into()))
}

fn outcome(text: &str) -> Result<wire::WorkerOutcome, serde_json::Error> {
    serde_json::from_value(Value::String(text.into()))
}

fn reason(text: &str) -> Result<wire::EscalationReason, serde_json::Error> {
    serde_json::from_value(Value::String(text.into()))
}

pub(super) fn send(session: &Session, args: Send) -> Result<Value, Error> {
    let key = session.key()?;
    let body = body(args.body, args.body_file)?;
    session.mutation(
        wire::SEND,
        &wire::Send {
            key: key.clone(),
            to: args.to,
            kind: args.kind,
            subject: args.subject,
            body,
            task_id: args.task_id,
            dispatch_id: args.dispatch_id,
            outcome: args.outcome,
            reason: args.reason,
        },
        &key,
    )
}

pub(super) fn reply(session: &Session, args: Reply) -> Result<Value, Error> {
    let key = session.key()?;
    let body = body(args.body, args.body_file)?;
    session.mutation(
        wire::REPLY,
        &wire::Reply {
            key: key.clone(),
            id: args.id,
            body,
        },
        &key,
    )
}

fn body(text: Option<String>, file: Option<PathBuf>) -> Result<String, Error> {
    read_text(text, file)?.ok_or_else(|| Error::usage("--body 또는 --body-file을 지정하세요"))
}

pub(super) fn check(session: &Session, args: Check) -> Result<Value, Error> {
    if args.peek {
        return peek(session, args.wait);
    }
    let key = session.key()?;
    let wait_ms = wait_ms(&args.wait);
    let params = wire::Check {
        key: key.clone(),
        types: args.wait.types,
        limit: args.wait.limit,
        wait_ms,
    };
    with_keepalive(wait_ms, || {
        session.mutation_with_timeout(wire::CHECK, &params, &key, timeout(wait_ms))
    })
}

pub(super) fn peek(session: &Session, args: Peek) -> Result<Value, Error> {
    let wait_ms = wait_ms(&args);
    let params = wire::Peek {
        caller: session.caller()?,
        types: args.types,
        limit: args.limit,
        wait_ms,
    };
    with_keepalive(wait_ms, || {
        session.read(wire::PEEK, &params, timeout(wait_ms))
    })
}

pub(super) fn inbox(session: &Session, args: Inbox) -> Result<Value, Error> {
    let recipient = match args.recipient {
        Some(to) => to,
        None => format!("term:{}", session.caller()?.terminal),
    };
    session.read(
        wire::INBOX,
        &wire::Inbox {
            recipient,
            after: args.after,
            limit: args.limit,
        },
        RPC_TIMEOUT,
    )
}

fn wait_ms(args: &Peek) -> Option<u64> {
    args.wait
        .then(|| args.timeout_ms.unwrap_or(wire::DEFAULT_WAIT_MS))
}

fn timeout(wait: Option<u64>) -> Duration {
    wait.map_or(RPC_TIMEOUT, |millis| Duration::from_millis(millis + 5000))
}

fn with_keepalive<T>(
    wait_ms: Option<u64>,
    operation: impl FnOnce() -> Result<T, Error>,
) -> Result<T, Error> {
    if wait_ms.is_none() {
        return operation();
    }
    thread::scope(|scope| {
        let (stop, events) = mpsc::channel::<()>();
        let _ticker = thread::Builder::new()
            .name("orch-keepalive".into())
            .spawn_scoped(scope, move || heartbeat(&events))?;
        let result = operation();
        drop(stop);
        result
    })
}

fn heartbeat(events: &mpsc::Receiver<()>) {
    while events.recv_timeout(Duration::from_secs(15)) == Err(mpsc::RecvTimeoutError::Timeout) {
        let mut stderr = io::stderr().lock();
        if writeln!(stderr, "{{\"_keepalive\":true}}")
            .and_then(|()| stderr.flush())
            .is_err()
        {
            break;
        }
    }
}
