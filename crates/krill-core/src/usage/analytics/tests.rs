use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use krill_protocol::usage::{StatsBy, StatsKind, StatsParams, StatsRow, UsageProvider};

use super::parse::days_from_date;
use super::{Analytics, Source};

fn home(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("krill-analytics-{name}-{}", std::process::id()));
    drop(fs::remove_dir_all(&dir));
    fs::create_dir_all(dir.join("claude/proj")).unwrap();
    fs::create_dir_all(dir.join("codex/2026/12/09")).unwrap();
    dir
}

fn append(path: &Path, text: &str) {
    let mut file = OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

fn claude_lines() -> String {
    let usage = r#"{"input_tokens":10,"cache_creation_input_tokens":100,"cache_read_input_tokens":1000,"output_tokens":5}"#;
    [
        format!(r#"{{"type":"assistant","timestamp":"2026-12-09T01:00:00.000Z","cwd":"/work/a","sessionId":"s1","message":{{"id":"m1","model":"claude-opus","usage":{usage},"content":[{{"type":"text","text":"hi"}}]}}}}"#),
        format!(r#"{{"type":"assistant","timestamp":"2026-12-09T01:00:00.500Z","cwd":"/work/a","sessionId":"s1","message":{{"id":"m1","model":"claude-opus","usage":{usage},"content":[{{"type":"tool_use","id":"t1","name":"Bash","input":{{}}}}]}}}}"#),
        r#"{"type":"user","timestamp":"2026-12-09T01:00:02.500Z","cwd":"/work/a","sessionId":"s1","message":{"content":[{"type":"tool_result","tool_use_id":"t1","is_error":true}]}}"#.to_owned(),
        r#"{"type":"attachment","timestamp":"2026-12-09T01:00:03.000Z","cwd":"/work/a","sessionId":"s1","attachment":{"type":"hook_success","hookName":"Stop","hookEvent":"Stop","exitCode":0,"durationMs":40}}"#.to_owned(),
        r#"{"type":"attachment","timestamp":"2026-12-09T01:00:04.000Z","cwd":"/work/a","sessionId":"s1","attachment":{"type":"hook_success","hookName":"Stop","hookEvent":"Stop","exitCode":2,"durationMs":60}}"#.to_owned(),
    ]
    .join("\n")
        + "\n"
}

fn codex_lines() -> String {
    [
        r#"{"timestamp":"2026-12-09T02:00:00.000Z","type":"session_meta","payload":{"id":"c1","cwd":"/work/b"}}"#,
        r#"{"timestamp":"2026-12-09T02:00:01.000Z","type":"token_usage_record","payload":{"session_id":"c1","model":"gpt-x","usage":{"input_tokens":300,"cached_input_tokens":200,"output_tokens":20,"reasoning_output_tokens":7}}}"#,
        r#"{"timestamp":"2026-12-09T02:00:02.000Z","type":"response_item","payload":{"type":"function_call","call_id":"c-1","name":"exec_command"}}"#,
        r#"{"timestamp":"2026-12-09T02:00:03.000Z","type":"response_item","payload":{"type":"function_call_output","call_id":"c-1"}}"#,
    ]
    .join("\n")
        + "\n"
}

fn stats(analytics: &Analytics, kind: StatsKind, by: StatsBy) -> Vec<StatsRow> {
    let params = StatsParams {
        kind,
        by,
        since: Some("2026-12-01".into()),
        until: Some("2026-12-31".into()),
        ..StatsParams::default()
    };
    analytics.query(&params, 0).unwrap()
}

fn index_all(analytics: &mut Analytics, dir: &Path) -> usize {
    let sources = Analytics::sources(&dir.join("claude"), &dir.join("codex"));
    let stale: Vec<Source> = analytics.stale(sources).unwrap();
    for source in &stale {
        analytics.index(source).unwrap();
    }
    stale.len()
}

#[test]
fn tokens_tools_and_hooks_are_aggregated_once() {
    let dir = home("aggregate");
    append(&dir.join("claude/proj/s1.jsonl"), &claude_lines());
    append(
        &dir.join("codex/2026/12/09/rollout-c1.jsonl"),
        &codex_lines(),
    );
    let mut analytics = Analytics::open(&dir.join("usage.sqlite")).unwrap();
    assert_eq!(index_all(&mut analytics, &dir), 2);

    let models = stats(&analytics, StatsKind::Tokens, StatsBy::Model);
    assert_eq!(models.len(), 2);
    let opus = models.iter().find(|row| row.key == "claude-opus").unwrap();
    assert_eq!(
        (
            opus.input,
            opus.cache_write,
            opus.cache_read,
            opus.output,
            opus.responses
        ),
        (Some(10), Some(100), Some(1000), Some(5), Some(1))
    );
    let gpt = models.iter().find(|row| row.key == "gpt-x").unwrap();
    assert_eq!(
        (gpt.input, gpt.cache_read, gpt.output, gpt.reasoning),
        (Some(100), Some(200), Some(20), Some(7))
    );
    let projects = stats(&analytics, StatsKind::Tokens, StatsBy::Project);
    assert_eq!(projects[0].key, "/work/a");

    let tools = stats(&analytics, StatsKind::Tools, StatsBy::Tool);
    let bash = tools.iter().find(|row| row.key == "Bash").unwrap();
    assert_eq!(
        (bash.calls, bash.failures, bash.total_ms),
        (Some(1), Some(1), Some(2000))
    );
    assert!(
        tools
            .iter()
            .any(|row| row.key == "exec_command" && row.total_ms == Some(1000))
    );

    let hooks = stats(&analytics, StatsKind::Hooks, StatsBy::Hook);
    assert_eq!(
        (
            hooks[0].key.as_str(),
            hooks[0].calls,
            hooks[0].failures,
            hooks[0].total_ms,
            hooks[0].max_ms
        ),
        ("Stop", Some(2), Some(1), Some(100), Some(60))
    );
    let days = stats(&analytics, StatsKind::Tokens, StatsBy::Day);
    assert_eq!(days[0].key, "2026-12-09");
    // Windows refuses to delete a database file that is still open.
    drop(analytics);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn later_passes_read_only_new_complete_lines() {
    let dir = home("incremental");
    let log = dir.join("claude/proj/s1.jsonl");
    append(&log, &claude_lines());
    let mut analytics = Analytics::open(&dir.join("usage.sqlite")).unwrap();
    assert_eq!(index_all(&mut analytics, &dir), 1);
    assert_eq!(index_all(&mut analytics, &dir), 0);

    // The next response arrives in two writes; the half line waits for the rest.
    let line = r#"{"type":"assistant","timestamp":"2026-12-09T03:00:00.000Z","cwd":"/work/a","sessionId":"s1","message":{"id":"m2","model":"claude-opus","usage":{"input_tokens":1,"output_tokens":1}}}"#;
    let (head, tail) = line.split_at(40);
    append(&log, head);
    assert_eq!(index_all(&mut analytics, &dir), 1);
    append(&log, &format!("{tail}\n"));
    assert_eq!(index_all(&mut analytics, &dir), 1);
    let models = stats(&analytics, StatsKind::Tokens, StatsBy::Model);
    assert_eq!((models[0].input, models[0].responses), (Some(11), Some(2)));
    // Windows refuses to delete a database file that is still open.
    drop(analytics);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn unsupported_groupings_are_rejected_and_dates_parse() {
    let dir = home("reject");
    let analytics = Analytics::open(&dir.join("usage.sqlite")).unwrap();
    let params = StatsParams {
        kind: StatsKind::Hooks,
        by: StatsBy::Model,
        ..StatsParams::default()
    };
    assert!(analytics.query(&params, 0).is_err());
    let codex_hooks = StatsParams {
        kind: StatsKind::Hooks,
        agent: Some(UsageProvider::Codex),
        ..StatsParams::default()
    };
    assert!(analytics.query(&codex_hooks, 0).unwrap().is_empty());
    assert_eq!(days_from_date("1970-01-01"), Some(0));
    assert_eq!(days_from_date("2026-12-09"), Some(20_796));
    assert_eq!(days_from_date("2026-13-01"), None);
    // Windows refuses to delete a database file that is still open.
    drop(analytics);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn old_codex_records_take_the_model_from_the_turn() {
    let dir = home("codex-model");
    let lines = [
        r#"{"timestamp":"2026-12-09T02:00:00.000Z","type":"turn_context","payload":{"cwd":"/work/b","model":"gpt-old"}}"#,
        r#"{"timestamp":"2026-12-09T02:00:01.000Z","type":"token_usage_record","payload":{"session_id":"c1","usage":{"input_tokens":5,"output_tokens":1}}}"#,
    ];
    append(
        &dir.join("codex/2026/12/09/rollout-old.jsonl"),
        &(lines.join("\n") + "\n"),
    );
    let mut analytics = Analytics::open(&dir.join("usage.sqlite")).unwrap();
    assert_eq!(index_all(&mut analytics, &dir), 1);
    let models = stats(&analytics, StatsKind::Tokens, StatsBy::Model);
    assert_eq!(models[0].key, "gpt-old");
    drop(analytics);
    fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn removed_worktrees_fold_into_their_repository() {
    use super::query::repo_of;

    assert_eq!(
        repo_of("/gone/repo/.claude/worktrees/feature"),
        "/gone/repo"
    );
    assert_eq!(repo_of("/gone/repo/.omd/runs/run-1"), "/gone/repo");
    assert_eq!(repo_of("/gone/elsewhere"), "/gone/elsewhere");
    let here = env!("CARGO_MANIFEST_DIR");
    // A live linked worktree folds into the main worktree, which owns the common git dir.
    let common = std::process::Command::new("git")
        .args(["rev-parse", "--path-format=absolute", "--git-common-dir"])
        .current_dir(here)
        .output()
        .unwrap();
    let common = String::from_utf8(common.stdout).unwrap();
    let root = Path::new(common.trim()).parent().unwrap();
    assert_eq!(
        Path::new(&repo_of(here)).canonicalize().unwrap(),
        root.canonicalize().unwrap()
    );
}
