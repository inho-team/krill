//! Typed Inbox, decision and wiki calls against a real daemon.

use std::future::Future;

use krill_bridge::api::inbox::views::MemoryDecisionView;
use krill_bridge::api::inbox::{DecisionAnswerInput, DecisionPickView};
use krill_bridge::api::wiki::WikiAddInput;
use serde_json::{Value, json};

use super::{RPC_RUNTIME, isolated, local};

fn block<T>(future: impl Future<Output = T>) -> T {
    RPC_RUNTIME.0.block_on(future)
}

fn raw(session: &krill_bridge::api::session::Session, method: &str, params: &Value) -> Value {
    let text = block(session.call(method.into(), params.to_string())).unwrap();
    serde_json::from_str(&text).unwrap()
}

fn terminal(session: &krill_bridge::api::session::Session, home: &str) -> u64 {
    raw(
        session,
        "run",
        &json!({"argv": ["/bin/sh", "-c", "exec cat"], "cwd": home,
            "cols": 80, "rows": 24, "env": []}),
    )
    .pointer("/id")
    .and_then(Value::as_u64)
    .unwrap()
}

fn key(terminal: u64, id: &str) -> Value {
    json!({"caller": {"terminal": terminal}, "request_id": id})
}

fn open_decision(session: &krill_bridge::api::session::Session, home: &str) -> i64 {
    let coordinator = terminal(session, home);
    let _run = raw(
        session,
        "orch.run_create",
        &json!({"key": key(coordinator, "run"), "objective": "decide"}),
    );
    let opened = raw(
        session,
        "orch.decide",
        &json!({"key": key(coordinator, "open"), "draft": {"title": "Pick a plan", "items": [
            {"question": "Which?", "context": "Because", "recommended": "a",
             "options": [{"key": "a", "label": "Plan A", "tradeoff": "Slower"},
                         {"key": "b", "label": "Plan B"}]},
            {"question": "Anything else?", "options": []}]},
            "append_to": null, "cancel": null}),
    );
    opened
        .pointer("/decision/id")
        .and_then(Value::as_i64)
        .unwrap()
}

#[test]
fn inbox_list_and_done_round_trip() {
    isolated("inbox_list_and_done_round_trip", |home| {
        let session = local(home);
        let coordinator = terminal(&session, home);
        let _note = raw(
            &session,
            "bots.notify",
            &json!({"key": key(coordinator, "n1"), "title": "Heads up", "body": "Details",
                "ticket_id": null}),
        );
        let listed = block(session.inbox_list(false)).unwrap();
        let json = raw(&session, "bots.inbox_list", &json!({"include_done": false}));
        assert_eq!(listed.items.len(), json["items"].as_array().unwrap().len());
        let item = listed.items.first().unwrap().clone();
        assert_eq!(
            (item.kind.as_str(), item.title.as_str()),
            ("notify", "Heads up")
        );
        assert_eq!(item.done_at, None);

        let shown = block(session.inbox_show("show-1".into(), item.id)).unwrap();
        assert_eq!(shown, item);
        let done = block(session.inbox_done("done-1".into(), item.id)).unwrap();
        assert!(done.done_at.is_some());
        assert_eq!(block(session.inbox_list(false)).unwrap().items.len(), 0);
        assert_eq!(block(session.inbox_list(true)).unwrap().items.len(), 1);
    });
}

#[test]
fn bot_list_memory_show_and_decide_typed() {
    isolated("bot_list_memory_show_and_decide_typed", |home| {
        let session = local(home);
        let _bot = raw(
            &session,
            "bots.bot_create",
            &json!({"key": key(0, "bot"), "name": "helper", "display_name": null,
                "role": "member", "agent": "claude", "model": null, "soul": null,
                "env": [["PATH", "/usr/bin:/bin"]]}),
        );
        let bots = block(session.bot_list(false)).unwrap();
        assert_eq!(bots.len(), 1);
        assert_eq!(bots[0].name, "helper");
        assert_eq!(bots[0].archived_at, None);
        let memory = block(session.memory_show("mem-1".into(), "helper".into())).unwrap();
        assert_eq!(memory.broken, None);
        assert_eq!(memory.pending.len(), 0);
        let error = block(session.memory_show("mem-2".into(), "ghost".into())).unwrap_err();
        assert!(error.to_string().starts_with("rpc:"), "{error}");
        let bad = block(session.memory_decide(
            "dec-1".into(),
            vec![MemoryDecisionView {
                id: 1,
                pick: "maybe".into(),
            }],
        ))
        .unwrap_err();
        assert_eq!(bad.to_string(), "invalid:memory pick:maybe");
        let missing = block(session.memory_decide(
            "dec-2".into(),
            vec![MemoryDecisionView {
                id: 99,
                pick: "approve".into(),
            }],
        ))
        .unwrap_err();
        assert!(missing.to_string().starts_with("rpc:"), "{missing}");
    });
}

