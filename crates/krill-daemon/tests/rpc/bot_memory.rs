//! Bot memory RPC behavior and project files.

use std::fs;
use std::path::PathBuf;

use serde_json::{Value, json};

use super::{Launcher, inbox_items};

const SHOW: &str = "bots.memory_show";
const LOG: &str = "bots.memory_log";
const PROPOSE: &str = "bots.memory_propose";
const BROKEN: &str = "bot_memory_broken";
const FORBIDDEN: &str = "bot_memory_forbidden";
const HEADINGS: &str = "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n";

fn key(terminal: u64, id: &str) -> Value {
    json!({"caller": {"terminal": terminal}, "request_id": id})
}

fn fixture() -> (Launcher, u64) {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _) = fixture.agent_terminal("web");
    let _opened = fixture.client.call(
        "bots.bot_open",
        json!({"key": key(0, "open-web"), "name": "web"}),
    );
    (fixture, terminal)
}

fn memory(fixture: &Launcher) -> PathBuf {
    fixture.daemon.home.join("bots/web/MEMORY.md")
}

fn log_request(caller: u64, id: &str, bot: Option<&str>, text: &str) -> Value {
    json!({"key": key(caller, id), "bot": bot, "text": text})
}

fn proposal(caller: u64, id: &str, bot: Option<&str>, text: &str) -> Value {
    json!({"key": key(caller, id), "bot": bot, "section": "pref", "op": "add", "text": text})
}

fn show(fixture: &mut Launcher, caller: u64, bot: Option<&str>) -> Value {
    fixture
        .client
        .call(SHOW, json!({"key": key(caller, "show"), "bot": bot}))
}

#[test]
fn bot_logs_to_own_memory() {
    let (mut fixture, terminal) = fixture();
    let request = log_request(terminal, "log", None, "테스트를 마쳤습니다.");
    let result = fixture.client.call(LOG, request.clone());
    let text = fs::read_to_string(memory(&fixture)).unwrap();
    assert!(text.starts_with(HEADINGS));
    let line = text.lines().last().unwrap();
    assert_eq!(result["line"], line);
    assert_eq!(result["archived"], 0);
    assert_eq!(line.get(18..), Some(" 테스트를 마쳤습니다."));
    assert_eq!(line.as_bytes()[6], b'-');
    assert_eq!(line.as_bytes()[15], b':');
    assert_eq!(show(&mut fixture, terminal, None)["text"], text);
    assert_eq!(fixture.client.call(LOG, request), result);
    assert_eq!(fs::read_to_string(memory(&fixture)).unwrap(), text);
}

#[test]
fn bot_cannot_touch_other_bot_memory() {
    let (mut fixture, terminal) = fixture();
    fixture.create("api", "member");
    for (method, request) in [
        (LOG, log_request(terminal, "log", Some("api"), "work")),
        (PROPOSE, proposal(terminal, "p", Some("api"), "rule")),
        (
            "bots.recall",
            json!({"key": key(terminal, "r"), "bot": "api", "query": "work"}),
        ),
    ] {
        assert_eq!(
            fixture.client.request(method, request).unwrap_err().message,
            FORBIDDEN
        );
    }
}

#[test]
fn bot_terminal_propose_with_bot_flag_stays_pending() {
    let (mut fixture, terminal) = fixture();
    let request = proposal(terminal, "p", Some("web"), "한 줄씩 기록합니다.");
    let result = fixture.client.call(PROPOSE, request.clone());
    assert_eq!(result["applied"], false);
    assert_eq!(result["proposal"]["status"], "pending");
    assert_eq!(fs::read_to_string(memory(&fixture)).unwrap(), "");
    assert_eq!(fixture.client.call(PROPOSE, request), result);
    let view = show(&mut fixture, 0, Some("web"));
    assert_eq!(view["pending"], json!([result["proposal"]]));
    assert_eq!(
        inbox_items(&mut fixture.client, false)[0]["kind"],
        "bot_memory"
    );
}

