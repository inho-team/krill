use std::env;
use std::io::{self, Read};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use clap::Args;
use krill_client::Client;
use krill_protocol::agent::{AGENT_SESSION_REPORT, AgentSession, AgentSessionReportParams};
use krill_protocol::api::{self, Empty, StatusReportParams, TermId};
use serde::Serialize;
use serde_json::Value;

use super::options;
use crate::agents::Agent;

// Leave room for process startup within the caller's two-second timeout.
const BUDGET: Duration = Duration::from_millis(1250);
const MAX_INPUT: u64 = 1 << 20;

#[derive(Args)]
pub(super) struct Hook {
    event: String,
    #[arg(long, value_enum, default_value = "claude")]
    agent: Agent,
}

pub(super) fn execute(args: Hook) {
    let Some(id) = env::var("KRILL_TERMINAL_ID")
        .ok()
        .and_then(|id| id.parse().ok())
    else {
        return;
    };
    let deadline = Instant::now() + BUDGET;
    let (send, receive) = mpsc::channel();
    // A blocked stdin read or socket operation must not keep the CLI process alive.
    if thread::Builder::new()
        .spawn(move || {
            report(&args, id, deadline);
            let _ = send.send(());
        })
        .is_ok()
    {
        let _ = receive.recv_timeout(deadline.saturating_duration_since(Instant::now()));
    }
}

fn report(args: &Hook, id: TermId, deadline: Instant) {
    let Ok(mut options) = options() else { return };
    options.autostart = false;
    options.connect_timeout = deadline.saturating_duration_since(Instant::now());
    let Ok(client) = Client::connect(&options) else {
        return;
    };
    let payload = payload();
    let Some((state, kind)) = status(&args.event, payload.as_ref()) else {
        return;
    };
    let body = format!("state={state}:app={}{kind}", args.agent.app());
    send(
        &client,
        api::STATUS_REPORT,
        &StatusReportParams { id, body },
        deadline,
    );
    if let Some(session) = payload.as_ref().and_then(|data| session(args.agent, data)) {
        send(
            &client,
            AGENT_SESSION_REPORT,
            &AgentSessionReportParams { id, session },
            deadline,
        );
    }
}

fn send(client: &Client, method: &str, params: &impl Serialize, deadline: Instant) {
    let remaining = deadline.saturating_duration_since(Instant::now());
    if !remaining.is_zero() {
        drop(client.call_with_timeout::<_, Empty>(method, params, remaining));
    }
}

fn payload() -> Option<Value> {
    let mut input = io::stdin().lock().take(MAX_INPUT);
    let mut payload = Vec::new();
    let _count = input.read_to_end(&mut payload).ok()?;
    serde_json::from_slice(&payload).ok()
}

fn session(agent: Agent, data: &Value) -> Option<AgentSession> {
    let session = AgentSession {
        agent: agent.kind(),
        session_id: data.get("session_id")?.as_str()?.to_owned(),
        transcript: data
            .get("transcript_path")
            .and_then(Value::as_str)
            .map(str::to_owned),
        codex_home: match agent {
            Agent::Claude => None,
            Agent::Codex => env::var("CODEX_HOME").ok().filter(|home| !home.is_empty()),
        },
    };
    session.is_valid().then_some(session)
}

fn status(event: &str, payload: Option<&Value>) -> Option<(&'static str, &'static str)> {
    match event {
        "Notification" => (payload?.get("notification_type")?.as_str()? == "permission_prompt")
            .then_some(("blocked", ":kind=permission")),
        "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "SubagentStart" => {
            Some(("working", ""))
        }
        "PermissionRequest" => Some(("blocked", ":kind=permission")),
        "Stop" | "StopFailure" => Some(("done", "")),
        "SessionStart" | "Interrupt" => Some(("idle", "")),
        _ => None,
    }
}
