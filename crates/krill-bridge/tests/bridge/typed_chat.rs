//! Typed chat, terminal-size and push calls against a real daemon.

use std::future::Future;
use std::path::Path;
use std::sync::mpsc::{self, RecvTimeoutError};
use std::time::Duration;

use krill_bridge::api::chat::channel::ChatUpdateView;
use krill_bridge::api::chat::{ChatItemView, ChatRoleView};
use krill_bridge::api::session::Session;
use krill_bridge::api::term_size::SizePolicyView;
use serde_json::json;

use super::{RPC_RUNTIME, isolated, local, rpc, wait_for};

fn block<T>(future: impl Future<Output = T>) -> T {
    RPC_RUNTIME.0.block_on(future)
}

fn spawn(session: &Session, home: &str, argv: &[&str]) -> u32 {
    let created = rpc(
        session,
        "run",
        &json!({"argv": argv, "cwd": home, "cols": 80, "rows": 24, "env": []}),
    );
    u32::try_from(
        created
            .get("id")
            .and_then(serde_json::Value::as_u64)
            .unwrap(),
    )
    .unwrap()
}

#[test]
fn term_size_policy_round_trips() {
    isolated("term_size_policy_round_trips", |home| {
        let session = local(home);
        let id = spawn(&session, home, &["/bin/cat"]);
        let seven = SizePolicyView {
            restore_after_minutes: Some(7),
        };
        let policy = |id| block(session.term_size_policy(id)).unwrap();
        // The built-in default applies until something is set.
        assert_eq!(policy(None).restore_after_minutes, Some(5));
        block(session.term_size_set_policy(None, Some(seven))).unwrap();
        assert_eq!(policy(None).restore_after_minutes, Some(7));
        let own = SizePolicyView {
            restore_after_minutes: None,
        };
        block(session.term_size_set_policy(Some(id), Some(own))).unwrap();
        assert_eq!(policy(Some(id)).restore_after_minutes, None);
        // Clearing a terminal's own policy falls back to the computer default.
        block(session.term_size_set_policy(Some(id), None)).unwrap();
        assert_eq!(policy(Some(id)), seven);
        block(session.term_size_reclaim(id)).unwrap();
    });
}

#[test]
fn send_bytes_reaches_terminal() {
    isolated("send_bytes_reaches_terminal", |home| {
        let session = local(home);
        let id = spawn(&session, home, &["/bin/cat"]);
        block(session.send_bytes(id, b"hi\n".to_vec())).unwrap();
        drop(wait_for(|| {
            let screen = rpc(&session, "term.read", &json!({"id": id}));
            screen["lines"]
                .as_array()
                .is_some_and(|lines| lines.iter().any(|line| line == "hi"))
                .then_some(screen)
        }));
    });
}

#[test]
fn chat_history_on_plain_terminal_is_typed() {
    isolated("chat_history_on_plain_terminal_is_typed", |home| {
        let session = local(home);
        let id = spawn(&session, home, &["/bin/cat"]);
        let raw = block(session.call("chat.history".into(), json!({"id": id}).to_string()));
        let typed = block(session.chat_history(id, None, None));
        match (raw, typed) {
            (Err(raw), Err(typed)) => assert_eq!(typed.to_string(), raw.to_string()),
            (Ok(raw), Ok(typed)) => {
                let raw: serde_json::Value = serde_json::from_str(&raw).unwrap();
                assert_eq!(
                    raw["entries"].as_array().unwrap().len(),
                    typed.entries.len()
                );
            }
            (raw, typed) => panic!("raw {raw:?} and typed {typed:?} disagree"),
        }
    });
}

