use std::time::{Duration, SystemTime, UNIX_EPOCH};

use krill_client::Client;
use krill_protocol::api::{Empty, RemoteDevicesResult, RemotePairOfferResult, RemoteStatusResult};
use krill_protocol::push::{PUSH_REGISTER, PushRegisterParams};
use krill_protocol::remote::{KeyPair, OFFER_TTL_SECS, PairOffer};
use serde_json::{Value, json};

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
    assert!(!device.push);
    let phone = Client::connect_remote(&paired.target).unwrap();
    let _: Empty = phone
        .call(
            PUSH_REGISTER,
            &PushRegisterParams {
                handle: "AAAAAAAAAAAAAAAAAAAAAA".into(),
            },
        )
        .unwrap();
    assert!(devices(&fixture).devices.first().unwrap().push);
    assert!(fixture.ok(&["remote", "devices"]).contains("\t푸시\n"));
    assert!(
        fixture
            .ok(&["remote", "devices"])
            .lines()
            .any(|line| line.ends_with("\t등록됨"))
    );
    drop(phone);
    let _revoked = fixture.ok(&["remote", "revoke", &paired.device_id]);
    assert!(devices(&fixture).devices.is_empty());
}

#[test]
fn push_gateway_set_and_clear() {
    let fixture = Fixture::new();
    let url = "https://push.example.invalid";
    let _configured = fixture.ok(&["remote", "push-gateway", url]);
    let status = || json_result::<Value>(&fixture.ok(&["remote", "status", "--json"]));
    assert_eq!(status().get("push_gateway"), Some(&json!(url)));
    assert!(fixture.ok(&["remote", "status"]).contains(url));

    enable(&fixture);
    let _restarted = fixture.ok(&["daemon", "restart"]);
    assert_eq!(status().get("push_gateway"), Some(&json!(url)));
    assert_eq!(status().get("enabled"), Some(&json!(true)));
    let _disabled = fixture.ok(&["remote", "disable"]);
    assert_eq!(status().get("push_gateway"), Some(&json!(url)));

    let _cleared = fixture.ok(&["remote", "push-gateway", "--clear"]);
    let _restarted = fixture.ok(&["daemon", "restart"]);
    assert_eq!(status().get("push_gateway"), Some(&Value::Null));
}

#[test]
fn push_gateway_rejects_http() {
    let fixture = Fixture::new();
    let result = fixture
        .cli()
        .args(["remote", "push-gateway", "http://127.0.0.1:54321"])
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("HTTPS"));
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
