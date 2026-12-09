//! Normalization and bounded JSONL reading against sanitized agent transcripts.

use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};

use krill_core::transcript::{MAX_LINE, ReadOutcome, Reader, parse_line};
use krill_protocol::agent::{ChatEntry, ChatItem, ChatRole};
use krill_protocol::api::AgentKind;
use serde_json::json;

fn message(role: ChatRole, text: &str) -> ChatItem {
    ChatItem::Message {
        role,
        text: text.to_owned(),
    }
}

fn tool(name: &str, summary: &str) -> ChatItem {
    ChatItem::ToolCall {
        name: name.to_owned(),
        summary: summary.to_owned(),
    }
}

fn result(summary: &str, error: bool) -> ChatItem {
    ChatItem::ToolResult {
        name: None,
        summary: summary.to_owned(),
        error,
    }
}

fn assert_items(agent: AgentKind, fixture: &str, expected: &[Option<ChatItem>]) {
    assert_eq!(fixture.lines().count(), expected.len());
    for (index, (line, item)) in fixture.lines().zip(expected).enumerate() {
        let actual = parse_line(agent, line.as_bytes());
        assert_eq!(actual.first(), item.as_ref(), "fixture line {}", index + 1);
        assert_eq!(actual.len(), usize::from(item.is_some()));
    }
}

#[test]
fn claude_lines_map_to_items() {
    use ChatRole::{Assistant, User};
    assert_items(
        AgentKind::Claude,
        include_str!("fixtures/transcript/claude-2.1.332.jsonl"),
        &[
            None,
            Some(message(User, "[user 1]")),
            None,
            Some(tool("Read", "[file]")),
            Some(result("[result 1]", false)),
            Some(message(Assistant, "[assistant 1]")),
            Some(message(User, "[user 2]")),
            Some(tool("Bash", "[command]")),
            Some(result("[result 2]", true)),
            Some(tool("AskUserQuestion", "AskUserQuestion")),
            Some(result("[result 3]", false)),
            Some(message(Assistant, "[assistant 2]")),
        ],
    );
}

#[test]
fn codex_lines_map_to_items() {
    use ChatRole::{Assistant, User};
    assert_items(
        AgentKind::Codex,
        include_str!("fixtures/transcript/codex-0.174.0.jsonl"),
        &[
            None,
            None,
            Some(message(User, "[user 1]")),
            Some(message(Assistant, "[assistant 1]")),
            Some(tool("exec", "[command 1]")),
            Some(result("[result 1]", false)),
            Some(message(Assistant, "[assistant 2]")),
            Some(message(User, "[user 2]")),
            Some(tool("exec", "[command 2]")),
            Some(result("aborted by user", true)),
            Some(tool("request_user_input", "request_user_input")),
            Some(result("aborted by user", true)),
        ],
    );
}

#[test]
fn unknown_lines_are_ignored() {
    for agent in [AgentKind::Claude, AgentKind::Codex] {
        for line in [
            br#"{"type":"unknown"}"#.as_slice(),
            br#"{"type":"session_meta"}"#,
            br#"{"type":"event_msg","payload":{"type":"user_message","message":"duplicate"}}"#,
        ] {
            assert!(parse_line(agent, line).is_empty());
        }
    }
}

#[test]
fn oversized_and_broken_lines_are_skipped() {
    let file = Transcript::new();
    let a = user_line("one");
    let b = user_line("two");
    let large = format!("{}\n", "x".repeat(MAX_LINE + 1));
    let contents = format!("{a}{large}broken json\n{b}");
    fs::write(&file.0, &contents).unwrap();
    let mut reader = file.open(0);
    let entries = entries(&mut reader, 10);
    assert_eq!(
        entries.iter().map(|entry| entry.cursor).collect::<Vec<_>>(),
        [a.len() as u64, contents.len() as u64]
    );
    assert_eq!(
        entries
            .into_iter()
            .map(|entry| entry.item)
            .collect::<Vec<_>>(),
        [
            message(ChatRole::User, "one"),
            message(ChatRole::User, "two")
        ]
    );
}

#[test]
fn reader_resumes_from_cursor() {
    let file = Transcript::new();
    let text: String = ["one", "two", "three", "four"]
        .into_iter()
        .map(user_line)
        .collect();
    fs::write(&file.0, text).unwrap();
    let initial = entries(&mut file.open(0), 3);
    assert_eq!(initial.len(), 3);
    let last = initial.last().unwrap();
    assert_eq!(last.at.as_deref(), Some("2026-12-09T00:00:00Z"));
    let resumed = entries(&mut file.open(last.cursor), 10);
    assert_eq!(resumed.len(), 1);
    assert_eq!(resumed[0].item, message(ChatRole::User, "four"));
}

#[test]
fn reader_detects_truncation() {
    let file = Transcript::new();
    fs::write(&file.0, user_line("old long session")).unwrap();
    let mut reader = file.open(0);
    assert_eq!(entries(&mut reader, 1).len(), 1);
    fs::write(&file.0, user_line("new")).unwrap();
    assert!(matches!(
        reader.read_available(1).unwrap(),
        ReadOutcome::Reset
    ));
    assert_eq!(
        entries(&mut reader, 1)[0].item,
        message(ChatRole::User, "new")
    );
}

#[test]
fn partial_last_line_waits() {
    let file = Transcript::new();
    let line = user_line("partial");
    fs::write(&file.0, line.trim_end()).unwrap();
    let mut reader = file.open(0);
    assert!(entries(&mut reader, 1).is_empty());
    fs::OpenOptions::new()
        .append(true)
        .open(&file.0)
        .unwrap()
        .write_all(b"\n")
        .unwrap();
    assert_eq!(entries(&mut reader, 1)[0].cursor, line.len() as u64);
}

#[test]
fn mixed_line_keeps_entries_at_the_same_cursor() {
    let file = Transcript::new();
    let line = json!({
        "type":"assistant","message":{"role":"assistant","content":[
            {"type":"text","text":"hello"},
            {"type":"tool_use","name":"Read","input":{"file_path":"x"}}
        ]}
    });
    fs::write(&file.0, format!("{line}\n")).unwrap();
    let entries = entries(&mut file.open(0), 1);
    assert_eq!(entries.len(), 2);
    assert_eq!(entries[0].cursor, entries[1].cursor);
    assert_eq!(entries[0].item, message(ChatRole::Assistant, "hello"));
    assert_eq!(entries[1].item, tool("Read", "x"));
}

fn user_line(text: &str) -> String {
    let line = json!({"type":"user","timestamp":"2026-12-09T00:00:00Z","message":{"role":"user","content":text}});
    format!("{line}\n")
}

#[expect(
    clippy::unwrap_used,
    reason = "Test read failures must fail the assertion"
)]
fn entries(reader: &mut Reader, limit: usize) -> Vec<ChatEntry> {
    match reader.read_available(limit).unwrap() {
        ReadOutcome::Entries(entries) => entries,
        ReadOutcome::Reset => Vec::new(),
    }
}

struct Transcript(PathBuf);

impl Transcript {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        Self(
            std::env::temp_dir().join(format!("krill-transcript-{}-{n}.jsonl", std::process::id())),
        )
    }

    #[expect(clippy::unwrap_used, reason = "The test transcript must be readable")]
    fn open(&self, from: u64) -> Reader {
        Reader::open(&self.0, AgentKind::Claude, from).unwrap()
    }
}

impl Drop for Transcript {
    fn drop(&mut self) {
        drop(fs::remove_file(&self.0));
    }
}
