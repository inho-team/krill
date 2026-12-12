use std::fs;
use std::time::Duration;

use serde_json::{Value, json};

use super::{Client, Daemon, Kind, Response, channel_id, editor::project};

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
fn pipelined_large_open_and_lease_survive_a_slow_reader() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let path = project(&daemon, &mut client).join("large");
    let text = "x".repeat(3 << 20);
    fs::write(&path, &text).unwrap();
    let open = client.queue_request("doc.open", json!({"path":path}));
    let lease = client.queue_request(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":path}),
    );
    let mut header = [0; krill_protocol::wire::HEADER];
    std::io::Read::read_exact(&mut client.stream, &mut header).unwrap();
    client.reader.push(&header);
    // Hold the first response in flight while the pipelined lease is pending.
    std::thread::sleep(Duration::from_secs(1));
    for id in [open, lease] {
        let frame = client.channel(0);
        assert_eq!(frame.kind, Kind::Data);
        let response: Response = serde_json::from_slice(&frame.payload).unwrap();
        assert_eq!(response.id, id);
        assert_eq!(response.result.unwrap()["text"], text.as_str());
    }
    let _info = client.call("daemon.info", json!({}));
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
fn workspace_edit_notifies_caller_and_is_visible_on_reconnect() {
    let mut daemon = Daemon::new();
    let mut caller = daemon.client();
    let file = project(&daemon, &mut caller).join("workspace-edit.txt");
    fs::write(&file, "old").unwrap();
    let open = caller.call("doc.open", json!({"path":file}));
    let _lease = caller.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":file}),
    );
    let mut desktop = daemon.client();
    let before = desktop.call("doc.open", json!({"path":file}));
    assert_eq!(before["text"], "old");
    drop(desktop);

    let events = subscribe(&mut caller);
    let changes = json!([{"text":"workspace edit"}]);
    let result = caller.call(
        "edit.apply",
        json!({"key":{"request_id":"apply"},"steps":[
            {"kind":"text","path":file,"base":{"version":open["version"]},"changes":changes}
        ]}),
    );
    assert_eq!(result, json!({"applied":true,"conflicts":[]}));
    let event = caller.event(events);
    assert_eq!(event["type"], "doc");
    assert_eq!(event["kind"], "changed");
    assert_eq!(event["path"], open["path"]);
    assert_eq!(event["version"], 2);
    assert_eq!(event["dirty"], true);
    assert_eq!(event["changes"], changes);

    let mut desktop = daemon.client();
    let reopened = desktop.call("doc.open", json!({"path":file}));
    assert_eq!(reopened["version"], event["version"]);
    assert_eq!(reopened["text"], "workspace edit");
    assert_eq!(reopened["dirty"], true);
}

