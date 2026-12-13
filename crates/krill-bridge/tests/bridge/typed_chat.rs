//! Typed chat, terminal-size and push calls against a real daemon.

use std::future::Future;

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
fn chat_reply_and_prompt_answer_errors_match_json_path() {
    isolated(
        "chat_reply_and_prompt_answer_errors_match_json_path",
        |home| {
            let session = local(home);
            let id = spawn(&session, home, &["/bin/cat"]);
            let raw = block(session.call(
                "chat.reply".into(),
                json!({"id": id, "text": "x", "confirm": true}).to_string(),
            ));
            let typed = block(session.chat_reply(id, "x".into(), true));
            assert_eq!(raw.is_ok(), typed.is_ok());
            if let (Err(raw), Err(typed)) = (&raw, &typed) {
                assert_eq!(typed.to_string(), raw.to_string());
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
