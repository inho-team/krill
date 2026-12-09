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
