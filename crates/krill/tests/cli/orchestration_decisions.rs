#[cfg(debug_assertions)]
use std::{
    io::{BufRead, BufReader, Read, Write},
    net::{TcpListener, TcpStream},
};

use krill_protocol::bots::{self, InboxList, InboxListResult};
#[cfg(debug_assertions)]
use krill_protocol::push::{
    PUSH_GATEWAY_SET, PUSH_REGISTER, PushGatewaySetParams, PushRegisterParams,
};
#[cfg(debug_assertions)]
use krill_protocol::remote::{KeyPair, PairOffer};

use super::{
    COORDINATOR, Client, Fixture, IDLE_WORKER, Value, call, create_task, errors, id, install,
    request_key, rpc_error, start_agent, start_worker, text, until, value, wire,
};
#[cfg(debug_assertions)]
use super::{Empty, json_result};

use wire::DECISION_SHOW as SHOW;

#[test]
fn decision_cli_round_trip_and_pagination() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let human = f.run("exec /bin/cat");
    let file = f.home.join("draft.json");
    std::fs::write(&file, serde_json::to_vec(&draft(None)).unwrap()).unwrap();
    let file = file.to_str().unwrap();
    let first = call(&f, &terminal, &["decide", "--file", file]);
    let first_id = id(&first["decision"]["id"]);
    let appended = call(
        &f,
        &terminal,
        &["decide", "--append", &first_id, "--file", file],
    );
    assert_eq!(appended["decision"]["items"].as_array().unwrap().len(), 2);
    let answered = call(
        &f,
        &human,
        &[
            "decide-answer",
            "--id",
            &first_id,
            "--version",
            &id(&appended["decision"]["version"]),
            "--pick",
            "1=a",
            "--text",
            "2=b=c",
        ],
    );
    assert_eq!(answered["decision"]["status"], "answered");
    assert_eq!(answered["decision"]["answers"]["2"]["text"], "b=c");
    let shown = call(&f, &human, &["decision-show", "--id", &first_id]);
    assert_eq!(shown["decision"], answered["decision"]);
    let second = call(&f, &terminal, &["decide", "--file", file]);
    let second_id = id(&second["decision"]["id"]);
    let cancelled = call(&f, &terminal, &["decide", "--cancel", &second_id]);
    assert_eq!(cancelled["decision"]["status"], "cancelled");
    let page = call(
        &f,
        &terminal,
        &["decision-list", "--include-closed", "--limit", "1"],
    );
    assert_eq!(page["next_before"], second["decision"]["id"]);
    let next = page["next"].as_str().unwrap();
    assert!(next.contains(&format!("--before {second_id}")));
    assert!(next.contains("--include-closed") && next.contains("--limit 1"));
    assert!(page["decisions"][0].get("items").is_none());
    let older = call(
        &f,
        &terminal,
        &["decision-list", "--include-closed", "--before", &second_id],
    );
    assert_eq!(older["decisions"][0]["id"], first["decision"]["id"]);
    assert!(older["next_before"].is_null());
}

#[test]
fn decision_cli_rejects_invalid_flag_combinations_before_connecting() {
    let f = Fixture::new();
    assert!(
        f.ok(&["orchestration", "decide", "--help"])
            .contains("--append")
    );
    for args in [
        &["decide"][..],
        &["decide", "--append", "1"],
        &["decide", "--cancel", "1", "--file", "missing.json"],
        &["decide", "--cancel", "1", "--append", "2"],
        &["decide-answer", "--id", "1"],
        &[
            "decide-answer",
            "--id",
            "1",
            "--recommended",
            "--pick",
            "1=a",
        ],
        &["decide-answer", "--id", "1", "--text", "0=bad"],
    ] {
        let output = f.cli().arg("orchestration").args(args).output().unwrap();
        assert_eq!(output.status.code(), Some(2), "{args:?}");
    }
}

