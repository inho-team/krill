use std::fs;
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::agent::{AGENT_SESSION_REPORT, PROMPT_ANSWER};
use krill_protocol::wire::Kind;
use serde_json::{Value, json};

use super::{Client, Daemon, channel_id};

fn session(id: &Value, session_id: &str) -> Value {
    json!({"id": id, "session": {"agent":"claude","session_id":session_id}})
}

#[test]
fn agent_session_rejects_invalid_claude_transcript_paths() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let wrong_type = daemon.home.join("messages.txt");
    let directory = daemon.home.join("directory.jsonl");
    let missing = daemon.home.join("missing.jsonl");
    fs::write(&wrong_type, "").unwrap();
    fs::create_dir(&directory).unwrap();
    for path in [&wrong_type, &directory, &missing] {
        let err = client
            .request(
                AGENT_SESSION_REPORT,
                json!({
                    "id":id, "session":{"agent":"claude","session_id":"valid","transcript":path}
                }),
            )
            .unwrap_err();
        assert_eq!(err.code, -32602);
    }
}

#[test]
fn agent_session_confines_codex_paths_to_sessions_directory() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let home = daemon.home.join("codex");
    let sessions = home.join("sessions");
    fs::create_dir_all(&sessions).unwrap();
    let outside = daemon.home.join("outside.jsonl");
    fs::write(&outside, "").unwrap();
    let escaped = sessions.join("escape");
    std::os::unix::fs::symlink(&daemon.home, &escaped).unwrap();
    for path in [&outside, &escaped.join("outside.jsonl")] {
        let err = client.request(AGENT_SESSION_REPORT, json!({
            "id":id, "session":{"agent":"codex","session_id":"valid","codex_home":home,"transcript":path}
        })).unwrap_err();
        assert_eq!(err.code, -32602);
    }
    let inside = sessions.join("inside.jsonl");
    fs::write(&inside, "").unwrap();
    assert_eq!(client.call(AGENT_SESSION_REPORT, json!({
        "id":id, "session":{"agent":"codex","session_id":"valid","codex_home":home,"transcript":inside}
    })), json!({}));
}

#[test]
fn codex_transcript_resolved_from_session_id() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let home = daemon.home.join("codex");
    let folder = home.join("sessions/2026/12/09");
    fs::create_dir_all(&folder).unwrap();
    let transcript = folder.join("rollout-2026-12-09T00-00-00-s1.jsonl");
    fs::write(&transcript, "").unwrap();
    let _reported = client.call(AGENT_SESSION_REPORT, json!({
        "id":id, "session":{"agent":"codex", "session_id":"s1","transcript":null,"codex_home":home}
    }));
    assert_eq!(
        client.call("ls", json!({}))["terms"][0]["session"]["transcript"],
        json!(transcript)
    );
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    daemon.start("replacement");
    let ls = daemon.client().call("ls", json!({}));
    assert_eq!(ls["terms"][0]["session"]["transcript"], json!(transcript));
}

#[test]
fn codex_prefers_newest_date_before_scan_limit() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let home = daemon.home.join("codex");
    let older = home.join("sessions/2026/01/01");
    fs::create_dir_all(&older).unwrap();
    for n in 0..6000 {
        fs::write(older.join(format!("rollout-unrelated-{n}.jsonl")), "").unwrap();
    }
    let newer = home.join("sessions/2026/12/09");
    fs::create_dir_all(&newer).unwrap();
    let transcript = newer.join("rollout-2026-12-09T00-00-00-target.jsonl");
    fs::write(&transcript, "").unwrap();
    let _report = client.call(
        AGENT_SESSION_REPORT,
        json!({
            "id":id, "session":{"agent":"codex","session_id":"target","codex_home":home}
        }),
    );
    assert_eq!(
        client.call("ls", json!({}))["terms"][0]["session"]["transcript"],
        json!(transcript)
    );
}

