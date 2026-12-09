use std::time::{Duration, SystemTime, UNIX_EPOCH};

use krill_client::Client;
use krill_protocol::api::{RemoteDevicesResult, RemotePairOfferResult, RemoteStatusResult};
use krill_protocol::remote::{KeyPair, OFFER_TTL_SECS, PairOffer};

use super::fixture::{Fixture, json_result};

#[test]
fn remote_pair_requires_enable() {
    let fixture = Fixture::new();
    let result = fixture.cli().args(["remote", "pair"]).output().unwrap();
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("remote_disabled"));
}

#[test]
fn remote_enable_pair_json() {
    let fixture = Fixture::new();
    enable(&fixture);
    let before = unix_seconds();
    let result = issue_offer(&fixture);
    assert!(result.uri.starts_with("krill://pair?v=1&"));
    let after = unix_seconds();
    assert!((before + OFFER_TTL_SECS..=after + OFFER_TTL_SECS).contains(&result.expires_at));
    let qr = fixture.ok(&["remote", "pair"]);
    assert!(qr.contains('█'));
    assert!(qr.lines().any(|line| line.starts_with("krill://pair?v=1&")));
    let _disabled = fixture.ok(&["remote", "disable"]);
    let status: RemoteStatusResult = json_result(&fixture.ok(&["remote", "status", "--json"]));
    assert!(!status.enabled);
}

#[test]
fn remote_devices_and_revoke() {
    let fixture = Fixture::new();
    enable(&fixture);
    let offer = PairOffer::parse(&issue_offer(&fixture).uri).unwrap();
    let paired = Client::pair(
        &offer,
        "phone",
        KeyPair::generate().unwrap(),
        Duration::from_secs(5),
    )
    .unwrap();
    let listed = devices(&fixture);
    assert_eq!(listed.devices.len(), 1);
    let device = listed.devices.first().unwrap();
    assert_eq!(device.id, paired.device_id);
    assert_eq!(device.name, "phone");
    let _revoked = fixture.ok(&["remote", "revoke", &paired.device_id]);
    assert!(devices(&fixture).devices.is_empty());
}

fn enable(fixture: &Fixture) {
    let status: RemoteStatusResult =
        json_result(&fixture.ok(&["remote", "enable", "--listen", "127.0.0.1:0", "--json"]));
    assert!(status.enabled);
    assert_ne!(status.listen.as_deref(), Some("127.0.0.1:0"));
}

fn issue_offer(fixture: &Fixture) -> RemotePairOfferResult {
    json_result(&fixture.ok(&["remote", "pair", "--json"]))
}

fn devices(fixture: &Fixture) -> RemoteDevicesResult {
    json_result(&fixture.ok(&["remote", "devices", "--json"]))
}

fn unix_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_secs()
}