#[test]
fn doc_open_path_matches_event_path() {
    let mut daemon = Daemon::new();
    let mut writer = daemon.client();
    let root = project(&daemon, &mut writer);
    let file = root.join("file.rs");
    fs::write(&file, "old").unwrap();
    let sep = std::path::MAIN_SEPARATOR;
    let alias = format!("{}{sep}.{sep}file.rs", root.display());
    let open = writer.call("doc.open", json!({"path":alias}));
    let canonical = open["path"].as_str().expect("canonical doc.open path");
    assert!(!canonical.starts_with(r"\\?\"));
    assert_eq!(
        fs::canonicalize(canonical).unwrap(),
        fs::canonicalize(file).unwrap()
    );
    let _lease = writer.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":canonical}),
    );
    let mut reader = daemon.client();
    let observed = reader.call("doc.open", json!({"path":canonical}));
    let channel = subscribe(&mut reader);
    let _change = writer.call(
        "doc.change",
        json!({"key":{"request_id":"change"},"path":canonical,"version":1,"changes":[{"text":"next"}]}),
    );
    assert_eq!(observed["path"], canonical);
    let event = reader.event(channel);
    assert_eq!(event["kind"], "changed");
    assert_eq!(event["path"], canonical);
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
    let open = client.call("doc.open", json!({"path":from}));
    let channel = subscribe(&mut client);
    let result = client.call(
        "edit.apply",
        json!({"key":{"request_id":"rename"},"steps":[{"kind":"rename","from":from,"to":to}]}),
    );
    assert_eq!(result["applied"], true);
    let event = client.event(channel);
    assert_eq!(event["kind"], "renamed");
    let reopened = client.call("doc.open", json!({"path":to}));
    assert_eq!(event["path"], open["path"]);
    assert_eq!(event["new_path"], reopened["path"]);
    assert_eq!(reopened["text"], "on disk");
}

#[test]
fn own_save_does_not_raise_disk_event() {
    let mut daemon = Daemon::new();
    let mut writer = daemon.client();
    let path = project(&daemon, &mut writer).join("watched");
    fs::write(&path, "old").unwrap();
    let mut subscriber = daemon.client();
    let _open = writer.call("doc.open", json!({"path":path}));
    let _lease = writer.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":path}),
    );
    let _open = subscriber.call("doc.open", json!({"path":path}));
    let events = subscribe(&mut subscriber);
    let _version = writer.call(
        "doc.change",
        json!({"key":{"request_id":"change"},"path":path,"version":1,"changes":[{"text":"saved"}]}),
    );
    assert_eq!(subscriber.event(events)["kind"], "changed");
    let _saved = writer.call("doc.save", json!({"key":{"request_id":"save"},"path":path}));
    assert_eq!(subscriber.event(events)["kind"], "saved");
    assert!(event_with_timeout(&mut subscriber, events, Duration::from_millis(500)).is_none());
}

#[test]
fn agent_write_reloads_clean_doc_and_flags_dirty_doc() {
    let mut daemon = Daemon::new();
    let mut a = daemon.client();
    let path = project(&daemon, &mut a).join("watched");
    fs::write(&path, "old").unwrap();
    let mut b = daemon.client();
    let _open = a.call("doc.open", json!({"path":path}));
    let _lease = a.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":path}),
    );
    let _open = b.call("doc.open", json!({"path":path}));
    let events = subscribe(&mut b);
    krill_ide::editor::file::write_atomic(&path, b"fresh").unwrap();
    let disk = b.event(events);
    assert_eq!(disk["kind"], "disk");
    assert_eq!(disk["version"], 2);
    assert_eq!(disk["changes"], json!([{"text":"fresh"}]));
    let _version = a.call("doc.change", json!({"key":{"request_id":"change"},"path":path,"version":2,"changes":[{"text":"unsaved"}]}));
    assert_eq!(b.event(events)["kind"], "changed");
    fs::write(&path, "external").unwrap();
    let disk = b.event(events);
    assert_eq!(disk["kind"], "disk");
    assert_eq!(disk["version"], 3);
    assert!(disk["changes"].is_null());
    assert_eq!(
        disk["disk_hash"],
        krill_ide::editor::file::hash(b"external")
    );
    assert_eq!(
        a.request("doc.save", json!({"key":{"request_id":"save"},"path":path}))
            .unwrap_err()
            .message,
        "fs_conflict"
    );
    fs::remove_file(&path).unwrap();
    let removed = b.event(events);
    assert_eq!(removed["kind"], "disk");
    assert!(removed["disk_hash"].is_null());
}