#[test]
fn decision_cli_preserves_agent_forbidden_error() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let opened = decide(&f.client().unwrap(), &open_request(&terminal, None));
    let decision = id(&opened["id"]);
    for args in [
        &[
            "decide-answer",
            "--id",
            &decision,
            "--version",
            "1",
            "--recommended",
            "--items",
            "1",
        ][..],
        &["decision-show", "--id", &decision],
    ] {
        let output = super::orch(&f, &terminal)
            .args(args)
            .arg("--json")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1));
        let result: Value = super::json(&String::from_utf8(output.stdout).unwrap());
        assert_eq!(result["error"]["code"], errors::DECISION_FORBIDDEN);
    }
}

#[test]
fn decision_cli_cannot_claim_the_gui_caller() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let opened = decide(&f.client().unwrap(), &open_request(&terminal, None));
    let decision = id(&opened["id"]);
    for args in [
        &[
            "decide-answer",
            "--id",
            &decision,
            "--version",
            "1",
            "--recommended",
            "--items",
            "1",
        ][..],
        &["decision-show", "--id", &decision],
    ] {
        let output = super::orch(&f, "0")
            .env("KRILL_TERMINAL_ID", &terminal)
            .args(args)
            .arg("--json")
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(2));
    }
}

fn create_run(f: &Fixture, terminal: &str) -> i64 {
    let run = call(
        f,
        terminal,
        &["run-create", "--objective", "User decisions"],
    );
    run.pointer("/run/id").and_then(Value::as_i64).unwrap()
}

fn coordinator(f: &Fixture) -> String {
    let terminal = start_agent(f, &install(f, COORDINATOR));
    let _run = create_run(f, &terminal);
    terminal
}

fn draft(task: Option<i64>) -> wire::DecisionDraft {
    wire::DecisionDraft {
        title: "Choose a policy".into(),
        items: vec![wire::DecisionItem {
            question: "Which policy should apply?".into(),
            context: Some("For subsequent tasks".into()),
            options: vec![wire::DecisionOption {
                key: "a".into(),
                label: "Use policy A".into(),
                tradeoff: Some("Fewer retries".into()),
            }],
            recommended: Some("a".into()),
            tasks: task.into_iter().collect(),
            question_seq: None,
        }],
    }
}

fn open_request(terminal: &str, task: Option<i64>) -> wire::Decide {
    wire::Decide {
        key: request_key(terminal, "open-decision"),
        draft: Some(draft(task)),
        append_to: None,
        cancel: None,
    }
}

fn decide(client: &Client, request: &wire::Decide) -> Value {
    let response: Value = client.call(wire::DECIDE, request).unwrap();
    response.get("decision").unwrap().clone()
}

fn answer(id: i64, key: Option<wire::RequestKey>) -> wire::DecisionAnswer {
    wire::DecisionAnswer {
        key,
        request_id: "user-answer".into(),
        id,
        expected_version: Some(1),
        recommended_items: vec![1],
        recommended: true,
        picks: Vec::new(),
    }
}

fn decision_id(decision: &Value) -> i64 {
    decision["id"].as_i64().unwrap()
}

fn user_inbox(client: &Client, include_done: bool) -> InboxListResult {
    client
        .call(bots::INBOX_LIST, &InboxList { include_done })
        .unwrap()
}

#[test]
fn decide_answer_wakes_coordinator_and_resumes_task() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let task = create_task(&client, &terminal, "decision-task", None);
    let task_id = task["task"]["id"].as_i64().unwrap();
    let opened = decide(&client, &open_request(&terminal, Some(task_id)));
    let list = || call(&f, &terminal, &["task-list"]);
    assert_eq!(list()["tasks"][0]["status"], "waiting_user");
    assert_eq!(
        user_inbox(&client, false).items[0].decision_id,
        Some(decision_id(&opened))
    );
    let request = answer(decision_id(&opened), None);
    let result: Value = client.call(wire::DECISION_ANSWER, &request).unwrap();
    assert_eq!(result["decision"]["status"], "answered");
    assert_eq!(list()["tasks"][0]["status"], "ready");
    assert!(user_inbox(&client, false).items.is_empty());
    until(|| {
        f.ok(&["terminal", "read", "--terminal", &terminal])
            .contains("coordinator-input:You have 1")
    });
    let checked = call(&f, &terminal, &["check", "--types", "answer"]);
    let mail = &checked["messages"][0];
    assert_eq!(mail["thread"], opened["message_seq"]);
    assert_eq!(mail["payload"], value!({"1":{"choice":"a"}}));
}

