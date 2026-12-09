use serde_json::json;

use super::{Daemon, channel_id};

#[test]
fn events_subscribe_still_starts_with_snapshot() {
    let mut daemon = Daemon::new();
    for mut client in [daemon.client(), daemon.client()] {
        let events = channel_id(&client.call("events.subscribe", json!({})));
        assert_eq!(client.event(events), json!({"type":"snapshot","terms":[]}));
    }
}
