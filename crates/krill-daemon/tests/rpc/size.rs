use krill_protocol::wire::Kind;

use super::{Daemon, channel_id, json};

fn resize(cols: u16, rows: u16) -> Vec<u8> {
    [cols.to_le_bytes(), rows.to_le_bytes()].concat()
}

#[test]
fn replay_drops_terminal_queries_and_reports_live_start() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        r"stty -echo; printf 'A\033[6nB\033[cC\033]11;?\007DONE'; read -r line",
    );
    let first = client.attach(&id);
    let raw = client.output(first, b"DONE");
    assert!(raw.windows(4).any(|bytes| bytes == b"\x1b[6n"));

    let attach = client.call("attach", json!({"id": id, "cols": 80, "rows": 24}));
    let second = channel_id(&attach);
    let replay = client.output(second, b"DONE");
    assert_eq!(replay, b"ABCDONE");
    assert_eq!(attach["replay_bytes"], 7);
    assert_eq!(attach["live_start"].as_u64(), Some(raw.len() as u64));

    let resumed = client.call(
        "attach",
        json!({"id": id, "cols": 80, "rows": 24, "resume": raw.len() - 4}),
    );
    let third = channel_id(&resumed);
    assert_eq!(client.output(third, b"DONE"), b"DONE");
    assert_eq!(resumed["replay_bytes"], 4);
    assert_eq!(resumed["lost"], false);
}

#[test]
fn phone_owns_size_until_desktop_reclaims() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "stty -echo; echo ready; read -r line");
    let desktop = client.attach(&id);
    let _ready = client.output(desktop, b"ready");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);

    let phone = channel_id(&client.call(
        "attach",
        json!({"id": id, "cols": 40, "rows": 20, "role": "phone"}),
    ));
    let event = client.event(events);
    assert_eq!(event["type"], "size");
    assert_eq!(event["size"]["mode"], "phone_driving");
    assert_eq!(
        (event["cols"].clone(), event["rows"].clone()),
        (json!(40), json!(20))
    );

    // The desktop's resize is remembered while the phone drives.
    client.send(desktop, Kind::Resize, resize(100, 30));
    let term = &client.call("ls", json!({}))["terms"][0];
    assert_eq!(
        (term["cols"].clone(), term["size"]["mode"].clone()),
        (json!(40), json!("phone_driving"))
    );

    let _reclaimed = client.call("term.size.reclaim", json!({"id": id}));
    let event = client.event(events);
    assert_eq!(event["size"]["mode"], "desktop");
    assert_eq!(event["cols"], 100);
    // A late phone resize after the reclaim is ignored.
    client.send(phone, Kind::Resize, resize(30, 10));
    let term = &client.call("ls", json!({}))["terms"][0];
    assert_eq!(
        (term["cols"].clone(), term["rows"].clone()),
        (json!(100), json!(30))
    );
}

#[test]
fn phone_leaving_keeps_size_until_restore_all() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "stty -echo; echo ready; read -r line");
    let _set = client.call(
        "term.size.set_policy",
        json!({"id": id, "policy": {"restore_after_minutes": null}}),
    );
    let phone = channel_id(&client.call(
        "attach",
        json!({"id": id, "cols": 40, "rows": 20, "role": "phone"}),
    ));
    let _ready = client.output(phone, b"ready");
    client.send(phone, Kind::Close, Vec::new());
    let mut size = json!(null);
    for _ in 0..200 {
        size = client.call("ls", json!({}))["terms"][0]["size"].clone();
        if size["mode"] == "phone_sized" {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert_eq!(size, json!({"mode": "phone_sized"}));

    let restored = client.call("term.size.restore_all", json!({}));
    assert_eq!(restored, json!({"ids": [id]}));
    let term = &client.call("ls", json!({}))["terms"][0];
    assert_eq!(term["size"], json!({"mode": "desktop"}));
    assert_eq!(
        (term["cols"].clone(), term["rows"].clone()),
        (json!(80), json!(24))
    );
}

#[test]
fn size_policy_round_trips_and_rejects_invalid_values() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    assert_eq!(
        client.call("term.size.policy", json!({})),
        json!({"default": {"restore_after_minutes": 5}, "effective": {"restore_after_minutes": 5}})
    );
    let _set = client.call(
        "term.size.set_policy",
        json!({"policy": {"restore_after_minutes": 30}}),
    );
    let policy = client.call("term.size.policy", json!({"id": id}));
    assert_eq!(policy["effective"], json!({"restore_after_minutes": 30}));
    for params in [
        json!({"policy": null}),
        json!({"policy": {"restore_after_minutes": 0}}),
        json!({"id": id, "policy": {"restore_after_minutes": 1441}}),
    ] {
        let error = client.request("term.size.set_policy", params).unwrap_err();
        assert_eq!(error.code, -32602);
    }
}