fn assert_agent_forbidden(client: &Client, decision: i64, terminal: &str) {
    let key = request_key(terminal, "agent-answer");
    let _error = rpc_error(
        client,
        wire::DECISION_ANSWER,
        &answer(decision, Some(key.clone())),
        errors::DECISION_FORBIDDEN,
    );
    let _error = rpc_error(
        client,
        SHOW,
        &value!({"id": decision, "caller": key.caller}),
        errors::DECISION_FORBIDDEN,
    );
}

#[test]
fn agent_terminal_cannot_answer_decision() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    let worker = start_worker(
        &f,
        &terminal,
        &install(&f, IDLE_WORKER),
        &["--spec", "Worker"],
    );
    let decision = decision_id(&opened);
    assert_agent_forbidden(&client, decision, &terminal);
    assert_agent_forbidden(&client, decision, &id(&worker["terminal"]));
    assert_agent_forbidden(&client, decision, &home_chat(&f));
}

#[test]
fn another_run_coordinator_cannot_answer_or_show_decision() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let other = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    assert_agent_forbidden(&client, decision_id(&opened), &other);
}

#[test]
fn gui_style_answer_without_caller_is_accepted() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    let params = value!({
        "id": decision_id(&opened), "request_id": "gui-answer", "recommended": true,
        "expected_version": opened["version"], "recommended_items": [1],
    });
    let first: Value = client.call(wire::DECISION_ANSWER, &params).unwrap();
    let replay: Value = client.call(wire::DECISION_ANSWER, &params).unwrap();
    assert_eq!(first["decision"]["status"], "answered");
    assert_eq!(first, replay);
    let messages = call(&f, &terminal, &["check", "--types", "answer"]);
    assert_eq!(messages["messages"].as_array().unwrap().len(), 1);
}

