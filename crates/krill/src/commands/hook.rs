use std::env;
use std::fs;
use std::io::{self, Read};
use std::path;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use clap::Args;
use krill_client::Client;
use krill_protocol::agent::{AGENT_SESSION_REPORT, AgentSession, AgentSessionReportParams};
use krill_protocol::api::{self, Empty, StatusReportParams, TermId};
use krill_protocol::usage::{self, LimitWindow, ReportParams, UsageProvider};
use serde::Serialize;
use serde_json::Value;

use super::options;
use crate::agents::Agent;

// Leave room for process startup within the caller's two-second timeout.
const BUDGET: Duration = Duration::from_millis(1250);
const MAX_INPUT: u64 = 1 << 20;
/// Hook event name for Claude's status line command.
const STATUS_LINE: &str = "statusline";
/// Claude refreshes its status line several times a second; report at most this often.
const STATUS_LINE_INTERVAL: Duration = Duration::from_secs(15);
const STATUS_LINE_STAMP: &str = "claude-statusline.stamp";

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
            if args.event == STATUS_LINE {
                statusline(deadline);
            } else {
                report(&args, id, deadline);
            }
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

fn statusline(deadline: Instant) {
    let windows = payload()
        .as_ref()
        .and_then(claude_windows)
        .unwrap_or_default();
    let Ok(mut options) = options() else { return };
    let stamp = options.paths.root.join(STATUS_LINE_STAMP);
    let recent = fs::metadata(&stamp)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| modified.elapsed().ok())
        .is_some_and(|age| age < STATUS_LINE_INTERVAL);
    if recent || fs::write(&stamp, b"").is_err() {
        return;
    }
    options.autostart = false;
    options.connect_timeout = deadline.saturating_duration_since(Instant::now());
    let Ok(client) = Client::connect(&options) else {
        return;
    };
    let report = ReportParams {
        provider: UsageProvider::Claude,
        unavailable: windows.is_empty(),
        windows,
        plan: None,
        runtime: claude_runtime(),
    };
    send(&client, usage::REPORT, &report, deadline);
}

fn claude_runtime() -> Option<String> {
    env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|dir| !dir.is_empty())
        .and_then(|dir| path::absolute(dir).ok())
        .or_else(|| env::home_dir().map(|home| home.join(".claude")))
        .and_then(|dir| dir.into_os_string().into_string().ok())
}

/// Reads `rate_limits` from Claude's status line input, as Claude 2.1.80 and later send it.
fn claude_windows(payload: &Value) -> Option<Vec<LimitWindow>> {
    let limits = payload.get("rate_limits")?;
    let windows: Vec<LimitWindow> = [("five_hour", 300), ("seven_day", 10_080)]
        .into_iter()
        .filter_map(|(key, window_minutes)| {
            let window = limits.get(key)?;
            let used_percent = window
                .get("used_percentage")
                .or_else(|| window.get("utilization"))?
                .as_f64()?;
            Some(LimitWindow {
                window_minutes,
                used_percent,
                resets_at: window.get("resets_at").and_then(Value::as_u64),
            })
        })
        .collect();
    (!windows.is_empty()).then_some(windows)
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::claude_windows;

    #[test]
    fn claude_status_line_limits_become_windows() {
        let payload = json!({"rate_limits": {
            "five_hour": {"used_percentage": 42.5, "resets_at": 1_797_000_000},
            "seven_day": {"utilization": 10}
        }});
        let windows = claude_windows(&payload).unwrap();
        assert_eq!(windows.len(), 2);
        assert_eq!(
            (windows[0].window_minutes, windows[0].resets_at),
            (300, Some(1_797_000_000))
        );
        assert_eq!(
            (windows[1].window_minutes, windows[1].resets_at),
            (10_080, None)
        );
        assert!(claude_windows(&json!({"model": {}})).is_none());
    }
}