#[test]
fn case_only_rename_moves_open_document_and_on_disk_name() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client).canonicalize().unwrap();
    let upper = root.join("Foo.rs");
    let lower = root.join("foo.rs");
    fs::write(&upper, "target text").unwrap();
    let open = client.call("doc.open", json!({"path":upper}));
    let _lease = client.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":upper}),
    );
    let _version = client.call("doc.change", json!({"key":{"request_id":"change"},"path":upper,"version":1,"changes":[{"text":"unsaved"}]}));
    let events = subscribe(&mut client);
    let renamed = client.call(
        "edit.apply",
        json!({"key":{"request_id":"case-rename"},"steps":[{"kind":"rename","from":upper,"to":lower}]}),
    );
    assert_eq!(renamed, json!({"applied":true,"conflicts":[]}));
    let names: Vec<_> = fs::read_dir(&root)
        .unwrap()
        .map(|entry| entry.unwrap().file_name())
        .collect();
    assert!(names.iter().any(|name| name == "foo.rs"));
    assert!(!names.iter().any(|name| name == "Foo.rs"));
    let event = client.event(events);
    assert_eq!(event["kind"], "renamed");
    let reopened = client.call("doc.open", json!({"path":lower}));
    assert_eq!(event["path"], open["path"]);
    assert_eq!(event["new_path"], reopened["path"]);
    assert_eq!(reopened["text"], "unsaved");
}

#[test]
fn doc_open_read_limit_includes_size_and_limit() {
    use krill_client::{Client as EditorClient, ConnectOptions};
    use krill_protocol::editor::{DocDiskStatus, DocPathParams};

    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let path = project(&daemon, &mut client).join("oversized");
    let limit = krill_ide::editor::READ_MAX_BYTES;
    fs::File::create(&path)
        .unwrap()
        .set_len(limit + 42)
        .unwrap();

    let error = client
        .request("doc.open", json!({"path":path}))
        .unwrap_err();
    assert_eq!(error.message, "fs_too_large");
    let data = error.data.unwrap();
    assert_eq!(data["size_bytes"], limit + 42);
    assert_eq!(data["limit_bytes"], limit);

    let mut options = ConnectOptions::new(daemon.paths.clone(), std::path::PathBuf::new());
    options.autostart = false;
    let client = EditorClient::connect(&options).unwrap();
    let status = client
        .open_document(&DocPathParams {
            path: path.to_string_lossy().into_owned(),
        })
        .unwrap_err()
        .document_disk_status();
    assert_eq!(
        status,
        Some(DocDiskStatus::TooLarge {
            size_bytes: limit + 42,
            limit_bytes: limit
        })
    );
}

#[test]
fn disk_binary_transition_is_visible_to_openers_and_reopening_clients() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let path = project(&daemon, &mut client).join("converted");
    fs::write(&path, "original").unwrap();
    assert_eq!(
        client.call("doc.open", json!({"path":path}))["text"],
        "original"
    );
    let events = subscribe(&mut client);
    krill_ide::editor::file::write_atomic(&path, b"\0binary").unwrap();
    let event = client.event(events);
    assert_eq!(event["kind"], "disk");
    assert_eq!(event["disk_status"]["kind"], "binary");
    assert!(event["changes"].is_null());
    let reopened = client.call("doc.open", json!({"path":path}));
    assert_eq!(reopened["disk_status"]["kind"], "binary");
    assert_eq!(reopened["text"], "original");
}

#[test]
fn resource_delete_with_case_alias_preserves_dirty_document() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client);
    let path = root.join("Foo.rs");
    let alias = root.join("foo.rs");
    fs::write(&path, "original").unwrap();
    if !alias.exists() {
        return;
    }
    let _open = client.call("doc.open", json!({"path":path}));
    let _lease = client.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":path}),
    );
    let _version = client.call("doc.change", json!({"key":{"request_id":"change"},"path":path,"version":1,"changes":[{"text":"unsaved"}]}));
    let result = client.call(
        "edit.apply",
        json!({"key":{"request_id":"delete-alias"},"steps":[{"kind":"delete","path":alias}]}),
    );
    assert_eq!(
        result,
        json!({"applied":false,"conflicts":[{"path":alias,"reason":"dirty"}]})
    );
    assert_eq!(fs::read(&path).unwrap(), b"original");
}

