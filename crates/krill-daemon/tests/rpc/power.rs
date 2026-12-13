use super::{Daemon, channel_id, json};

#[test]
fn power_rpc_counts_live_reports_and_persists_the_mode() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let status = client.call("power.status", json!({}));
    assert_eq!(
        (
            status["mode"].clone(),
            status["active"].clone(),
            status["working"].clone()
        ),
        (json!("agent"), json!(false), json!(0))
    );

    let off = client.call("power.set_mode", json!({"mode": "off"}));
    assert_eq!(
        (off["mode"].clone(), off["active"].clone()),
        (json!("off"), json!(false))
    );
    let id = daemon.run(&mut client, "read -r line");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let _status = client.call("status.report", json!({"id": id, "body": "state=working"}));
    assert_eq!(client.event(events)["type"], "status");
    assert_eq!(client.call("power.status", json!({}))["working"], 1);

    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    daemon.start("rpc-test");
    let mut client = daemon.client();
    let resumed = client.call("power.status", json!({}));
    assert_eq!(resumed["mode"], "off");
    assert_eq!(resumed["working"], 0);

    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let agent = client.call("power.set_mode", json!({"mode": "agent"}));
    assert_eq!(agent["active"], false);
    assert_eq!(
        client.event(events),
        json!({"type": "power", "mode": "agent", "active": false})
    );
    let invalid = client
        .request("power.set_mode", json!({"mode": "sometimes"}))
        .unwrap_err();
    assert_eq!(invalid.code, -32602);

    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
}
