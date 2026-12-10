use std::fmt::Write;
use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};

use serde_json::json;

use super::*;

struct Temp(PathBuf);

impl Temp {
    fn new() -> Self {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let path = std::env::temp_dir().join(format!(
            "krill-recall-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed),
        ));
        fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for Temp {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn session(id: i64, agent: &str, path: Option<&Path>) -> Source {
    Source::new(
        BotSession {
            id,
            bot_id: 1,
            agent: agent.into(),
            session_id: id.to_string(),
            transcript: path.map(|path| path.to_str().unwrap().to_owned()),
            kind: SessionKind::Home,
            job_run_id: None,
            started_at: id,
            last_seen_at: id,
        },
        None,
    )
}

fn query(terms: &str) -> Query {
    Query::new(terms, None, None, None, None).unwrap()
}

fn search(home: &Path, sources: &[Source], terms: &str) -> Search {
    recall(home, &Mutex::new(()), sources, &query(terms))
}

#[test]
fn matches_requires_all_terms_case_insensitive() {
    let terms = query("DEPLOY 성공");
    assert!(matches("배포 성공: Deploy", &terms.terms));
    assert!(!matches("배포 실패: Deploy", &terms.terms));
}

#[test]
fn excerpt_respects_char_boundaries() {
    let text = format!("{}맞음{}", "한".repeat(400), "글".repeat(400));
    let at = text.find("맞음").unwrap();
    let clipped = excerpt(&text, at + 1, 300);
    assert_eq!(
        clipped,
        format!("{}맞음{}", "한".repeat(300), "글".repeat(298))
    );
}

#[test]
fn recall_finds_claude_and_codex_messages() {
    let dir = Temp::new();
    let claude = dir.path().join("claude.jsonl");
    let codex = dir.path().join("codex.jsonl");
    let row = json!({"type":"user","timestamp":"2026-12-10T16:01:00Z",
        "message":{"content":"DEPLOY 성공"}});
    fs::write(&claude, format!("{row}\n")).unwrap();
    let row = json!({"type":"response_item","timestamp":"2026-12-10T16:02:00Z",
        "payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"성공! deploy finished"}]}});
    fs::write(&codex, format!("{row}\n")).unwrap();
    let sources = [
        session(1, "claude", Some(&claude)),
        session(2, "codex", Some(&codex)),
    ];
    let result = search(dir.path(), &sources, "deploy 성공").result;
    assert_eq!(result.hits.len(), 2);
    assert_eq!(result.hits[0].excerpt, "성공! deploy finished");
    assert_eq!(result.hits[1].excerpt, "DEPLOY 성공");
}

#[test]
fn recall_skips_tool_output() {
    let dir = Temp::new();
    let path = dir.path().join("claude.jsonl");
    fs::write(&path, "{\"type\":\"user\",\"message\":{\"content\":[{\"type\":\"tool_result\",\"content\":\"secret output\"}]}}\n").unwrap();
    let sources = [session(1, "claude", Some(&path))];
    assert!(
        search(dir.path(), &sources, "secret")
            .result
            .hits
            .is_empty()
    );
}

#[test]
fn recall_searches_log_and_archive() {
    let dir = Temp::new();
    fs::write(
        dir.path().join("MEMORY.md"),
        "# 업무 선호도\n- deploy unrelated\n# 업무 프로세스\n# 작업 기록\n- 2026-12-10 09:00 deploy current\n",
    ).unwrap();
    let archive = dir.path().join("memory");
    fs::create_dir(&archive).unwrap();
    fs::write(
        archive.join("log-2026-11.md"),
        "- 2026-11-10 09:00 deploy archive\n",
    )
    .unwrap();
    let hits = search(dir.path(), &[], "DEPLOY").result.hits;
    assert_eq!(hits.len(), 2);
    assert_eq!(hits[0].excerpt, "deploy current");
    assert_eq!(hits[1].excerpt, "deploy archive");
    assert!(hits.iter().all(|hit| hit.kind == "log"));
}

#[test]
fn recall_reports_expired_sessions() {
    let dir = Temp::new();
    let lost = dir.path().join("lost.jsonl");
    let sources = [
        session(1, "claude", None),
        session(2, "claude", Some(&lost)),
    ];
    let expired = search(dir.path(), &sources, "work").result.expired.unwrap();
    assert_eq!(expired.sessions, 2);
    assert_eq!(expired.latest_at, 2);
}

#[test]
fn recall_finds_archived_codex_rollout() {
    let dir = Temp::new();
    let old = dir.path().join("sessions/2026/12/10/rollout-a.jsonl");
    let archive = dir.path().join("archived_sessions");
    fs::create_dir(&archive).unwrap();
    let new = archive.join("rollout-a.jsonl");
    let row = json!({"type":"response_item","payload":{"type":"message","role":"user",
        "content":[{"type":"input_text","text":"archived deployment"}]}});
    fs::write(&new, format!("{row}\n")).unwrap();
    let sources = [session(1, "codex", Some(&old))];
    let found = search(dir.path(), &sources, "deployment");
    assert_eq!(found.result.hits[0].excerpt, "archived deployment");
    assert!(found.result.expired.is_none());
    assert_eq!(found.relocated.len(), 1);
    assert_eq!(
        found.relocated[0].path,
        new.canonicalize().unwrap().to_str().unwrap()
    );
}

#[test]
fn recall_stops_at_session_cap() {
    let dir = Temp::new();
    let sources: Vec<_> = (1..=201)
        .rev()
        .map(|id| session(id, "claude", None))
        .collect();
    let result = search(dir.path(), &sources, "work").result;
    assert!(result.truncated);
    assert_eq!(result.expired.unwrap().sessions, 200);
}

#[test]
fn recall_returns_five_messages_each_side_of_the_anchor() {
    let dir = Temp::new();
    let path = dir.path().join("claude.jsonl");
    let mut body = String::new();
    for second in 0..15 {
        let line = json!({"type":"user","timestamp":format!("2026-12-10T16:01:{second:02}Z"),
            "message":{"content":format!("message {second}")}});
        writeln!(body, "{line}").unwrap();
    }
    fs::write(&path, body).unwrap();
    let anchor: jiff::Timestamp = "2026-12-10T16:01:07Z".parse().unwrap();
    let query = Query::new(
        "",
        None,
        None,
        Some("1".into()),
        Some(anchor.as_millisecond()),
    )
    .unwrap();
    let sources = [session(1, "claude", Some(&path))];
    let hits = recall(dir.path(), &Mutex::new(()), &sources, &query)
        .result
        .hits;
    let expected: Vec<_> = (2..=12)
        .rev()
        .map(|second| format!("message {second}"))
        .collect();
    assert_eq!(
        hits.into_iter().map(|hit| hit.excerpt).collect::<Vec<_>>(),
        expected
    );
}

#[cfg(unix)]
#[test]
fn recall_rejects_a_codex_archive_redirected_outside_its_home() {
    let dir = Temp::new();
    let home = dir.path().join("codex");
    let old = home.join("sessions/2026/rollout-a.jsonl");
    let outside = dir.path().join("outside");
    fs::create_dir(&home).unwrap();
    fs::create_dir(&outside).unwrap();
    let row = json!({"type":"response_item","payload":{"type":"message","role":"user",
        "content":[{"type":"input_text","text":"hidden deployment"}]}});
    fs::write(outside.join("rollout-a.jsonl"), format!("{row}\n")).unwrap();
    std::os::unix::fs::symlink(&outside, home.join("archived_sessions")).unwrap();
    let found = search(dir.path(), &[session(1, "codex", Some(&old))], "deployment");
    assert!(found.result.hits.is_empty());
    assert!(found.relocated.is_empty());
    assert_eq!(found.result.expired.unwrap().sessions, 1);
}
