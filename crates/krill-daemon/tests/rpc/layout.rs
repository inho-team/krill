use krill_protocol::layout::{LAYOUT_GET, LAYOUT_SET};
use serde_json::{Value, json};

use super::{Daemon, channel_id};

fn spaces() -> Value {
    json!([{"id":"space","name":"Space","path":"/project","worktree":null,"tabs":[]}])
}

#[test]
fn empty_layout_is_rev_zero() {
    let mut daemon = Daemon::new();
    assert_eq!(
        daemon.client().call(LAYOUT_GET, json!({})),
        json!({"rev":0,"spaces":[]})
    );
}

#[test]
fn set_then_get_persists_across_restart() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let saved = client.call(LAYOUT_SET, json!({"expect_rev":0,"spaces":spaces()}));
    assert_eq!(saved, json!({"rev":1,"spaces":spaces()}));
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    daemon.start("replacement");
    assert_eq!(daemon.client().call(LAYOUT_GET, json!({})), saved);
}

#[test]
fn stale_rev_is_rejected_and_event_sent() {
    let mut daemon = Daemon::new();
    let mut a = daemon.client();
    let mut b = daemon.client();
    let first = channel_id(&a.call("events.subscribe", json!({})));
    let second = channel_id(&b.call("events.subscribe", json!({})));
    assert_eq!(a.event(first)["type"], "snapshot");
    assert_eq!(b.event(second)["type"], "snapshot");
    assert_eq!(
        a.call(LAYOUT_SET, json!({"expect_rev":0,"spaces":spaces()}))["rev"],
        1
    );
    let err = b
        .request(LAYOUT_SET, json!({"expect_rev":0,"spaces":[]}))
        .unwrap_err();
    assert_eq!((err.code, err.message.as_str()), (-32009, "stale_rev"));
    assert_eq!(a.event(first), json!({"type":"layout","rev":1}));
    assert_eq!(b.event(second), json!({"type":"layout","rev":1}));
    assert_eq!(
        a.call(LAYOUT_SET, json!({"expect_rev":1,"spaces":[]}))["rev"],
        2
    );
    assert_eq!(a.event(first), json!({"type":"layout","rev":2}));
    assert_eq!(b.event(second), json!({"type":"layout","rev":2}));
}

#[test]
fn oversized_serialized_layout_is_rejected_before_storage() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let spaces: Vec<_> = (0..64)
        .map(|i| {
            json!({
                "id":i.to_string(), "name":"Space", "path":"/".repeat(4096), "tabs":[]
            })
        })
        .collect();
    let error = client
        .request(LAYOUT_SET, json!({"expect_rev":0,"spaces":spaces}))
        .unwrap_err();
    assert_eq!(error.code, -32602);
    assert_eq!(
        client.call(LAYOUT_GET, json!({})),
        json!({"rev":0,"spaces":[]})
    );
}

#[test]
fn corrupt_profile_database_recovers_layout_and_quarantines_sidecars() {
    use std::fs;

    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let saved = client.call(LAYOUT_SET, json!({"expect_rev":0,"spaces":spaces()}));
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();

    let db = daemon.paths.db();
    fs::write(&db, "corrupt db").unwrap();
    fs::write(
        daemon.paths.root.join("krill.db.backup.0"),
        "corrupt newest backup",
    )
    .unwrap();
    fs::write(
        daemon.paths.root.join("krill.db.backup.tmp"),
        "interrupted write",
    )
    .unwrap();
    fs::write(daemon.paths.root.join("krill.db-wal"), "corrupt wal").unwrap();
    fs::write(daemon.paths.root.join("krill.db-shm"), "corrupt shm").unwrap();
    daemon.start("replacement");

    assert_eq!(daemon.client().call(LAYOUT_GET, json!({})), saved);
    let quarantined = fs::read_dir(&daemon.paths.root)
        .unwrap()
        .flatten()
        .find(|entry| {
            entry
                .file_name()
                .to_string_lossy()
                .starts_with("krill.db.corrupt.")
        })
        .unwrap()
        .path();
    assert_eq!(
        fs::read(quarantined.join("krill.db")).unwrap(),
        b"corrupt db"
    );
    assert_eq!(
        fs::read(quarantined.join("krill.db-wal")).unwrap(),
        b"corrupt wal"
    );
    assert_eq!(
        fs::read(quarantined.join("krill.db-shm")).unwrap(),
        b"corrupt shm"
    );
}

#[test]
fn corrupt_session_json_falls_back_and_readopts_live_holder() {
    use std::fs;

    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let before_holder = fs::read(&daemon.paths.state_file).unwrap();
    let id = daemon.run(&mut client, "sleep 30");
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    let state = &daemon.paths.state_file;
    fs::write(state, "corrupt state").unwrap();
    fs::write(
        state.with_extension("json.backup.0"),
        "corrupt newest backup",
    )
    .unwrap();
    fs::write(state.with_extension("json.backup.1"), before_holder).unwrap();
    fs::write(state.with_extension("tmp"), "interrupted write").unwrap();
    daemon.start("replacement");

    let terms = daemon.client().call("ls", json!({}));
    assert_eq!(terms["terms"][0]["id"], id);
    assert!(
        fs::read_dir(&daemon.paths.root)
            .unwrap()
            .flatten()
            .any(|entry| {
                entry
                    .file_name()
                    .to_string_lossy()
                    .starts_with("state.json.corrupt.")
            })
    );
}