#[test]
fn non_bot_session_report_does_not_write_bot_sessions() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    // Open the daemon's lazy database connection before another process holds the writer lock.
    let _bots = client.call("bots.bot_list", json!({"include_archived": false}));
    let mut store = krill_core::store::Store::open(&daemon.paths.db()).unwrap();
    let (send, receive) = std::sync::mpsc::channel();

    // A separate writer prevents BEGIN IMMEDIATE, but WAL readers can still classify the terminal.
    let reported = thread::scope(|scope| {
        store
            .write(|_| {
                let _report = scope.spawn(move || {
                    let result = client.request(AGENT_SESSION_REPORT, session(&id, "non-bot"));
                    send.send(result).unwrap();
                });
                Ok(receive.recv_timeout(Duration::from_secs(3)))
            })
            .unwrap()
    });
    assert_eq!(
        reported
            .expect("the session report waited for the database writer")
            .unwrap(),
        json!({})
    );
    let rows: i64 = store
        .tx(|tx| Ok(tx.query_row("SELECT count(*) FROM bot_sessions", [], |row| row.get(0))?))
        .unwrap();
    assert_eq!(rows, 0);
}

#[test]
fn invalid_session_id_rejected() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let err = client
        .request(AGENT_SESSION_REPORT, session(&id, "../x"))
        .unwrap_err();
    assert_eq!(err.code, -32602);
}

#[test]
fn session_change_emits_agent_event() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(client.event(events)["type"], "snapshot");
    for session_id in ["s1", "s1", "s2"] {
        let _reported = client.call(AGENT_SESSION_REPORT, session(&id, session_id));
    }
    let _next = client.call("status.report", json!({"id":id,"body":"state=working"}));
    assert_eq!(client.event(events), json!({"type":"agent","id":id}));
    assert_eq!(client.event(events), json!({"type":"agent","id":id}));
    assert_eq!(client.event(events)["type"], "status");
}

fn blocked_prompt(daemon: &Daemon, client: &mut Client) -> (Value, u32, u32) {
    let mut params = daemon.run_params(
        r#"stty -echo -icanon min 1 time 0
        printf 'Bash command\n  echo first\nDo you want to proceed?\n  1. Yes\n  2. No\n'
        while digit=$(dd bs=1 count=1 2>/dev/null) && [ -n "$digit" ]; do
            if [ "$digit" = c ]; then
                printf '\033[2J\033[HDo you want to proceed?\n  1. Yes\n  2. Changed\n'
            elif [ "$digit" = d ]; then
                printf '\033[2J\033[HBash command\n  echo second\nDo you want to proceed?\n  1. Yes\n  2. No\n'
            else
                printf '<%s>\n' "$digit"
            fi
        done"#,
    );
    let _previous = params
        .as_object_mut()
        .unwrap()
        .insert("agent".into(), json!("claude"));
    let id = client.call("run", params).get("id").unwrap().clone();
    let pty = client.attach(&id);
    let _output = client.output(pty, b"2. No");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(client.event(events).get("type"), Some(&json!("snapshot")));
    let _blocked = client.call("status.report", json!({"id":id,"body":"state=blocked"}));
    assert_eq!(client.event(events).get("type"), Some(&json!("status")));
    assert_eq!(client.event(events), json!({"type":"agent","id":id}));
    assert_eq!(
        client
            .call("ls", json!({}))
            .pointer("/terms/0/prompt/options/1"),
        Some(&json!({"index":2,"label":"No"}))
    );
    (id, pty, events)
}

#[test]
fn answer_sends_digit_when_fingerprint_matches() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, pty, events) = blocked_prompt(&daemon, &mut client);
    let expect = fingerprint(&mut client);
    assert_eq!(expect.len(), 16);
    assert!(expect.bytes().all(|byte| byte.is_ascii_hexdigit()));
    assert_eq!(
        client.call(PROMPT_ANSWER, json!({"id":id,"index":2,"expect":expect})),
        json!({})
    );
    let _output = client.output(pty, b"<2>");
    assert_eq!(client.event(events), json!({"type":"agent","id":id}));
    let _working = client.call("status.report", json!({"id":id,"body":"state=working"}));
    assert_eq!(client.event(events)["type"], "status");
    assert!(client.call("ls", json!({}))["terms"][0]["prompt"].is_null());
}

