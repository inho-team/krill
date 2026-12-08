use std::env;
use std::io::{self, Read};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use clap::Args;
use krill_client::Client;
use krill_protocol::api::{self, Empty, StatusReportParams, TermId};
use serde::Deserialize;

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

#[derive(Deserialize)]
struct Notification {
    notification_type: String,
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
    let Some((state, kind)) = status(&args.event) else {
        return;
    };
    let remaining = deadline.saturating_duration_since(Instant::now());
    if !remaining.is_zero() {
        let body = format!("state={state}:app={}{kind}", args.agent.app());
        drop(client.call_with_timeout::<_, Empty>(
            api::STATUS_REPORT,
            &StatusReportParams { id, body },
            remaining,
        ));
    }
}

fn status(event: &str) -> Option<(&'static str, &'static str)> {
    let mut input = io::stdin().lock().take(MAX_INPUT);
    if event == "Notification" {
        let mut payload = Vec::new();
        let _count = input.read_to_end(&mut payload).ok()?;
        let data: Notification = serde_json::from_slice(&payload).ok()?;
        return (data.notification_type == "permission_prompt")
            .then_some(("blocked", ":kind=permission"));
    }

    drop(io::copy(&mut input, &mut io::sink()));
    match event {
        "UserPromptSubmit" | "PreToolUse" | "PostToolUse" | "SubagentStart" => {
            Some(("working", ""))
        }
        "PermissionRequest" => Some(("blocked", ":kind=permission")),
        "Stop" | "StopFailure" => Some(("done", "")),
        "SessionStart" | "Interrupt" => Some(("idle", "")),
        _ => None,
    }
}