#[test]
fn decision_show_typed() {
    isolated("decision_show_typed", |home| {
        let session = local(home);
        let id = open_decision(&session, home);
        let shown = block(session.decision_show(id)).unwrap();
        let json = raw(&session, "orch.decision_show", &json!({"id": id}));
        assert_eq!(
            json.pointer("/decision/title").and_then(Value::as_str),
            Some(shown.title.as_str())
        );
        assert_eq!(shown.status.as_deref(), Some("open"));
        assert_eq!(
            shown.version,
            json.pointer("/decision/version").and_then(Value::as_i64)
        );
        assert_eq!(shown.items.len(), 2);
        let first = &shown.items[0];
        assert_eq!(first.question, "Which?");
        assert_eq!(first.recommended.as_deref(), Some("a"));
        assert_eq!(first.options[0].tradeoff.as_deref(), Some("Slower"));
        assert_eq!(first.options[1].tradeoff, None);
        assert_eq!(shown.answers.len(), 0);
    });
}

#[test]
fn decision_answer_typed() {
    isolated("decision_answer_typed", |home| {
        let session = local(home);
        let id = open_decision(&session, home);
        let version = block(session.decision_show(id)).unwrap().version.unwrap();

        let partial = block(session.decision_answer(
            id,
            "answer-1".into(),
            version,
            DecisionAnswerInput::Picks {
                picks: vec![DecisionPickView::Choice {
                    item: 1,
                    key: "b".into(),
                }],
            },
        ))
        .unwrap();
        assert_eq!(partial.status.as_deref(), Some("open"));
        assert_eq!(partial.answers.len(), 1);
        assert_eq!(partial.answers[0].item, 1);
        assert_eq!(partial.answers[0].choice.as_deref(), Some("b"));
        let done = block(session.decision_answer(
            id,
            "answer-2".into(),
            partial.version.unwrap(),
            DecisionAnswerInput::Picks {
                picks: vec![DecisionPickView::Text {
                    item: 2,
                    text: "later".into(),
                }],
            },
        ))
        .unwrap();
        assert_eq!(done.status.as_deref(), Some("answered"));
        assert_eq!(done.answers[1].text.as_deref(), Some("later"));
        let stale = block(session.decision_answer(
            id,
            "answer-3".into(),
            version,
            DecisionAnswerInput::RecommendedItems { items: vec![1] },
        ))
        .unwrap_err();
        assert!(stale.to_string().starts_with("rpc:"), "{stale}");
    });
}

#[test]
fn decision_recommended_items_answer_typed() {
    isolated("decision_recommended_items_answer_typed", |home| {
        let session = local(home);
        let id = open_decision(&session, home);
        let shown = block(session.decision_show(id)).unwrap();
        let answered = block(session.decision_answer(
            id,
            "rec-1".into(),
            shown.version.unwrap(),
            DecisionAnswerInput::RecommendedItems { items: vec![1] },
        ))
        .unwrap();
        assert_eq!(answered.answers[0].choice.as_deref(), Some("a"));
        let replay = block(session.decision_answer(
            id,
            "rec-1".into(),
            shown.version.unwrap(),
            DecisionAnswerInput::RecommendedItems { items: vec![1] },
        ))
        .unwrap();
        assert_eq!(replay, answered);
    });
}

#[test]
fn wiki_add_list_search_show_typed() {
    isolated("wiki_add_list_search_show_typed", |home| {
        let session = local(home);
        block(session.wiki_add(
            "add-1".into(),
            WikiAddInput::Text {
                name: "memo".into(),
                text: "remember the milk".into(),
            },
        ))
        .unwrap();
        block(session.wiki_add(
            "add-2".into(),
            WikiAddInput::File {
                name: "blob.bin".into(),
                content: vec![0, 1, 2, 255],
            },
        ))
        .unwrap();
        let listed = block(session.wiki_list(None)).unwrap();
        let json = raw(&session, "wiki.list", &json!({}));
        assert_eq!(listed.pages.len(), json["pages"].as_array().unwrap().len());
        assert_eq!(listed.pending_batch, None);
        assert_eq!(
            block(session.wiki_search("milk".into(), 30)).unwrap().len(),
            0
        );
        let shown = block(session.wiki_show("pages/none.md".into(), false, None)).unwrap_err();
        assert!(shown.to_string().starts_with("rpc:"), "{shown}");
        let batch = block(session.wiki_batch_show(404)).unwrap_err();
        assert!(batch.to_string().starts_with("rpc:"), "{batch}");
        let apply = block(session.wiki_batch_apply("apply-1".into(), 404, vec![])).unwrap_err();
        assert!(apply.to_string().starts_with("rpc:"), "{apply}");
        let reject = block(session.wiki_batch_reject("reject-1".into(), 404)).unwrap_err();
        assert!(reject.to_string().starts_with("rpc:"), "{reject}");
        // Sharing is off in a fresh daemon, so the daemon itself rejects the edit.
        let resolve = block(session.wiki_edit_resolve("9".into(), false)).unwrap_err();
        assert!(resolve.to_string().starts_with("rpc:"), "{resolve}");
    });
}
