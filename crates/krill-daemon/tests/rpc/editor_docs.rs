use std::fs;
use std::time::Duration;

use serde_json::{Value, json};

use super::{Client, Daemon, Kind, channel_id, editor::project};

pub(super) fn subscribe(client: &mut Client) -> u32 {
    let channel = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(
        client.event(channel).get("type").and_then(Value::as_str),
        Some("snapshot")
    );
    channel
}

#[expect(
    clippy::unwrap_used,
    clippy::panic,
    reason = "Only the expected socket timeout is accepted in an isolated RPC test"
)]
pub(super) fn event_with_timeout(
    client: &mut Client,
    channel: u32,
    timeout: Duration,
) -> Option<Value> {
    client.stream.set_read_timeout(Some(timeout)).unwrap();
    let mut bytes = [0; 8192];
    let event = loop {
        if let Some(frame) = client.reader.next().unwrap() {
            if frame.channel != channel {
                client.queued.push_back(frame);
                continue;
            }
            assert_eq!(frame.kind, Kind::Data);
            client.credit(channel, frame.payload.len());
            break Some(serde_json::from_slice(&frame.payload).unwrap());
        }
        match std::io::Read::read(&mut client.stream, &mut bytes) {
            Ok(0) => break None,
            Ok(count) => client.reader.push(bytes.get(..count)?),
            Err(error)
                if matches!(
                    error.kind(),
                    std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut
                ) =>
            {
                break None;
            }
            Err(error) => panic!("socket event failed: {error}"),
        }
    };
    client
        .stream
        .set_read_timeout(Some(super::TIMEOUT))
        .unwrap();
    event
}

#[test]
fn disconnect_keeps_buffer_and_frees_lease() {
    let mut daemon = Daemon::new();
    let mut desktop = daemon.client();
    let file = project(&daemon, &mut desktop).join("open.rs");
    fs::write(&file, "old").unwrap();
    let mut phone = daemon.client();
    let opened = desktop.call("doc.open", json!({"path":file}));
    let _open = phone.call("doc.open", json!({"path":file}));
    let _lease = desktop.call("doc.lease", json!({"key":{"request_id":"1"},"path":file}));
    let _version = desktop.call("doc.change", json!({"key":{"request_id":"2"},"path":file,"version":1,"changes":[{"text":"unsaved 한글😀"}]}));
    let events = subscribe(&mut phone);
    drop(desktop);
    let event = phone.event(events);
    assert_eq!(event["type"], "doc");
    assert_eq!(event["kind"], "lease");
    assert!(event["holder"].is_null());
    let lease = phone.call("doc.lease", json!({"key":{"request_id":"1"},"path":file}));
    assert_eq!(lease["text"], "unsaved 한글😀");
    assert_ne!(lease["you"], opened["you"]);
}

#[test]
fn doc_events_reach_only_openers() {
    let mut daemon = Daemon::new();
    let mut a = daemon.client();
    let file = project(&daemon, &mut a).join("a");
    fs::write(&file, "old").unwrap();
    let _opened = a.call("doc.open", json!({"path":file}));
    let mut b = daemon.client();
    let mut other = daemon.client();
    let _opened = b.call("doc.open", json!({"path":file}));
    let _lease = a.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":file}),
    );
    let seen = subscribe(&mut b);
    let ignored = subscribe(&mut other);
    let _version = a.call(
        "doc.change",
        json!({"key":{"request_id":"change"},"path":file,"version":1,"changes":[{"text":"next"}]}),
    );
    assert_eq!(b.event(seen)["kind"], "changed");
    assert!(event_with_timeout(&mut other, ignored, Duration::from_millis(200)).is_none());
}

#[test]
fn fs_write_to_open_doc_acts_like_external_write() {
    let mut daemon = Daemon::new();
    let mut a = daemon.client();
    let file = project(&daemon, &mut a).join("a");
    fs::write(&file, "old").unwrap();
    let mut b = daemon.client();
    let opened = b.call("doc.open", json!({"path":file}));
    let events = subscribe(&mut b);
    let _write = a.call("fs.write", json!({"key":{"request_id":"write"},"path":file,"base_hash":opened["disk_hash"],"text":"written"}));
    let event = b.event(events);
    assert_eq!(event["kind"], "disk");
    assert_eq!(event["version"], 2);
    assert_eq!(event["changes"], json!([{"text":"written"}]));
}

#[test]
fn forbidden_path_conflicts() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    let allowed = project.join("a");
    let outside = daemon.home.join("outside");
    fs::write(&allowed, "old").unwrap();
    let read = client.call("fs.read", json!({"path":allowed}));
    let result = client.call("edit.apply", json!({"key":{"request_id":"apply"},"steps":[
        {"kind":"text","path":allowed,"base":{"hash":read["hash"]},"changes":[{"text":"wrong"}]},
        {"kind":"text","path":outside,"base":{"hash":"x"},"changes":[{"text":"wrong"}]},
    ]}));
    assert_eq!(
        result,
        json!({"applied":false,"conflicts":[{"path":outside,"reason":"forbidden"}]})
    );
    assert_eq!(fs::read(&allowed).unwrap(), b"old");
}

#[test]
fn resource_rename_updates_the_wire_path() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client).canonicalize().unwrap();
    let from = project.join("old");
    let to = project.join("new");
    fs::write(&from, "on disk").unwrap();
    let _open = client.call("doc.open", json!({"path":from}));
    let channel = subscribe(&mut client);
    let result = client.call(
        "edit.apply",
        json!({"key":{"request_id":"rename"},"steps":[{"kind":"rename","from":from,"to":to}]}),
    );
    assert_eq!(result["applied"], true);
    let event = client.event(channel);
    assert_eq!(event["kind"], "renamed");
    assert_eq!(event["path"], json!(from));
    assert_eq!(event["new_path"], json!(to));
    assert_eq!(
        client.call("doc.open", json!({"path":to}))["text"],
        "on disk"
    );
}