#[test]
fn answer_rejects_changed_prompt() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, pty, _events) = blocked_prompt(&daemon, &mut client);
    let expect = fingerprint(&mut client);
    client.send(pty, Kind::Data, b"c".to_vec());
    let _changed = client.output(pty, b"2. Changed");
    let err = client
        .request(PROMPT_ANSWER, json!({"id":id,"index":2,"expect":expect}))
        .unwrap_err();
    assert_eq!((err.code, err.message.as_str()), (-32012, "prompt_changed"));
    client.send(pty, Kind::Data, b"x".to_vec());
    let output = client.output(pty, b"<x>");
    assert!(!output.windows(3).any(|bytes| bytes == b"<2>"));
}

fn fingerprint(client: &mut Client) -> String {
    client
        .call("ls", json!({}))
        .pointer("/terms/0/prompt/fingerprint")
        .and_then(Value::as_str)
        .unwrap_or("No")
        .to_owned()
}

#[test]
fn answer_rejects_new_command_with_same_labels() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, pty, _events) = blocked_prompt(&daemon, &mut client);
    let expect = fingerprint(&mut client);
    client.send(pty, Kind::Data, b"d".to_vec());
    let _changed = client.output(pty, b"echo second");
    let error = client
        .request(PROMPT_ANSWER, json!({"id":id,"index":2,"expect":expect}))
        .unwrap_err();
    assert_eq!(error.code, -32012);
}

#[test]
fn answer_consumes_prompt_before_a_second_answer() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, _pty, _events) = blocked_prompt(&daemon, &mut client);
    let expect = fingerprint(&mut client);
    let answer = json!({"id":id,"index":2,"expect":expect});
    assert_eq!(client.call(PROMPT_ANSWER, answer.clone()), json!({}));
    let error = client.request(PROMPT_ANSWER, answer).unwrap_err();
    assert_eq!(error.code, -32012);
    assert!(
        client
            .call("ls", json!({}))
            .pointer("/terms/0/prompt")
            .is_none()
    );
}

#[test]
fn repeated_blocked_report_refreshes_dialog() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, pty, _events) = blocked_prompt(&daemon, &mut client);
    let first = fingerprint(&mut client);
    client.send(pty, Kind::Data, b"d".to_vec());
    let _changed = client.output(pty, b"echo second");
    let _report = client.call("status.report", json!({"id":id,"body":"state=blocked"}));
    wait_for_prompt(&mut client, "echo second");
    assert_ne!(fingerprint(&mut client), first);
}

#[test]
fn blocked_prompt_retries_after_empty_screen() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        r"stty -echo; echo ready; read -r line
        printf 'Bash command\n  echo late\nDo you want to proceed?\n  1. Yes\n  2. No\n'
        read -r line",
    );
    let pty = client.attach(&id);
    let _ready = client.output(pty, b"ready");
    let _report = client.call(
        "status.report",
        json!({"id":id,"body":"state=blocked:app=claude-code"}),
    );
    thread::sleep(Duration::from_millis(500));
    assert!(
        client
            .call("ls", json!({}))
            .pointer("/terms/0/prompt")
            .is_none()
    );
    client.send(pty, Kind::Data, b"draw\n".to_vec());
    let _dialog = client.output(pty, b"2. No");
    wait_for_prompt(&mut client, "echo late");
}

fn wait_for_prompt(client: &mut Client, command: &str) {
    let deadline = Instant::now() + Duration::from_secs(4);
    loop {
        let listing = client.call("ls", json!({}));
        if listing
            .pointer("/terms/0/prompt/body")
            .and_then(Value::as_array)
            .is_some_and(|body| body.iter().any(|line| line.as_str() == Some(command)))
        {
            return;
        }
        assert!(Instant::now() < deadline, "prompt never showed {command}");
        thread::sleep(Duration::from_millis(25));
    }
}