#[test]
fn save_after_disk_delete_needs_expect_missing() {
    for from_recovery in [false, true] {
        let mut daemon = Daemon::new();
        let mut client = daemon.client();
        let path = project(&daemon, &mut client).join("deleted");
        fs::write(&path, "on disk").unwrap();
        let _open = client.call("doc.open", json!({"path":path}));
        let _lease = client.call(
            "doc.lease",
            json!({"key":{"request_id":"lease"},"path":path}),
        );
        let _version = client.call("doc.change", json!({"key":{"request_id":"change"},"path":path,"version":1,"changes":[{"text":"unsaved"}]}));
        fs::remove_file(&path).unwrap();
        if from_recovery {
            let _close = client.call("doc.close", json!({"path":path}));
            let restored = client.call("doc.open", json!({"path":path}));
            assert_eq!(restored["text"], "unsaved");
            assert_eq!(restored["dirty"], true);
            let _lease = client.call(
                "doc.lease",
                json!({"key":{"request_id":"re-lease"},"path":path}),
            );
        }
        let error = client
            .request(
                "doc.save",
                json!({"key":{"request_id":"save-default"},"path":path}),
            )
            .unwrap_err();
        assert_eq!(error.message, "fs_conflict");
        assert_eq!(error.data.unwrap().get("disk_hash"), Some(&Value::Null));
        assert!(!path.exists());
        let saved = client.call(
            "doc.save",
            json!({"key":{"request_id":"create"},"path":path,"expect_missing":true}),
        );
        assert_eq!(saved["hash"], krill_ide::editor::file::hash(b"unsaved"));
        assert_eq!(fs::read(&path).unwrap(), b"unsaved");
        if from_recovery {
            assert_eq!(
                fs::read_dir(daemon.paths.editor_recovery())
                    .unwrap()
                    .count(),
                0
            );
        }
    }
}

#[test]
fn expect_missing_conflicts_when_file_exists() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let path = project(&daemon, &mut client).join("existing");
    fs::write(&path, "on disk").unwrap();
    let _open = client.call("doc.open", json!({"path":path}));
    let _lease = client.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":path}),
    );
    let _version = client.call("doc.change", json!({"key":{"request_id":"change"},"path":path,"version":1,"changes":[{"text":"unsaved"}]}));
    for (id, bytes) in [("text", b"replacement".as_slice()), ("binary", b"\0binary")] {
        fs::write(&path, bytes).unwrap();
        let hash = krill_ide::editor::file::hash(bytes);
        let error = client
            .request(
                "doc.save",
                json!({"key":{"request_id":id},"path":path,"base_hash":hash,"expect_missing":true}),
            )
            .unwrap_err();
        assert_eq!(error.message, "fs_conflict");
        assert_eq!(error.data.unwrap()["disk_hash"], hash);
        assert_eq!(fs::read(&path).unwrap(), bytes);
    }
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_len(9 << 20)
        .unwrap();
    for (id, expect_missing) in [("large-default", false), ("large-missing", true)] {
        let error = client
            .request(
                "doc.save",
                json!({"key":{"request_id":id},"path":path,"expect_missing":expect_missing}),
            )
            .unwrap_err();
        assert_eq!(error.message, "fs_too_large");
    }
}

#[test]
fn draft_from_a_removed_project_can_be_listed_and_copied() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    let file = project.join("gone.txt");
    fs::write(&file, "on disk").unwrap();
    let opened = client.call("doc.open", json!({"path":file}));
    let _lease = client.call(
        "doc.lease",
        json!({"key":{"request_id":"lease"},"path":file}),
    );
    let _changed = client.call(
        "doc.change",
        json!({"key":{"request_id":"change"},"path":file,"version":1,"changes":[{"text":"keep this draft"}]}),
    );
    let _closed = client.call("doc.close", json!({"path":file}));
    fs::remove_dir_all(project).unwrap();

    let list = client.call("doc.recovery.list", json!({}));
    let entries = list["drafts"].as_array().unwrap();
    assert_eq!(entries.len(), 1);
    let entry = entries.first().unwrap();
    assert_eq!(entry["path"], opened["path"]);
    let copied = client.call("doc.recovery.read", json!({"id":entry["id"]}));
    assert_eq!(copied["text_base64"], "a2VlcCB0aGlzIGRyYWZ0");
    assert!(!file.exists());
}
