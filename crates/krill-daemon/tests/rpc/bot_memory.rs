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
    assert!(inbox_items(&mut fixture.client, false).is_empty());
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