#[test]
fn human_propose_applies_immediately() {
    let (mut fixture, _) = fixture();
    let request = proposal(0, "p", Some("web"), "사용자가 정한 규칙");
    let result = fixture.client.call(PROPOSE, request.clone());
    assert_eq!(result["applied"], true);
    assert_eq!(fixture.client.call(PROPOSE, request), result);
    let text = fs::read_to_string(memory(&fixture)).unwrap();
    assert_eq!(text.matches("- 사용자가 정한 규칙").count(), 1);
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
}

#[test]
fn other_agent_cannot_write() {
    let (mut fixture, _) = fixture();
    let (other, _) = fixture.agent_terminal("other");
    assert_eq!(
        fixture
            .client
            .request(LOG, log_request(other, "log", Some("web"), "work"))
            .unwrap_err()
            .message,
        FORBIDDEN
    );
    assert_eq!(show(&mut fixture, other, Some("web"))["bot"], "web");
}

#[test]
fn second_proposal_reuses_inbox_item() {
    let (mut fixture, terminal) = fixture();
    let _result = fixture
        .client
        .call(PROPOSE, proposal(terminal, "p1", None, "one"));
    let first = inbox_items(&mut fixture.client, false);
    fixture.create("api", "member");
    let (api, _) = fixture.agent_terminal("api");
    let _opened = fixture.client.call(
        "bots.bot_open",
        json!({"key": key(0, "open-api"), "name": "api"}),
    );
    let _result = fixture
        .client
        .call(PROPOSE, proposal(api, "p2", None, "two"));
    let second = inbox_items(&mut fixture.client, false);
    assert_eq!(second.len(), 1);
    assert_eq!(first[0]["id"], second[0]["id"]);
    assert!(second[0]["body"].as_str().unwrap().contains('2'));
}

#[test]
fn broken_file_refuses_commands_and_queues_auto_lines() {
    let (mut fixture, terminal) = fixture();
    let path = memory(&fixture);
    let broken = "# 업무 선호도\n# 작업 기록\n";
    fs::write(&path, broken).unwrap();
    let error = fixture
        .client
        .request(LOG, log_request(terminal, "log", None, "work"))
        .unwrap_err();
    assert_eq!(error.message, BROKEN);
    assert!(
        error.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains("# 업무 프로세스")
    );
    assert_eq!(
        fixture
            .client
            .request(PROPOSE, proposal(terminal, "p", None, "rule"))
            .unwrap_err()
            .message,
        BROKEN
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), broken);
    assert_eq!(show(&mut fixture, terminal, None)["text"], broken);
    assert!(show(&mut fixture, terminal, None)["broken"].is_string());
}

#[test]
fn outside_edit_is_reported() {
    let (mut fixture, terminal) = fixture();
    let _first = fixture
        .client
        .call(LOG, log_request(terminal, "l1", None, "one"));
    let path = memory(&fixture);
    let original = fs::read_to_string(&path).unwrap();
    fs::write(&path, format!("수동 편집\n{original}")).unwrap();
    let _second = fixture
        .client
        .call(LOG, log_request(terminal, "l2", None, "two"));
    let _third = fixture
        .client
        .call(LOG, log_request(terminal, "l3", None, "three"));
    assert!(fs::read_to_string(path).unwrap().starts_with("수동 편집\n"));
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "notify");
    assert!(
        items[0]["title"]
            .as_str()
            .unwrap()
            .contains("krill 밖에서 바뀌었습니다")
    );
}

const DECIDE: &str = "bots.memory_decide";

fn desktop(fixture: &mut Launcher) -> crate::Client {
    let mut client = fixture.daemon.connect();
    let _hello = client.call(
        "hello",
        json!({
            "protocol": krill_protocol::hello::PROTOCOL,
            "build_id": "test-app", "methods": [], "client_kind": "desktop",
        }),
    );
    client
}

fn propose_rule(fixture: &mut Launcher, terminal: u64, id: &str, text: &str) -> i64 {
    fixture
        .client
        .call(PROPOSE, proposal(terminal, id, None, text))
        .pointer("/proposal/id")
        .and_then(Value::as_i64)
        .unwrap()
}

fn decision(id: &str, choices: &[(i64, &str)]) -> Value {
    json!({"key": key(0, id), "decisions": choices})
}

