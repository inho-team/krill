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
