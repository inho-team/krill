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
fn terminal_layout_replay_preserves_current_layout_and_same_pty() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let mut launch = daemon.run_params("exec /bin/cat");
    launch["request_id"] = json!("open-tab");
    launch["reconcile_registration"] = json!(true);
    let id = client.call("term.run_idempotent", launch.clone())["id"].clone();
    let mut document = spaces();
    document[0]["tabs"] = json!([{"id": "tab", "root": {"type": "pane", "term": id}}]);
    let write = json!({
        "request_id": "open-tab", "terminal": id, "expect_rev": 0, "spaces": document,
    });
    let saved = client.call("layout.terminal_set", write.clone());
    assert_eq!(saved["rev"], 1);
    document[0]["name"] = json!("Renamed elsewhere");
    let renamed = client.call(LAYOUT_SET, json!({"expect_rev":1,"spaces":document}));
    assert_eq!(renamed["rev"], 2);
    let mut retry = daemon.client();
    assert_eq!(retry.call("term.run_idempotent", launch)["id"], id);
    let replay = retry.call("layout.terminal_set", write);
    assert_eq!(replay["rev"], 2);
    assert_eq!(replay["spaces"], renamed["spaces"]);
    assert_eq!(
        retry.call("ls", json!({}))["terms"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
}

#[test]
fn terminal_close_retries_unconfirmed_exit_across_daemon_restart() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let stubborn = daemon.run(&mut client,
        "trap '' HUP; printf 'READY\\n'; while [ ! -e closeable ]; do sleep 0.1; done; trap - HUP; printf 'CLOSEABLE\\n'; exec /bin/cat");
    let other = daemon.run(&mut client, "exec /bin/cat");
    wait_for_output(&mut client, &stubborn, "READY");
    let mut document = spaces();
    document[0]["tabs"] = json!([{"id": "tab", "root": {
        "type": "split", "dir": "row", "ratio": 0.5,
        "a": {"type": "pane", "term": stubborn},
        "b": {"type": "pane", "term": other}
    }}]);
    let _saved = client.call(LAYOUT_SET, json!({"expect_rev":0,"spaces":document}));
    let close = json!({"request_id":"close-both","expect_rev":1,"spaces":spaces()});
    let first = client.call("layout.terminal_set", close.clone());
    assert_eq!(first["pending_closes"], json!([stubborn]));
    assert_eq!(first["rev"], 2);
    assert_eq!(
        client.call("ls", json!({}))["terms"]
            .as_array()
            .unwrap()
            .len(),
        1
    );
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    std::fs::write(daemon.home.join("closeable"), "").unwrap();
    daemon.start("rpc-test");
    let mut retry = daemon.client();
    wait_for_output(&mut retry, &stubborn, "CLOSEABLE");
    let result = retry.call("layout.terminal_set", close);
    assert_eq!(result["rev"], 2);
    assert_eq!(result["pending_closes"], json!([]));
    assert_eq!(retry.call("ls", json!({}))["terms"], json!([]));
}

fn wait_for_output(client: &mut super::Client, id: &Value, marker: &str) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(8);
    loop {
        let read = client.call("term.read", json!({"id":id}));
        if read
            .get("lines")
            .and_then(Value::as_array)
            .unwrap()
            .iter()
            .any(|line| line.as_str() == Some(marker))
        {
            return;
        }
        assert!(
            std::time::Instant::now() < deadline,
            "terminal did not print {marker}"
        );
        std::thread::sleep(std::time::Duration::from_millis(20));
    }
}