#[test]
fn second_different_answer_conflicts_after_completion() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    let decision = decision_id(&opened);
    let person = f.run("exec /bin/cat");
    let gui = answer(decision, None);
    let second = wire::DecisionAnswer {
        recommended: false,
        recommended_items: Vec::new(),
        picks: vec![wire::DecisionPick::Text {
            item: 1,
            text: "Change it".into(),
        }],
        ..answer(decision, Some(request_key(&person, "different-answer")))
    };
    let person_client = f.client().unwrap();
    let ready = std::sync::Barrier::new(2);
    let (gui, person) = std::thread::scope(|scope| {
        let gui = scope.spawn(|| {
            let _ready = ready.wait();
            client.call::<_, Value>(wire::DECISION_ANSWER, &gui)
        });
        let _ready = ready.wait();
        let person = person_client.call::<_, Value>(wire::DECISION_ANSWER, &second);
        (gui.join().unwrap(), person)
    });
    let (winner, loser) = match (gui, person) {
        (Ok(winner), Err(loser)) | (Err(loser), Ok(winner)) => (winner, loser),
        results => panic!("expected exactly one answer, got {results:?}"),
    };
    assert_eq!(winner["decision"]["status"], "answered");
    let super::ClientError::Rpc(error) = loser else {
        panic!("{loser:?}")
    };
    assert_eq!(error.message, errors::DECISION_CONFLICT);
    assert_eq!(
        call(&f, &terminal, &["check", "--types", "answer"])["messages"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn decision_show_returns_full_decision_and_forbids_agents() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let human = f.run("exec /bin/cat");
    let client = f.client().unwrap();
    let task = create_task(&client, &terminal, "show-task", None);
    let task = task["task"]["id"].as_i64().unwrap();
    let request = open_request(&terminal, Some(task));
    let opened = decide(&client, &request);
    let decision = decision_id(&opened);
    let gui: Value = client.call(SHOW, &value!({"id": decision})).unwrap();
    assert_eq!(gui["decision"], opened);
    assert_eq!(gui["decision"]["items"], value!(draft(Some(task)).items));
    assert_eq!(gui["decision"]["status"], "open");
    let key = request_key(&human, "terminal-answer");
    let answered: Value = client
        .call(wire::DECISION_ANSWER, &answer(decision, Some(key.clone())))
        .unwrap();
    let shown: Value = client
        .call(SHOW, &value!({"id": decision, "caller": key.caller}))
        .unwrap();
    assert_eq!(shown["decision"], answered["decision"]);
    assert_eq!(shown["decision"]["answers"]["1"]["choice"], "a");
    assert_eq!(shown["decision"]["status"], "answered");
    assert_agent_forbidden(&client, decision, &terminal);
    let _error = rpc_error(&client, SHOW, &value!({"id": i64::MAX}), errors::NOT_FOUND);
    let _run = create_run(&f, &human);
    let _error = rpc_error(
        &client,
        wire::DECISION_ANSWER,
        &answer(decision, Some(key)),
        errors::DECISION_FORBIDDEN,
    );
}

#[test]
fn decision_option_key_cannot_exceed_the_text_limit() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let mut draft = draft(None);
    let key = "a".repeat(16 * 1024 + 1);
    draft.items[0].options[0].key.clone_from(&key);
    draft.items[0].recommended = Some(key);
    let request = wire::Decide {
        draft: Some(draft),
        ..open_request(&terminal, None)
    };
    let error = rpc_error(&client, wire::DECIDE, &request, errors::INVALID_PARAMS);
    assert!(
        error.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains("option key")
    );
}

fn home_chat(f: &Fixture) -> String {
    let path = install(f, IDLE_WORKER);
    let _created = text(
        f.cli()
            .env("PATH", &path)
            .env_remove("KRILL_TERMINAL_ID")
            .args(["bot", "create", "helper"])
            .output()
            .unwrap(),
    );
    text(
        f.cli()
            .env("PATH", path)
            .env_remove("KRILL_TERMINAL_ID")
            .args(["bot", "open", "helper"])
            .output()
            .unwrap(),
    )
    .trim()
    .into()
}

#[test]
fn home_chat_coordinator_also_gets_inbox_item() {
    let f = Fixture::new();
    let terminal = home_chat(&f);
    let run_id = create_run(&f, &terminal);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    let inbox = user_inbox(&client, false);
    assert_eq!(inbox.items.len(), 1);
    assert_eq!(inbox.items[0].decision_id, Some(decision_id(&opened)));
    let mail: Value = client
        .call(
            wire::INBOX,
            &wire::Inbox {
                recipient: "bot:helper".into(),
                after: 0,
                limit: 10,
            },
        )
        .unwrap();
    let messages = mail["messages"].as_array().unwrap();
    let note = messages.iter().find(|msg| msg["type"] == "note").unwrap();
    assert_eq!(note["payload"]["decision_id"], opened["id"]);
    assert_eq!(note["payload"]["inbox_id"], opened["inbox_id"]);
    assert!(
        note["body"]
            .as_str()
            .unwrap()
            .contains("Which policy should apply?")
    );
    assert!(note["delivered_at"].is_null());
    let history = messages
        .iter()
        .find(|msg| msg["type"] == "decision")
        .unwrap();
    assert_eq!(history["recipient"], format!("run:{run_id}"));
}

