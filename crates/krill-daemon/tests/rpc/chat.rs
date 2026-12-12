use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use krill_protocol::agent::{CHAT_HISTORY, CHAT_REPLY, CHAT_SUBSCRIBE};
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

#[test]
fn history_pages_before_the_live_tail_without_gaps() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let content: String = (0..250).map(|n| line(&n.to_string())).collect();
    let (id, path) = transcript(&daemon, &mut client, &content);
    let channel = subscribe(&mut client, &id, &path);
    let first_live = client.event(channel);
    assert_entry(&first_live, "50");
    let mut before = first_live["cursor"].clone();
    let mut messages = Vec::new();
    loop {
        let page = client.call(
            CHAT_HISTORY,
            json!({"id":id,"before":before,"max_bytes":1024}),
        );
        let mut texts: Vec<_> = page["entries"]
            .as_array()
            .unwrap()
            .iter()
            .map(|entry| entry["item"]["text"].as_str().unwrap().to_owned())
            .collect();
        assert!(serde_json::to_vec(&page).unwrap().len() <= 1024);
        texts.append(&mut messages);
        messages = texts;
        if page["before"].is_null() {
            break;
        }
        assert!(page["before"].as_u64() < before.as_u64());
        before = page["before"].clone();
    }
    assert_eq!(messages, (0..50).map(|n| n.to_string()).collect::<Vec<_>>());
    expect_entry(&mut client, channel, "51");
}

#[test]
fn confirmed_chat_reply_reports_partial_write() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "stty raw -echo; printf READY; sleep 10");
    let channel = client.attach(&id);
    let _ready = client.output(channel, b"READY");
    let text = "x".repeat(16 * 1024);
    let error = client
        .request(CHAT_REPLY, json!({"id":id,"text":text,"confirm":true}))
        .unwrap_err();
    assert_eq!(error.message, "terminal_input_write_failed");
    let written = error.data.unwrap()["written"].as_u64().unwrap();
    assert!((1..text.len() as u64 + 13).contains(&written));
}

#[test]
fn history_marks_large_records_and_resumes_an_incomplete_line() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let large = line(&"한".repeat(16_384));
    let content = format!("{}{}\n{large}", line("old"), "x".repeat((1 << 20) + 1));
    let unfinished = line("finished after the page");
    let (id, path) = transcript(
        &daemon,
        &mut client,
        &format!("{content}{}", unfinished.trim_end()),
    );
    let page = client.call(CHAT_HISTORY, json!({"id":id,"max_bytes":1024}));
    assert_eq!(page["resume"], content.len());
    assert!(serde_json::to_vec(&page).unwrap().len() <= 1024);
    let entries = page["entries"].as_array().unwrap();
    assert!(
        entries
            .iter()
            .any(|entry| { entry["truncated"] == true && entry["item"]["text"] == "" })
    );
    let newest = entries.last().unwrap();
    assert_eq!(newest["truncated"], true);
    let preview = newest["item"]["text"].as_str().unwrap();
    assert!(!preview.is_empty() && preview.chars().all(|c| c == '한'));

    let resume = client.call(CHAT_SUBSCRIBE, json!({"id":id,"cursor":page["resume"]}));
    let channel = channel_id(&resume);
    assert_eq!(client.event(channel), json!({"type":"caught_up"}));
    OpenOptions::new()
        .append(true)
        .open(path)
        .unwrap()
        .write_all(b"\n")
        .unwrap();
    expect_entry(&mut client, channel, "finished after the page");
}

#[test]
fn history_keeps_all_items_sharing_a_cursor_in_one_page() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let group = json!({"type":"assistant","message":{"content":[
        {"type":"text","text":"first part"}, {"type":"text","text":"second part"}]}});
    let content = format!("{}{group}\n{}", line("older"), line(&"a".repeat(600)));
    let (id, _) = transcript(&daemon, &mut client, &content);
    let first = client.call(CHAT_HISTORY, json!({"id":id,"max_bytes":1024}));
    assert_eq!(first["entries"].as_array().unwrap().len(), 1);
    let second = client.call(
        CHAT_HISTORY,
        json!({"id":id,"max_bytes":1024,"before":first["before"],"session":first["session"]}),
    );
    let entries = second["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 3);
    assert_eq!(entries[0]["item"]["text"], "older");
    assert_eq!(entries[1]["item"]["text"], "first part");
    assert_eq!(entries[2]["item"]["text"], "second part");
    assert_eq!(entries[1]["cursor"], entries[2]["cursor"]);
    assert_eq!(second["before"], Value::Null);
}

#[test]
fn confirmed_chat_reply_returns_receipt_and_reports_closed_input() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line; printf READ");
    let channel = client.attach(&id);
    let params = json!({"id":id,"text":"hello","confirm":true});
    assert_eq!(
        client.call(CHAT_REPLY, params.clone()),
        json!({"confirmed":true})
    );
    let _read = client.output(channel, b"READ");
    let exit = client.call("term.wait", json!({"id":id,"for":"exit"}));
    assert_eq!(exit["satisfied"], true);
    let closed = client.request(CHAT_REPLY, params).unwrap_err();
    assert_eq!(closed.message, "terminal_input_closed");
}
