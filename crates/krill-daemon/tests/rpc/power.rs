use super::{Daemon, channel_id, json};

#[test]
fn agent_mode_follows_working_reports_and_mode_survives_restart() {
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

    let id = daemon.run(&mut client, "read -r line");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let _status = client.call("status.report", json!({"id": id, "body": "state=working"}));
    assert_eq!(client.event(events)["type"], "status");
    assert_eq!(
        client.event(events),
        json!({"type": "power", "mode": "agent", "active": true})
    );
    assert_eq!(client.call("power.status", json!({}))["working"], 1);

    let off = client.call("power.set_mode", json!({"mode": "off"}));
    assert_eq!(
        (off["mode"].clone(), off["active"].clone()),
        (json!("off"), json!(false))
    );
    assert_eq!(
        client.event(events),
        json!({"type": "power", "mode": "off", "active": false})
    );

    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
    daemon.start("rpc-test");
    let mut client = daemon.client();
    assert_eq!(client.call("power.status", json!({}))["mode"], "off");

    let on = client.call("power.set_mode", json!({"mode": "on"}));
    assert_eq!(on["active"], true);
    let invalid = client
        .request("power.set_mode", json!({"mode": "sometimes"}))
        .unwrap_err();
    assert_eq!(invalid.code, -32602);
}