#[test]
fn decision_open_append_cancel_and_list_use_the_coordinator_run() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let other = coordinator(&f);
    let client = f.client().unwrap();
    let task = create_task(&client, &terminal, "cancel-task", None);
    let task = task["task"]["id"].as_i64().unwrap();
    let opened = decide(&client, &open_request(&terminal, Some(task)));
    let decision = decision_id(&opened);
    let mut request = open_request(&terminal, None);
    request.key = request_key(&terminal, "second-open");
    let error = rpc_error(&client, wire::DECIDE, &request, errors::DECISION_OPEN);
    assert!(
        error.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains(&decision.to_string())
    );
    request.append_to = Some(decision);
    request.key = request_key(&other, "foreign-append");
    let _error = rpc_error(&client, wire::DECIDE, &request, errors::INVALID_PARAMS);
    request.key = request_key(&terminal, "append");
    let appended = decide(&client, &request);
    assert_eq!(appended["items"].as_array().unwrap().len(), 2);
    assert_eq!(appended["inbox_id"], opened["inbox_id"]);
    assert_eq!(appended, decide(&client, &request));
    let mut list = value!({"caller": request.key.caller, "include_closed": false});
    let result: Value = client.call(wire::DECISION_LIST, &list).unwrap();
    assert_eq!(result["decisions"][0]["id"], appended["id"]);
    assert_eq!(result["decisions"][0]["item_count"], 2);
    let cancelled = decide(
        &client,
        &wire::Decide {
            key: request_key(&terminal, "cancel"),
            draft: None,
            append_to: None,
            cancel: Some(decision),
        },
    );
    assert_eq!(cancelled["status"], "cancelled");
    assert_eq!(
        call(&f, &terminal, &["task-list"])["tasks"][0]["status"],
        "ready"
    );
    let result: Value = client.call(wire::DECISION_LIST, &list).unwrap();
    assert_eq!(result["decisions"], value!([]));
    list["include_closed"] = value!(true);
    let result: Value = client.call(wire::DECISION_LIST, &list).unwrap();
    assert_eq!(result["decisions"][0]["id"], cancelled["id"]);
    assert_eq!(result["decisions"][0]["status"], "cancelled");
}

fn large_draft(count: usize) -> wire::DecisionDraft {
    let mut draft = draft(None);
    let item = draft.items.first_mut().unwrap();
    let text = "a".repeat(16 * 1024);
    item.context = Some(text.clone());
    let option = item.options.first_mut().unwrap();
    option.label.clone_from(&text);
    option.tradeoff = Some(text);
    let item = item.clone();
    draft.items.resize(count, item);
    draft
}

fn assert_decision_size_error(client: &Client, method: &str, request: &impl serde::Serialize) {
    let error = rpc_error(client, method, request, errors::INVALID_PARAMS);
    let detail = error.data.unwrap();
    let size = detail.get("detail").and_then(Value::as_str).unwrap();
    assert!(size.contains("524288"), "{size}");
    assert!(
        size.split_ascii_whitespace()
            .any(|word| { word.parse::<usize>().is_ok_and(|bytes| bytes > 524_288) }),
        "{size}"
    );
}

#[test]
fn oversized_creation_does_not_commit() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let task = create_task(&client, &terminal, "large-task", None);
    let task = task["task"]["id"].as_i64().unwrap();
    let mut draft = large_draft(11);
    draft.items[0].tasks.push(task);
    let mut request = wire::Decide {
        draft: Some(draft),
        ..open_request(&terminal, None)
    };
    assert_decision_size_error(&client, wire::DECIDE, &request);
    assert!(user_inbox(&client, false).items.is_empty());
    assert_eq!(
        call(&f, &terminal, &["task-list"])["tasks"][0]["status"],
        "ready"
    );
    let mail = call(&f, &terminal, &["check"]);
    assert_eq!(mail["messages"], value!([]));
    request.draft = Some(large_draft(1));
    assert_eq!(decide(&client, &request)["status"], "open");
}