fn notes(fixture: &Launcher) -> Vec<(String, i64)> {
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    store.tx(|tx| {
        let mut query = tx.prepare("SELECT body, wake FROM messages WHERE type = 'note' AND recipient = 'bot:web' ORDER BY sequence")?;
        Ok(query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?.collect::<Result<_, _>>()?)
    }).unwrap()
}

#[test]
fn cli_connection_cannot_decide() {
    let (mut fixture, terminal) = fixture();
    let id = propose_rule(&mut fixture, terminal, "p", "rule");
    let args = decision("d", &[(id, "approve")]);
    assert_eq!(
        fixture
            .client
            .request(DECIDE, args.clone())
            .unwrap_err()
            .message,
        FORBIDDEN
    );
    let mut desktop = desktop(&mut fixture);
    let mut bot_args = args;
    bot_args["key"] = key(terminal, "bot-d");
    assert_eq!(
        desktop.request(DECIDE, bot_args).unwrap_err().message,
        FORBIDDEN
    );
    assert_eq!(
        show(&mut fixture, 0, Some("web"))["pending"][0]["status"],
        "pending"
    );
}

#[test]
fn desktop_connection_approves_and_closes_inbox() {
    let (mut fixture, terminal) = fixture();
    let id = propose_rule(&mut fixture, terminal, "p", "승인할 규칙을 전달합니다.");
    let args = decision("d", &[(id, "approve")]);
    let mut desktop = desktop(&mut fixture);
    let result = desktop.call(DECIDE, args.clone());
    assert_eq!(result["proposals"][0]["status"], "approved");
    assert_eq!(desktop.call(DECIDE, args), result);
    let text = fs::read_to_string(memory(&fixture)).unwrap();
    assert_eq!(text.matches("- 승인할 규칙을 전달합니다.").count(), 1);
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
    assert!(inbox_items(&mut fixture.client, true)[0]["done_at"].is_number());
    let recorded = notes(&fixture);
    assert_eq!(recorded.len(), 1);
    assert_eq!(recorded[0].1, 0);
    assert!(recorded[0].0.contains("업무 선호도"));
    assert!(recorded[0].0.contains("승인할 규칙을 전달합니다."));
}

#[test]
fn decide_conflicts_when_target_changed() {
    let (mut fixture, terminal) = fixture();
    let path = memory(&fixture);
    let document =
        |text: &str| format!("# 업무 선호도\r\n- {text}\r\n\r\n# 업무 프로세스\n\n# 작업 기록\n");
    fs::write(&path, document("original")).unwrap();
    let mut ids = Vec::new();
    for (op, text) in [("replace", Some("replacement")), ("remove", None)] {
        let proposal = fixture.client.call(
            PROPOSE,
            json!({
                "key": key(terminal, op), "section": "pref", "op": op, "index": 1, "text": text,
            }),
        );
        assert_eq!(proposal["proposal"]["target_text"], "original");
        ids.push((proposal["proposal"]["id"].as_i64().unwrap(), "approve"));
    }
    let edited = document("edited by user");
    fs::write(&path, &edited).unwrap();
    let result = desktop(&mut fixture).call(DECIDE, decision("d", &ids));
    for result in result["proposals"].as_array().unwrap() {
        assert_eq!(result["status"], "conflict");
        assert!(result["reason"].as_str().unwrap().contains("바뀌었습니다"));
    }
    assert_eq!(fs::read_to_string(path).unwrap(), edited);
    assert_eq!(notes(&fixture).len(), 1);
}

#[test]
fn decide_add_conflicts_when_item_already_present() {
    let (mut fixture, terminal) = fixture();
    let rule = "이미 파일에 반영된 규칙";
    let id = propose_rule(&mut fixture, terminal, "p", rule);
    let document = format!("# 업무 선호도\n- {rule}\n\n# 업무 프로세스\n\n# 작업 기록\n");
    let path = memory(&fixture);
    fs::write(&path, &document).unwrap();

    let result = desktop(&mut fixture).call(DECIDE, decision("d", &[(id, "approve")]));
    let proposal = &result["proposals"][0];
    assert_eq!(proposal["id"], id);
    assert_eq!(proposal["status"], "conflict");
    assert_eq!(proposal["reason"], "이미 같은 항목이 있습니다");
    assert_eq!(fs::read_to_string(path).unwrap(), document);
}