#[test]
fn chat_reply_and_prompt_answer_match_json_path() {
    isolated(
        "typed_chat::chat_reply_and_prompt_answer_match_json_path",
        |home| {
            let session = local(home);
            let id = spawn(&session, home, &["/bin/cat"]);
            for confirm in [false, true] {
                let raw = block(session.call(
                    "chat.reply".into(),
                    json!({"id": id, "text": "x", "confirm": confirm}).to_string(),
                ))
                .unwrap();
                let raw: serde_json::Value = serde_json::from_str(&raw).unwrap();
                assert_eq!(raw["confirmed"].as_bool(), confirm.then_some(true));
                let typed = block(session.chat_reply(id, "x".into(), confirm)).unwrap();
                assert_eq!(typed.confirmed, raw["confirmed"] == true);
            }
            let raw = block(session.call(
                "prompt.answer".into(),
                json!({"id": id, "index": 1, "expect": "none"}).to_string(),
            ));
            let typed = block(session.prompt_answer(id, 1, "none".into()));
            assert_eq!(typed.unwrap_err().to_string(), raw.unwrap_err().to_string());
        },
    );
}

#[test]
fn push_calls_report_daemon_errors_like_the_json_path() {
    isolated(
        "push_calls_report_daemon_errors_like_the_json_path",
        |home| {
            let session = local(home);
            let raw = block(session.call("push.info".into(), "{}".into()));
            let typed = block(session.push_info());
            assert_eq!(raw.is_ok(), typed.is_ok(), "{raw:?} vs {typed:?}");
            if let (Err(raw), Err(typed)) = (&raw, &typed) {
                assert_eq!(typed.to_string(), raw.to_string());
            }
            let raw = block(session.call("push.view".into(), json!({"screen": null}).to_string()));
            let typed = block(session.push_view(None));
            assert_eq!(raw.is_ok(), typed.is_ok(), "{raw:?} vs {typed:?}");
        },
    );
}

/// Points terminal `id` at a Claude transcript holding one user message.
fn transcript(session: &Session, home: &str, id: u32, text: &str) {
    let path = Path::new(home).join("chat.jsonl");
    let line = json!({"type": "user", "message": {"role": "user", "content": text}});
    std::fs::write(&path, format!("{line}\n")).unwrap();
    drop(rpc(
        session,
        "agent.session.report",
        &json!({"id": id, "session": {"agent": "claude", "session_id": "s1", "transcript": path}}),
    ));
}

#[test]
fn chat_subscribe_streams_entries() {
    isolated("chat_subscribe_streams_entries", |home| {
        let session = local(home);
        let id = spawn(&session, home, &["/bin/cat"]);
        transcript(&session, home, id, "hello");
        let channel = session.chat_subscribe(id, None).unwrap();
        let (send, updates) = mpsc::channel();
        channel
            .relay_with(Box::new(move |update| send.send(update).is_ok()))
            .unwrap();
        let wait = Duration::from_secs(10);
        match updates.recv_timeout(wait).unwrap().unwrap() {
            ChatUpdateView::Entry(row) => {
                assert!(row.cursor > 0);
                assert_eq!(
                    row.item,
                    ChatItemView::Message {
                        role: ChatRoleView::User,
                        text: "hello".into()
                    }
                );
            }
            other => panic!("expected an entry, got {other:?}"),
        }
        assert_eq!(
            updates.recv_timeout(wait).unwrap().unwrap(),
            ChatUpdateView::CaughtUp
        );
        // The agent is idle, so only close() can end the blocked reader; its
        // exit drops the sender and disconnects the receiver.
        assert_eq!(
            updates.recv_timeout(Duration::from_millis(50)).unwrap_err(),
            RecvTimeoutError::Timeout
        );
        channel.close();
        assert_eq!(
            updates.recv_timeout(Duration::from_secs(2)).unwrap_err(),
            RecvTimeoutError::Disconnected
        );
        // Closing the channel leaves the session usable.
        drop(rpc(&session, "ls", &json!({})));
    });
}

#[test]
fn chat_subscribe_reports_daemon_errors_like_the_json_path() {
    isolated(
        "chat_subscribe_reports_daemon_errors_like_the_json_path",
        |home| {
            let session = local(home);
            let id = spawn(&session, home, &["/bin/cat"]);
            let raw = block(session.call("chat.subscribe".into(), json!({"id": id}).to_string()))
                .unwrap_err();
            let typed = session.chat_subscribe(id, None).err().unwrap();
            assert_eq!(typed.to_string(), raw.to_string());
            assert!(
                session
                    .chat_subscribe(id, Some(-1))
                    .err()
                    .unwrap()
                    .to_string()
                    .starts_with("range:cursor:")
            );
        },
    );
}