#[test]
fn oversized_append_leaves_the_original_bundle_and_inbox() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let request = wire::Decide {
        draft: Some(large_draft(9)),
        ..open_request(&terminal, None)
    };
    let opened = decide(&client, &request);
    let mut draft = large_draft(3);
    "Extra question?".clone_into(&mut draft.items[0].question);
    let append = wire::Decide {
        key: request_key(&terminal, "large-append"),
        draft: Some(draft),
        append_to: Some(decision_id(&opened)),
        cancel: None,
    };
    assert_decision_size_error(&client, wire::DECIDE, &append);
    let shown: Value = client.call(SHOW, &value!({"id": opened["id"]})).unwrap();
    assert_eq!(shown["decision"], opened);
    let inbox = user_inbox(&client, false);
    assert_eq!(inbox.items.len(), 1);
    assert!(!inbox.items[0].body.contains("Extra question?"));
}

#[test]
fn oversized_answer_leaves_the_original_bundle_open() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(
        &client,
        &wire::Decide {
            draft: Some(large_draft(10)),
            ..open_request(&terminal, None)
        },
    );
    let request = wire::DecisionAnswer {
        picks: (1..=3)
            .map(|item| wire::DecisionPick::Text {
                item,
                text: "a".repeat(16 * 1024),
            })
            .collect(),
        ..answer(decision_id(&opened), None)
    };
    assert_decision_size_error(&client, wire::DECISION_ANSWER, &request);
    let shown: Value = client.call(SHOW, &value!({"id": opened["id"]})).unwrap();
    assert_eq!(shown["decision"], opened);
    assert_eq!(user_inbox(&client, false).items.len(), 1);
    assert_eq!(
        call(&f, &terminal, &["check", "--types", "answer"])["messages"],
        value!([])
    );
}

#[test]
fn decision_list_exposes_only_summary_fields_and_paginates_by_id() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let first = decide(&client, &open_request(&terminal, None));
    let _answered: Value = client
        .call(wire::DECISION_ANSWER, &answer(decision_id(&first), None))
        .unwrap();
    let mut second_request = open_request(&terminal, None);
    second_request.key = request_key(&terminal, "second-summary");
    let second = second_request.draft.as_mut().unwrap();
    second.title.clear();
    second.items[0].question = "가".repeat(200);
    let second = decide(&client, &second_request);
    let params = value!({"caller": second_request.key.caller, "include_closed": true, "limit": 1});
    let page: Value = client.call(wire::DECISION_LIST, &params).unwrap();
    assert_eq!(
        page["decisions"],
        value!([{
            "id": second["id"],
            "run_id": second["run_id"],
            "status": "open",
            "title": "가".repeat(160),
            "item_count": 1,
            "created_at": second["created_at"],
            "closed_at": null
        }])
    );
    assert_eq!(page["next_before"], second["id"]);
    let mut params = params;
    params["before"] = page["next_before"].clone();
    let next: Value = client.call(wire::DECISION_LIST, &params).unwrap();
    assert_eq!(next["decisions"].as_array().unwrap().len(), 1);
    assert_eq!(next["decisions"][0]["id"], first["id"]);
    assert_eq!(next["decisions"][0]["status"], "answered");
    assert!(next["decisions"][0]["closed_at"].is_i64());
    assert!(next["next_before"].is_null());
}

#[test]
fn invalid_decide_combinations_explain_the_allowed_shapes() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    for (draft, append_to, cancel) in [
        (None, None, None),
        (None, Some(1), None),
        (Some(draft(None)), None, Some(1)),
        (None, Some(1), Some(1)),
        (Some(draft(None)), Some(1), Some(1)),
    ] {
        let request = wire::Decide {
            key: request_key(&terminal, "invalid-shape"),
            draft,
            append_to,
            cancel,
        };
        let error = rpc_error(&client, wire::DECIDE, &request, errors::INVALID_PARAMS);
        let detail = error.data.unwrap();
        let detail = detail["detail"].as_str().unwrap();
        for name in ["draft", "append_to", "cancel"] {
            assert!(detail.contains(name), "{detail}");
        }
    }
}