#[test]
fn cap_rechecked_at_decide() {
    let (mut fixture, terminal) = fixture();
    let path = memory(&fixture);
    let seed = format!("- {}\n", "가".repeat(300)).repeat(7);
    fs::write(
        &path,
        format!("# 업무 선호도\n{seed}\n# 업무 프로세스\n\n# 작업 기록\n"),
    )
    .unwrap();
    let text = "나".repeat(60);
    let first = propose_rule(&mut fixture, terminal, "p1", &text);
    let second = propose_rule(&mut fixture, terminal, "p2", &"다".repeat(60));
    let result = desktop(&mut fixture).call(
        DECIDE,
        decision("d", &[(first, "approve"), (second, "approve")]),
    );
    assert_eq!(result["proposals"][0]["status"], "approved");
    assert_eq!(result["proposals"][1]["status"], "conflict");
    assert!(
        result["proposals"][1]["reason"]
            .as_str()
            .unwrap()
            .contains("2200")
    );
    assert_eq!(fs::read_to_string(path).unwrap().matches(&text).count(), 1);
}

#[test]
fn decide_marks_only_broken_bot_proposals_conflict() {
    let (mut fixture, web_terminal) = fixture();
    fixture.create("api", "member");
    let (api_terminal, _) = fixture.agent_terminal("api");
    assert_eq!(fixture.open("api"), api_terminal);
    let broken_id = propose_rule(&mut fixture, web_terminal, "web-rule", "broken bot rule");
    let healthy_id = propose_rule(&mut fixture, api_terminal, "api-rule", "healthy bot rule");
    let path = memory(&fixture);
    let broken = "# 업무 선호도\n# 작업 기록\n";
    fs::write(&path, broken).unwrap();

    let result = desktop(&mut fixture).call(
        DECIDE,
        decision("d", &[(healthy_id, "approve"), (broken_id, "approve")]),
    );

    let healthy = &result["proposals"][0];
    let failed = &result["proposals"][1];
    assert_eq!(healthy["id"], healthy_id);
    assert_eq!(healthy["status"], "approved");
    assert_eq!(failed["id"], broken_id);
    assert_eq!(failed["status"], "conflict");
    assert_eq!(
        failed["reason"],
        "MEMORY.md에 '# 업무 프로세스' 제목이 없습니다."
    );
    assert_eq!(fs::read_to_string(path).unwrap(), broken);
    assert_eq!(
        fs::read_to_string(fixture.daemon.home.join("bots/api/MEMORY.md")).unwrap(),
        "# 업무 선호도\n- healthy bot rule\n\n# 업무 프로세스\n\n# 작업 기록\n"
    );
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
}

#[test]
fn partial_decision_keeps_inbox_open() {
    let (mut fixture, terminal) = fixture();
    let first = propose_rule(&mut fixture, terminal, "p1", "one");
    let second = propose_rule(&mut fixture, terminal, "p2", "two");
    let before = inbox_items(&mut fixture.client, false);
    let result = desktop(&mut fixture).call(DECIDE, decision("d", &[(first, "reject")]));
    assert_eq!(result["proposals"][0]["status"], "rejected");
    assert_eq!(
        show(&mut fixture, 0, Some("web"))["pending"][0]["id"],
        second
    );
    let after = inbox_items(&mut fixture.client, false);
    assert_eq!(after.len(), 1);
    assert_eq!(after[0]["id"], before[0]["id"]);
    assert!(after[0]["body"].as_str().unwrap().contains('1'));
    assert_eq!(fs::read_to_string(memory(&fixture)).unwrap(), "");
}

