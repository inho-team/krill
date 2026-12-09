use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use krill_protocol::agent::{CHAT_REPLY, CHAT_SUBSCRIBE};
use serde_json::{Value, json};

use super::{Client, Daemon, channel_id};

fn line(text: &str) -> String {
    format!(
        "{}\n",
        json!({"type":"user","message":{"role":"user","content":text}})
    )
}

#[expect(clippy::unwrap_used, reason = "The test transcript must be writable")]
fn append(path: &Path, text: &str) {
    OpenOptions::new()
        .append(true)
        .open(path)
        .unwrap()
        .write_all(line(text).as_bytes())
        .unwrap();
}

fn register(client: &mut Client, id: &Value, path: &Path, session: &str) {
    let _report = client.call(
        "agent.session.report",
        json!({
            "id":id, "session":{"agent":"claude", "session_id":session, "transcript":path}
        }),
    );
}

#[expect(clippy::unwrap_used, reason = "The test transcript must be writable")]
fn transcript(daemon: &Daemon, client: &mut Client, content: &str) -> (Value, PathBuf) {
    let id = daemon.run(client, "read -r line");
    let path = daemon.home.join("chat.jsonl");
    fs::write(&path, content).unwrap();
    register(client, &id, &path, "first");
    (id, path)
}

fn subscribe(client: &mut Client, id: &Value, path: &Path) -> u32 {
    let result = client.call(CHAT_SUBSCRIBE, json!({"id":id}));
    assert_eq!(result.get("transcript"), Some(&json!(path)));
    channel_id(&result)
}

fn expect_entry(client: &mut Client, channel: u32, text: &str) {
    assert_entry(&client.event(channel), text);
}

// The daemon may observe the file between truncation and the new write, so a
// `caught_up` for the empty file can precede the first entry after a reset.
fn expect_entry_after_reset(client: &mut Client, channel: u32, text: &str) {
    let mut data = client.event(channel);
    while data == json!({"type":"caught_up"}) {
        data = client.event(channel);
    }
    assert_entry(&data, text);
}

fn assert_entry(data: &Value, text: &str) {
    assert_eq!(data.get("type"), Some(&json!("entry")));
    assert_eq!(
        data.get("item"),
        Some(&json!({"type":"message","role":"user","text":text}))
    );
    assert!(data.get("cursor").and_then(Value::as_u64).is_some());
}

#[test]
fn subscribe_sends_tail_then_caught_up() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let text: String = (0..250).map(|n| line(&n.to_string())).collect();
    let (id, path) = transcript(&daemon, &mut client, &text);
    let channel = subscribe(&mut client, &id, &path);
    for n in 50..250 {
        expect_entry(&mut client, channel, &n.to_string());
    }
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
}

#[test]
fn subscribe_seeks_past_large_metadata_prefix() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let path = daemon.home.join("large-chat.jsonl");
    let mut file = fs::File::create(&path).unwrap();
    let metadata = "{\"type\":\"system\"}\n".repeat(65_536);
    for _ in 0..48 {
        file.write_all(metadata.as_bytes()).unwrap();
    }
    for n in 0..250 {
        file.write_all(line(&n.to_string()).as_bytes()).unwrap();
    }
    drop(file);
    register(&mut client, &id, &path, "large");
    let start = Instant::now();
    let channel = subscribe(&mut client, &id, &path);
    assert!(
        start.elapsed() < Duration::from_secs(2),
        "{:?}",
        start.elapsed()
    );
    for n in 50..250 {
        expect_entry(&mut client, channel, &n.to_string());
    }
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
}

#[test]
fn subscribe_widens_window_to_find_older_entries() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let content = format!(
        "{}{}\n{}",
        line("before"),
        "x".repeat(5 << 20),
        line("after")
    );
    let (id, path) = transcript(&daemon, &mut client, &content);
    let channel = subscribe(&mut client, &id, &path);
    expect_entry(&mut client, channel, "before");
    expect_entry(&mut client, channel, "after");
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
}

#[test]
fn appended_lines_arrive_after_status_event() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, path) = transcript(&daemon, &mut client, "");
    let channel = subscribe(&mut client, &id, &path);
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
    let _barrier = client.call("status", json!({}));
    append(&path, "after status");
    let start = Instant::now();
    let _status = client.call("status.report", json!({"id":id,"body":"state=working"}));
    client
        .stream
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    expect_entry(&mut client, channel, "after status");
    assert!(start.elapsed() < Duration::from_secs(1));
}

#[test]
fn appended_lines_arrive_without_events() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, path) = transcript(&daemon, &mut client, "");
    let channel = subscribe(&mut client, &id, &path);
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
    let _barrier = client.call("status", json!({}));
    append(&path, "without status");
    client
        .stream
        .set_read_timeout(Some(Duration::from_secs(3)))
        .unwrap();
    expect_entry(&mut client, channel, "without status");
}

#[test]
fn truncated_file_sends_reset() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, path) = transcript(&daemon, &mut client, &line("old transcript content"));
    let channel = subscribe(&mut client, &id, &path);
    expect_entry(&mut client, channel, "old transcript content");
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
    fs::write(&path, line("new")).unwrap();
    assert_eq!(client.event(channel), json!({"type":"reset"}));
    expect_entry_after_reset(&mut client, channel, "new");
}

#[test]
fn session_change_sends_reset_and_reads_new_file() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let (id, path) = transcript(&daemon, &mut client, &line("old"));
    let channel = subscribe(&mut client, &id, &path);
    expect_entry(&mut client, channel, "old");
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
    let replacement = daemon.home.join("replacement.jsonl");
    fs::write(&replacement, line("replacement")).unwrap();
    register(&mut client, &id, &replacement, "second");
    assert_eq!(client.event(channel), json!({"type":"reset"}));
    expect_entry_after_reset(&mut client, channel, "replacement");
}

#[test]
fn reply_wraps_bracketed_paste() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    // PTY echo preserves UTF-8 even when cat -v escapes the high bytes.
    let id = daemon.run(&mut client, "stty echo echoctl; echo ready; exec cat -v");
    let channel = client.attach(&id);
    let _ready = client.output(channel, b"ready");
    assert_eq!(
        client.call(CHAT_REPLY, json!({"id":id,"text":"안녕\n둘째 줄"})),
        json!({})
    );
    let output = client.output(channel, b"^[[201~\r\n");
    let first = "^[[200~안녕".as_bytes();
    assert!(output.windows(first.len()).any(|chunk| chunk == first));
}

#[test]
fn no_session_is_error() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let error = client
        .request(CHAT_SUBSCRIBE, json!({"id":id}))
        .unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32013, "no_transcript")
    );
}

#[test]
fn reply_rejects_blocked_terminal() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let _status = client.call("status.report", json!({"id":id,"body":"state=blocked"}));
    let error = client
        .request(CHAT_REPLY, json!({"id":id,"text":"1"}))
        .unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32015, "prompt_pending")
    );
}

#[test]
fn reply_rejects_paste_terminator_and_control_characters() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    for text in ["\x1b[201~1", "\r", "\0", "\x7f"] {
        let error = client
            .request(CHAT_REPLY, json!({"id":id,"text":text}))
            .unwrap_err();
        assert_eq!(error.code, -32602);
    }
}