#[cfg(debug_assertions)]
fn register_offline_device(f: &Fixture) {
    let _status = f.ok(&["remote", "enable", "--listen", "127.0.0.1:0"]);
    let offer: krill_protocol::api::RemotePairOfferResult =
        json_result(&f.ok(&["remote", "pair", "--json"]));
    let paired = Client::pair(
        &PairOffer::parse(&offer.uri).unwrap(),
        "phone",
        KeyPair::generate().unwrap(),
        std::time::Duration::from_secs(5),
    )
    .unwrap();
    let phone = Client::connect_remote(&paired.target).unwrap();
    let _: Empty = phone
        .call(
            PUSH_REGISTER,
            &PushRegisterParams {
                handle: "AAAAAAAAAAAAAAAAAAAAAA".into(),
            },
        )
        .unwrap();
    drop(phone);
    let _status = f.ok(&["remote", "disable"]);
}

#[cfg(debug_assertions)]
fn read_push(mut connection: &TcpStream) -> Value {
    connection.set_nonblocking(false).unwrap();
    connection
        .set_read_timeout(Some(std::time::Duration::from_secs(5)))
        .unwrap();
    let mut request = BufReader::new(connection);
    let mut line = String::new();
    assert_ne!(request.read_line(&mut line).unwrap(), 0);
    assert!(line.starts_with("POST /v1/send "), "{line}");
    let mut length = None;
    loop {
        line.clear();
        assert_ne!(request.read_line(&mut line).unwrap(), 0);
        if line == "\r\n" {
            break;
        }
        let (name, field) = line.split_once(':').unwrap();
        if name.eq_ignore_ascii_case("content-length") {
            length = Some(field.trim().parse().unwrap());
        }
    }
    let mut body = vec![0; length.unwrap()];
    request.read_exact(&mut body).unwrap();
    connection
        .write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
        .unwrap();
    serde_json::from_slice(&body).unwrap()
}

#[cfg(debug_assertions)]
#[test]
fn push_fixture_waits_for_a_delayed_request() {
    let gateway = TcpListener::bind("127.0.0.1:0").unwrap();
    let mut client = TcpStream::connect(gateway.local_addr().unwrap()).unwrap();
    let (connection, _) = gateway.accept().unwrap();
    connection.set_nonblocking(true).unwrap();
    std::thread::scope(|scope| {
        let sender = scope.spawn(|| {
            std::thread::sleep(std::time::Duration::from_millis(50));
            client
                .write_all(b"POST /v1/send HTTP/1.1\r\nContent-Length: 2\r\n\r\n{}")
                .unwrap();
        });
        assert_eq!(read_push(&connection), value!({}));
        sender.join().unwrap();
    });
}