#[test]
fn rpc_log_31st_line_creates_month_archive() {
    let (mut fixture, terminal) = fixture();
    let entries: Vec<_> = (1..=31)
        .map(|index| {
            fixture.client.call(
                LOG,
                log_request(
                    terminal,
                    &format!("log-{index}"),
                    None,
                    &format!("work entry {index:02}"),
                ),
            )
        })
        .collect();
    let first = entries[0]["line"].as_str().unwrap();
    let month = first.strip_prefix("- ").unwrap().get(..7).unwrap();
    let archive = memory(&fixture)
        .with_file_name("memory")
        .join(format!("log-{month}.md"));
    assert_eq!(fs::read_to_string(archive).unwrap(), format!("{first}\n"));
    assert_eq!(entries[30]["archived"], 1);
    let current = show(&mut fixture, terminal, None);
    let current = current["text"].as_str().unwrap();
    let lines: Vec<_> = current
        .lines()
        .filter(|line| line.starts_with("- "))
        .collect();
    let expected: Vec<_> = entries[1..]
        .iter()
        .map(|entry| entry["line"].as_str().unwrap())
        .collect();
    assert_eq!(lines, expected);
}

#[test]
fn rpc_propose_over_cap_is_rejected() {
    let (mut fixture, terminal) = fixture();
    let seed = format!("- {}\n", "가".repeat(300)).repeat(7);
    let remainder = "나".repeat(100);
    let document =
        format!("# 업무 선호도\n{seed}- {remainder}\n\n# 업무 프로세스\n\n# 작업 기록\n");
    let path = memory(&fixture);
    fs::write(&path, &document).unwrap();

    let error = fixture
        .client
        .request(PROPOSE, proposal(terminal, "p", None, "다"))
        .unwrap_err();
    assert_eq!(error.message, "bot_memory_too_long");
    assert_eq!(fs::read_to_string(path).unwrap(), document);
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    let count: i64 = store
        .tx(|tx| {
            Ok(
                tx.query_row("SELECT count(*) FROM bot_memory_proposals", [], |row| {
                    row.get(0)
                })?,
            )
        })
        .unwrap();
    assert_eq!(count, 0);
    assert_eq!(inbox_items(&mut fixture.client, true), Vec::<Value>::new());
}

#[test]
fn recall_is_scoped_to_caller_bot() {
    let (mut fixture, terminal) = fixture();
    fixture.create("api", "member");
    for (bot, suffix) in [("web", "own"), ("api", "other")] {
        let line = format!("deployment {suffix}");
        let _logged = fixture
            .client
            .call(LOG, log_request(0, suffix, Some(bot), &line));
    }
    let own = fixture.client.call(
        "bots.recall",
        json!({"key": key(terminal, "r"), "query": "deployment"}),
    );
    let hits = own["hits"].as_array().unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0]["excerpt"], "deployment own");
    assert_eq!(
        fixture
            .client
            .request(
                "bots.recall",
                json!({"key": key(terminal, "other"), "bot": "api", "query": "deployment"}),
            )
            .unwrap_err()
            .message,
        FORBIDDEN
    );
    let human = fixture.client.call(
        "bots.recall",
        json!({"key": key(0, "inspect"), "bot": "api", "query": "deployment"}),
    );
    assert_eq!(human["hits"][0]["excerpt"], "deployment other");
}

#[test]
fn recall_persists_valid_archived_codex_path() {
    let (mut fixture, terminal) = fixture();
    let home = fixture.daemon.home.join("codex");
    let original = home.join("sessions/2026/12/10/rollout-dev.jsonl");
    let archived = home.join("archived_sessions/rollout-dev.jsonl");
    fs::create_dir_all(original.parent().unwrap()).unwrap();
    fs::create_dir_all(archived.parent().unwrap()).unwrap();
    fs::write(
        &original,
        "{\"type\":\"response_item\",\"payload\":{\"type\":\"message\",\"role\":\"user\",\"content\":\"archived rollout\"}}\n",
    )
    .unwrap();
    let _session = fixture.client.call(
        "agent.session.report",
        json!({"id": terminal, "session": {"agent":"codex", "session_id":"dev",
            "codex_home": home, "transcript": original}}),
    );
    fs::rename(&original, &archived).unwrap();
    let result = fixture.client.call(
        "bots.recall",
        json!({"key": key(terminal, "recall"), "query": "rollout"}),
    );
    assert!(result.get("expired").is_none());
    assert_eq!(result["hits"][0]["session"], "dev");
    assert_eq!(result["hits"][0]["excerpt"], "archived rollout");
    let recorded = super::known_bot_sessions(&fixture, "web");
    assert_eq!(
        recorded[0].transcript.as_deref(),
        archived.canonicalize().unwrap().to_str()
    );
}
