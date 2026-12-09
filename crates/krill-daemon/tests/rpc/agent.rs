use std::fs;

use krill_protocol::agent::AGENT_SESSION_REPORT;
use serde_json::{Value, json};

use super::{Daemon, channel_id};

fn session(id: &Value, session_id: &str) -> Value {
    json!({"id": id, "session": {"agent":"claude","session_id":session_id,"transcript":"/tmp/s.jsonl"}})
}

#[test]
fn codex_transcript_resolved_from_session_id() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let home = daemon.home.join("codex");
    let folder = home.join("sessions/2026/12/09");
    fs::create_dir_all(&folder).unwrap();
    let transcript = folder.join("rollout-2026-12-09T00-00-00-s1.jsonl");
    fs::write(&transcript, "").unwrap();
    let _reported = client.call(AGENT_SESSION_REPORT, json!({
        "id":id, "session":{"agent":"codex", "session_id":"s1","transcript":null,"codex_home":home}
    }));
    assert_eq!(
        client.call("ls", json!({}))["terms"][0]["session"]["transcript"],
        json!(transcript)
    );
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    daemon.start("replacement");
    let ls = daemon.client().call("ls", json!({}));
    assert_eq!(ls["terms"][0]["session"]["transcript"], json!(transcript));
}

#[test]
fn invalid_session_id_rejected() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let err = client
        .request(AGENT_SESSION_REPORT, session(&id, "../x"))
        .unwrap_err();
    assert_eq!(err.code, -32602);
}

#[test]
fn session_change_emits_agent_event() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(client.event(events)["type"], "snapshot");
    for session_id in ["s1", "s1", "s2"] {
        let _reported = client.call(AGENT_SESSION_REPORT, session(&id, session_id));
    }
    let _next = client.call("status.report", json!({"id":id,"body":"state=working"}));
    assert_eq!(client.event(events), json!({"type":"agent","id":id}));
    assert_eq!(client.event(events), json!({"type":"agent","id":id}));
    assert_eq!(client.event(events)["type"], "status");
}
