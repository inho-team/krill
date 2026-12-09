use std::fs;

use super::{Daemon, channel_id, json};

#[test]
fn claude_reports_and_codex_logs_become_limits() {
    let mut daemon = Daemon::stopped();
    let codex = daemon.home.join("codex");
    let day = codex.join("sessions/2026/12/09");
    fs::create_dir_all(&day).unwrap();
    fs::write(
        day.join("rollout-a.jsonl"),
        r#"{"type":"event_msg","payload":{"type":"token_count","rate_limits":{"primary":{"used_percent":29.0,"window_minutes":10080,"resets_at":1797214980},"secondary":null,"plan_type":"pro"}}}"#,
    )
    .unwrap();
    daemon.start_configured("rpc-test", |command, _| {
        let _command = command.env("CODEX_HOME", &codex);
    });
    let mut client = daemon.client();
    let before = client.call("usage.limits", json!({}));
    assert_eq!(
        before["providers"][0],
        json!({"provider": "claude", "windows": []})
    );
    let codex = &before["providers"][1];
    assert_eq!(codex["plan"], "pro");
    assert_eq!(
        codex["windows"],
        json!([{"window_minutes": 10080, "used_percent": 29.0, "resets_at": 1_797_214_980_u64}])
    );

    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let window =
        json!({"window_minutes": 300, "used_percent": 42.5, "resets_at": 1_797_000_000_u64});
    let _reported = client.call(
        "usage.report",
        json!({"provider": "claude", "windows": [window]}),
    );
    assert_eq!(
        client.event(events),
        json!({"type": "usage", "provider": "claude"})
    );
    let after = client.call("usage.limits", json!({}));
    assert_eq!(after["providers"][0]["windows"], json!([window]));
    assert!(after["providers"][0]["observed_ms"].as_u64().is_some());

    let rejected = client
        .request("usage.report", json!({"provider": "codex", "windows": []}))
        .unwrap_err();
    assert_eq!(rejected.code, -32602);
}

#[test]
fn stats_index_session_logs_in_the_background() {
    let mut daemon = Daemon::stopped();
    let claude = daemon.home.join("claude");
    let project = claude.join("projects/demo");
    fs::create_dir_all(&project).unwrap();
    fs::write(
        project.join("s.jsonl"),
        concat!(
            r#"{"type":"assistant","timestamp":"2026-12-09T01:00:00.000Z","cwd":"/work/demo","sessionId":"s","message":{"id":"m","model":"claude-x","usage":{"input_tokens":7,"output_tokens":3}}}"#,
            "\n"
        ),
    )
    .unwrap();
    let codex = daemon.home.join("codex");
    daemon.start_configured("rpc-test", |command, _| {
        let _command = command
            .env("CLAUDE_CONFIG_DIR", &claude)
            .env("CODEX_HOME", &codex);
    });
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let query =
        json!({"kind": "tokens", "by": "model", "since": "2026-12-01", "until": "2026-12-31"});
    let first = client.call("usage.stats", query.clone());
    assert!(first.get("indexing").is_some());
    assert_eq!(client.event(events), json!({"type": "usage_indexed"}));
    let stats = client.call("usage.stats", query);
    assert_eq!(stats["rows"][0]["key"], "claude-x");
    assert_eq!(
        (
            stats["rows"][0]["input"].clone(),
            stats["rows"][0]["output"].clone()
        ),
        (json!(7), json!(3))
    );

    let invalid = client
        .request("usage.stats", json!({"kind": "hooks", "by": "model"}))
        .unwrap_err();
    assert_eq!(invalid.code, -32602);
}