#[cfg(debug_assertions)]
#[test]
fn append_does_not_push_again() {
    let f = Fixture::new();
    let terminal = {
        let path = install(&f, COORDINATOR);
        text(
            f.cli()
                .env("KRILL_PUSH_ALLOW_HTTP", "1")
                .env("PATH", path)
                .args(["agent", "launch", "--agent", "claude"])
                .output()
                .unwrap(),
        )
        .trim()
        .to_owned()
    };
    let _run = create_run(&f, &terminal);
    register_offline_device(&f);
    let gateway = TcpListener::bind("127.0.0.1:0").unwrap();
    gateway.set_nonblocking(true).unwrap();
    let url = format!("http://{}", gateway.local_addr().unwrap());
    let client = f.client().unwrap();
    let _: Empty = client
        .call(PUSH_GATEWAY_SET, &PushGatewaySetParams { url: Some(url) })
        .unwrap();
    let open = open_request(&terminal, None);
    let opened = decide(&client, &open);
    let decision = decision_id(&opened);
    expect_push(&gateway, decision);
    assert_eq!(opened, decide(&client, &open));
    let appended = decide(
        &client,
        &wire::Decide {
            key: request_key(&terminal, "append-push"),
            append_to: Some(decision),
            ..open
        },
    );
    assert_eq!(appended["items"].as_array().unwrap().len(), 2);
    assert_eq!(
        user_inbox(&client, false).items[0].decision_id,
        Some(decision)
    );
    let other = coordinator(&f);
    let another = decide(&client, &open_request(&other, None));
    expect_push(&gateway, decision_id(&another));
    std::thread::sleep(std::time::Duration::from_millis(150));
    assert_eq!(
        gateway.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}

#[cfg(debug_assertions)]
fn expect_push(gateway: &TcpListener, decision: i64) {
    let mut connection = None;
    until(|| {
        connection = gateway.accept().ok().map(|(stream, _)| stream);
        connection.is_some()
    });
    let push = read_push(&connection.unwrap());
    assert_eq!(
        push,
        value!({
            "handle": "AAAAAAAAAAAAAAAAAAAAAA",
            "kind": "decision",
            "term": format!("d{decision}")
        })
    );
}

#[test]
fn stale_decision_view_cannot_accept_new_items() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    let id = decision_id(&opened);
    let appended = decide(
        &client,
        &wire::Decide {
            key: request_key(&terminal, "append-decision"),
            draft: Some(draft(None)),
            append_to: Some(id),
            cancel: None,
        },
    );
    assert_eq!(appended["items"].as_array().unwrap().len(), 2);
    let request = value!({
        "id": id, "request_id": "stale-answer", "recommended": true,
        "expected_version": opened["version"].as_i64().unwrap_or(1),
        "recommended_items": [1],
    });
    let _error = rpc_error(
        &client,
        wire::DECISION_ANSWER,
        &request,
        "decision_conflict",
    );
    let shown: Value = client
        .call(SHOW, &wire::DecisionShow { caller: None, id })
        .unwrap();
    assert_eq!(shown["decision"]["answers"], value!({}));
}

#[test]
fn recommendations_only_apply_to_requested_item_numbers() {
    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let mut open = open_request(&terminal, None);
    let draft = open.draft.as_mut().unwrap();
    draft.items.push(draft.items[0].clone());
    let opened = decide(&client, &open);
    let result: Value = client
        .call(
            wire::DECISION_ANSWER,
            &value!({
                "id": decision_id(&opened), "request_id": "recommend-one", "recommended": true,
                "expected_version": opened["version"].as_i64().unwrap_or(1),
                "recommended_items": [2],
            }),
        )
        .unwrap();
    assert_eq!(result["decision"]["status"], "open");
    assert_eq!(result["decision"]["answers"], value!({"2":{"choice":"a"}}));
}

#[test]
fn old_decision_receipt_replays_but_unversioned_answer_requires_update() {
    use krill_core::receipts::{self, Reservation};
    use krill_core::store::Store;

    let f = Fixture::new();
    let terminal = coordinator(&f);
    let client = f.client().unwrap();
    let opened = decide(&client, &open_request(&terminal, None));
    let decision = decision_id(&opened);
    let request_id = "old-app-receipt";
    let legacy = value!({
        "key": null, "id": decision, "request_id": request_id,
        "recommended": true, "picks": []
    });
    let recorded = value!({"decision":{"id":decision,"status":"answered"}});
    let hash = receipts::payload_hash(wire::DECISION_ANSWER, &legacy);
    Store::open(&f.paths.db())
        .unwrap()
        .write(|tx| {
            assert!(matches!(
                receipts::reserve_in(tx, "user", request_id, &hash)?,
                Reservation::New
            ));
            receipts::complete_in(tx, "user", request_id, &recorded)
        })
        .unwrap();
    let replay: Value = client.call(wire::DECISION_ANSWER, &legacy).unwrap();
    assert_eq!(replay, recorded);
    let missing = rpc_error(
        &client,
        wire::DECISION_ANSWER,
        &value!({"id": decision, "request_id": "old-app-new", "recommended": true}),
        errors::DECISION_VERSION_REQUIRED,
    );
    assert!(
        missing.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains("앱/CLI를 업데이트하세요")
    );
    let shown: Value = client.call(SHOW, &value!({"id": decision})).unwrap();
    assert_eq!(shown["decision"]["status"], "open");
}
