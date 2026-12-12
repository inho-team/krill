use std::fs;
use std::io::Write;
use std::time::{Duration, SystemTime};

use krill_client::{Client, ConnectOptions};
use krill_protocol::usage::{LimitFailure, LimitSourceKind};

use super::{Daemon, channel_id, json};

#[test]
fn claude_reports_and_codex_logs_become_limits() {
    let mut daemon = Daemon::stopped();
    let codex = daemon.home.join("codex");
    let day = codex.join("sessions/2026/12/09");
    fs::create_dir_all(&day).unwrap();
    let now = jiff::Timestamp::now();
    codex_log(&day.join("rollout-a.jsonl"), now, now.as_second() + 600);
    start_limits(&mut daemon, &codex);
    let mut client = daemon.client();
    let before = client.call("usage.limits", json!({}));
    assert_eq!(before["providers"][0]["provider"], "claude");
    assert_eq!(before["providers"][0]["windows"], json!([]));
    assert_eq!(before["providers"][0]["failure"], "no_report");
    let codex = &before["providers"][1];
    assert_eq!(codex["plan"], "pro");
    assert_eq!(
        codex["windows"],
        json!([{"window_minutes": 10080, "used_percent": 29.0, "resets_at": now.as_second() + 600}])
    );

    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let window =
        json!({"window_minutes": 300, "used_percent": 42.5, "resets_at": now.as_second() + 600});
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
    assert_eq!(first["indexing"], json!({"done": 0, "total": 0}));
    assert_eq!(client.event(events), json!({"type": "usage_indexed"}));
    let stats = client.call("usage.stats", query);
    assert!(stats.get("indexing").is_none());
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

#[test]
fn codex_read_failure_keeps_last_observation() {
    let mut daemon = Daemon::stopped();
    let codex = daemon.home.join("codex");
    let day = codex.join("sessions/2026/12/12");
    fs::create_dir_all(&day).unwrap();
    let rollout = day.join("rollout-a.jsonl");
    let now = jiff::Timestamp::now();
    let previous = now.checked_sub(jiff::Span::new().seconds(30)).unwrap();
    codex_log(&rollout, previous, now.as_second() + 600);
    start_limits(&mut daemon, &codex);
    let mut client = daemon.client();
    let first = client.call("usage.limits", json!({}));
    fs::remove_file(&rollout).unwrap();
    // Only a read observes the missing file. The file can return between reads.
    let recovered_log = day.join("rollout-b.jsonl");
    codex_log(&recovered_log, now, now.as_second() + 600);
    let recovered = client.call("usage.limits", json!({}));
    fs::remove_file(&recovered_log).unwrap();
    let failed = client.call("usage.limits", json!({}));
    fs::remove_dir_all(codex.join("sessions")).unwrap();
    fs::write(codex.join("sessions"), b"not a directory").unwrap();
    let typed = Client::connect(&ConnectOptions {
        paths: daemon.paths.clone(),
        daemon_exe: daemon.home.join("unused"),
        autostart: false,
        connect_timeout: Duration::from_secs(5),
    })
    .unwrap()
    .usage_limits()
    .unwrap();
    daemon.sigterm();
    daemon.wait();

    let first = &first["providers"][1];
    let failed = &failed["providers"][1];
    assert_eq!(first["windows"].as_array().unwrap().len(), 1);
    assert_eq!(failed["windows"], first["windows"]);
    assert_eq!(first["observed_ms"], previous.as_millisecond());
    assert_eq!(
        recovered["providers"][1]["observed_ms"],
        now.as_millisecond()
    );
    assert_eq!(
        failed["observed_ms"],
        recovered["providers"][1]["observed_ms"]
    );
    assert_eq!(failed["source"]["kind"], "codex_local_log");
    assert_eq!(failed["failure"], "no_log_limits");
    assert_eq!(
        typed.providers[1].failure,
        Some(LimitFailure::LogUnreadable)
    );
    assert_eq!(
        typed.providers[1].source.as_ref().unwrap().kind,
        LimitSourceKind::CodexLocalLog
    );
}

#[test]
fn codex_account_switch_drops_pre_switch_log() {
    let mut daemon = Daemon::stopped();
    let codex = daemon.home.join("codex");
    let day = codex.join("sessions/2026/12/12");
    fs::create_dir_all(&day).unwrap();
    let auth = codex.join("auth.json");
    fs::write(&auth, r#"{"tokens":{"account_id":"first"}} "#).unwrap();
    let now = jiff::Timestamp::now();
    fs::File::options()
        .write(true)
        .open(&auth)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(SystemTime::now() - Duration::from_secs(60)))
        .unwrap();
    let previous = now.checked_sub(jiff::Span::new().seconds(30)).unwrap();
    let rollout = day.join("rollout-a.jsonl");
    codex_log(&rollout, previous, now.as_second() + 600);
    start_limits(&mut daemon, &codex);
    let mut client = daemon.client();
    let first = client.call("usage.limits", json!({}));
    fs::write(&auth, r#"{"tokens":{"account_id":"second"}} "#).unwrap();
    // Touch the log without changing its event time.
    codex_log(&rollout, previous, now.as_second() + 600);
    let switched = client.call("usage.limits", json!({}));
    let updated = jiff::Timestamp::now();
    let mut old_session = fs::OpenOptions::new().append(true).open(&rollout).unwrap();
    writeln!(
        old_session,
        "\n{}",
        codex_line(updated, now.as_second() + 600)
    )
    .unwrap();
    let from_old_session = client.call("usage.limits", json!({}));
    codex_log(&day.join("rollout-b.jsonl"), updated, now.as_second() + 600);
    let next = client.call("usage.limits", json!({}));
    daemon.sigterm();
    daemon.wait();

    assert_eq!(
        first["providers"][1]["windows"].as_array().unwrap().len(),
        1
    );
    assert_eq!(switched["providers"][1]["windows"], json!([]));
    assert!(switched["providers"][1].get("observed_ms").is_none());
    assert_eq!(switched["providers"][1]["source"]["account_id"], "second");
    assert_eq!(from_old_session["providers"][1]["windows"], json!([]));
    assert_eq!(next["providers"][1]["windows"].as_array().unwrap().len(), 1);
}

#[test]
fn claude_failed_report_preserves_windows_until_expiry() {
    let mut daemon = Daemon::stopped();
    let codex = daemon.home.join("codex");
    let claude = daemon.home.join("claude");
    fs::create_dir(&claude).unwrap();
    let auth = claude.join(".claude.json");
    fs::write(&auth, r#"{"oauthAccount":{"accountUuid":"first"}}"#).unwrap();
    start_limits(&mut daemon, &codex);
    let mut client = daemon.client();
    let now = jiff::Timestamp::now().as_second();
    let valid = json!({"window_minutes": 10080, "used_percent": 39.0, "resets_at": now + 600});
    let past = json!({"window_minutes": 300, "used_percent": 83.0, "resets_at": now - 1});
    let _reported = client.call(
        "usage.report",
        json!({"provider": "claude", "windows": [past, valid]}),
    );
    let _failed = client.call(
        "usage.report",
        json!({"provider": "claude", "windows": [], "unavailable": true}),
    );
    let stale = client.call("usage.limits", json!({}));
    fs::write(&auth, r#"{"oauthAccount":{"accountUuid":"second"}}"#).unwrap();
    let switched = client.call("usage.limits", json!({}));
    daemon.sigterm();
    daemon.wait();

    assert_eq!(stale["providers"][0]["windows"], json!([valid]));
    assert_eq!(stale["providers"][0]["failure"], "report_unavailable");
    assert_eq!(stale["providers"][0]["source"]["kind"], "claude_hook");
    assert_eq!(stale["providers"][0]["source"]["account_id"], "first");
    assert_eq!(switched["providers"][0]["windows"], json!([]));
    assert_eq!(switched["providers"][0]["source"]["account_id"], "second");
}

#[test]
fn claude_runtime_override_replaces_the_previous_source() {
    let mut daemon = Daemon::stopped();
    let codex = daemon.home.join("codex");
    let other = daemon.home.join("claude-other");
    fs::create_dir(&other).unwrap();
    let config = other.join(".claude.json");
    fs::write(
        &config,
        json!({"projects": "a".repeat(512 * 1024), "oauthAccount": {"accountUuid":"other"}})
            .to_string(),
    )
    .unwrap();
    start_limits(&mut daemon, &codex);
    let mut client = daemon.client();
    let window = json!({"window_minutes": 300, "used_percent": 31.0});
    let _reported = client.call(
        "usage.report",
        json!({"provider": "claude", "windows": [window]}),
    );
    let _unavailable = client.call(
        "usage.report",
        json!({"provider": "claude", "windows": [], "runtime": other, "unavailable": true}),
    );
    let switched = client.call("usage.limits", json!({}));
    let _reported = client.call(
        "usage.report",
        json!({"provider": "claude", "windows": [window], "runtime": other}),
    );
    fs::write(&config, b"{").unwrap();
    let failed = client.call("usage.limits", json!({}));
    daemon.sigterm();
    daemon.wait();

    let switched = &switched["providers"][0];
    assert_eq!(
        switched["source"]["runtime"],
        json!(fs::canonicalize(other).unwrap())
    );
    assert_eq!(switched["source"]["account_id"], "other");
    assert_eq!(switched["windows"], json!([]));
    assert!(switched.get("observed_ms").is_none());
    assert_eq!(failed["providers"][0]["failure"], "source_unreadable");
    assert_eq!(failed["providers"][0]["source"]["account_id"], "other");
    assert_eq!(failed["providers"][0]["windows"], json!([window]));
}

fn start_limits(daemon: &mut Daemon, codex: &std::path::Path) {
    daemon.start_configured("rpc-test", |command, home| {
        let _command = command
            .env("CODEX_HOME", codex)
            .env("CLAUDE_CONFIG_DIR", home.join("claude"))
            .env("KRILL_BOTS_DIR", home.join("bots"));
    });
}

fn codex_log(path: &std::path::Path, at: jiff::Timestamp, reset: i64) {
    fs::write(path, codex_line(at, reset)).unwrap();
}

fn codex_line(at: jiff::Timestamp, reset: i64) -> String {
    json!({"timestamp": at.to_string(), "type": "event_msg", "payload": {
        "type":"token_count", "rate_limits": {
            "primary": {"used_percent": 29.0, "window_minutes": 10080, "resets_at": reset},
            "plan_type": "pro"
        }
    }})
    .to_string()
}
