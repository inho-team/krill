//! Push RPCs and delivery against a local HTTP gateway.
#![cfg(all(unix, debug_assertions))]
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::collections::BTreeMap;
use std::fmt::Write as _;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{self, Child, Command};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signature, VerifyingKey};
use krill_client::attach::Stream;
use krill_client::{Client, ClientError, ConnectOptions, Paired, RemoteTarget};
use krill_protocol::api::{
    self, Empty, RemoteDevicesResult, RemotePairOfferResult, RemoteStatusResult, RunResult,
};
use krill_protocol::paths::SessionPaths;
use krill_protocol::push::{
    PUSH_SETTINGS, PUSH_SETTINGS_SET, PUSH_VIEW, PushInfoResult, PushKind, PushScreen,
    PushSettings, PushSettingsSetParams, PushViewParams, QuietSpan,
};
use krill_protocol::remote::{KeyPair, PairOffer};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tungstenite::Message;

#[path = "support/remote_socket.rs"]
mod remote_socket;

const TIMEOUT: Duration = Duration::from_secs(5);
const RECEIVE: Duration = Duration::from_secs(2);
const QUIET: Duration = Duration::from_millis(400);
const RETRY_WAIT: Duration = Duration::from_secs(4);
const HANDLE: &str = "AAAAAAAAAAAAAAAAAAAAAA";
static NEXT: AtomicUsize = AtomicUsize::new(0);

#[test]
fn register_requires_remote_connection() {
    let fixture = Fixture::new();
    let result = fixture
        .local
        .call::<_, Empty>("push.register", &json!({"handle": HANDLE}));
    assert!(matches!(result, Err(ClientError::Rpc(error))
        if error.code == -32000 && error.message == "remote_only"));
}

#[test]
fn blocked_sends_signed_request_when_device_offline() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked:title=cHJpdmF0ZSB0aXRsZQ");
    let request = gateway.receive(RECEIVE).unwrap();
    assert_eq!(
        request.body(),
        json!({"handle": HANDLE, "kind": "blocked", "term": term.to_string()})
    );
    request.verify(&fixture.signing_key());
    request.respond(202);
    assert!(gateway.receive(QUIET).is_none());
}

#[test]
fn connected_device_without_a_matching_view_receives_push() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    let phone = fixture.phone();
    let viewed_term = fixture.run("read answer");
    let _view = Stream::open(&phone, viewed_term, 80, 24).unwrap();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(202);
}

#[test]
fn only_the_reported_foreground_terminal_suppresses_push() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    let phone = fixture.phone();
    let viewed = fixture.run("read answer");
    let other = fixture.run("read answer");
    report_view(&phone, Some(PushScreen::Terminal(viewed)));

    fixture.report(viewed, "state=blocked");
    assert!(gateway.receive(QUIET).is_none());
    fixture.report(other, "state=blocked");
    let request = gateway.receive(RECEIVE).unwrap();
    assert_eq!(request.body()["term"], other.to_string());
    request.respond(202);

    report_view(&phone, None);
    fixture.report(viewed, "state=done");
    gateway.receive(RECEIVE).unwrap().respond(202);
}

#[test]
fn reconnect_drops_the_previous_connections_view() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    let device = fixture.pair_phone();
    let phone = Fixture::register_phone(&device.target);
    let term = fixture.run("read answer");
    report_view(&phone, Some(PushScreen::Terminal(term)));
    drop(phone);
    assert!(eventually(RECEIVE, || fixture.connections() == 0));
    let _reconnected = Client::connect_remote(&device.target).unwrap();
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(202);
}

#[test]
fn unresponsive_remote_connection_expires_and_receives_push() {
    let mut fixture = Fixture::with_heartbeat(Some("300"));
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    let phone = fixture.pair_phone();
    drop(Fixture::register_phone(&phone.target));
    assert!(eventually(RECEIVE, || fixture.connections() == 0));
    let mut silent =
        remote_socket::raw_remote(phone.target.addresses.first().unwrap(), &phone.target);
    assert_eq!(fixture.connections(), 1);
    silent.get_ref().set_read_timeout(Some(RECEIVE)).unwrap();
    assert!(matches!(silent.read().unwrap(), Message::Ping(_)));
    // Tungstenite queues a Pong here. Leave it unwritten to simulate a dead peer.
    assert!(eventually(RECEIVE, || fixture.connections() == 0));

    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(202);
    drop(silent);
}

#[test]
fn idle_remote_client_stays_connected_by_answering_ping() {
    let fixture = Fixture::with_heartbeat(Some("300"));
    let remote = fixture.phone();
    thread::sleep(Duration::from_millis(1400));
    assert_eq!(fixture.connections(), 1);
    let status: RemoteStatusResult = remote.call(api::REMOTE_STATUS, &Empty {}).unwrap();
    assert_eq!(status.connections, 1);
}

#[test]
fn repeated_blocked_is_debounced() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(202);
    fixture.report(term, "state=working");
    fixture.report(term, "state=blocked");
    assert!(gateway.receive(QUIET).is_none());
}

#[test]
fn transient_gateway_failure_retries_once() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    let first = gateway.receive(RECEIVE).unwrap();
    let payload = first.body();
    let nonce = first.headers.get("x-krill-nonce").cloned();
    first.respond(503);
    let retry = gateway.receive(RETRY_WAIT).unwrap();
    assert_eq!(retry.body(), payload);
    assert_ne!(retry.headers.get("x-krill-nonce"), nonce.as_ref());
    retry.verify(&fixture.signing_key());
    retry.respond(503);
    assert!(gateway.receive(RETRY_WAIT).is_none());
}

#[test]
fn disconnected_gateway_retries_and_acceptance_starts_debounce() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    drop(gateway.receive(RECEIVE).unwrap());
    gateway.receive(RETRY_WAIT).unwrap().respond(202);
    fixture.report(term, "state=working");
    fixture.report(term, "state=blocked");
    assert!(gateway.receive(QUIET).is_none());
}

#[test]
fn failed_delivery_does_not_debounce_later_notice() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(400);
    assert!(gateway.receive(RETRY_WAIT).is_none());
    fixture.report(term, "state=working");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(202);
}

#[test]
fn gone_handle_is_cleared() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    assert!(fixture.has_handle());
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(410);
    assert!(eventually(RECEIVE, || !fixture.has_handle()));
}

#[test]
fn invalid_response_preserves_a_replaced_handle() {
    let fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    let device = fixture.pair_phone();
    let phone = Fixture::register_phone(&device.target);
    let another_connection = Client::connect_remote(&device.target).unwrap();
    thread::scope(|scope| {
        let call = scope.spawn(|| phone.call::<_, Value>("push.test", &Empty {}).unwrap());
        let obsolete = gateway.receive(RECEIVE).unwrap();
        let _: Empty = another_connection
            .call(
                "push.register",
                &json!({"handle": "BBBBBBBBBBBBBBBBBBBBBA"}),
            )
            .unwrap();
        obsolete.respond(410);
        assert_eq!(call.join().unwrap(), json!({"status": 410}));
    });
    assert!(fixture.has_handle());
}

#[test]
fn missing_gateway_handle_is_cleared() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    fixture.report(term, "state=blocked");
    gateway.receive(RECEIVE).unwrap().respond(404);
    assert!(eventually(RECEIVE, || !fixture.has_handle()));
}

#[test]
fn mismatched_gateway_key_clears_handle_and_reports_reregistration() {
    let fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    let phone = fixture.phone();
    thread::scope(|scope| {
        let call = scope.spawn(|| phone.call::<_, Value>("push.test", &Empty {}).unwrap());
        gateway.receive(RECEIVE).unwrap().respond(403);
        assert_eq!(call.join().unwrap(), json!({"status": 403}));
    });
    assert!(!fixture.has_handle());
    let diagnostic = fs::read_to_string(fixture.home.join("daemon.stderr")).unwrap();
    assert!(diagnostic.contains("signing key changed"));
    assert!(diagnostic.contains("Register push again"));
}

#[test]
fn gateway_down_does_not_block_status() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("read answer");
    let begin = Instant::now();
    fixture.report(term, "state=blocked");
    assert!(begin.elapsed() < Duration::from_millis(200));
    let stalled = gateway.receive(RECEIVE).unwrap();
    let begin = Instant::now();
    fixture.report(term, "state=done");
    assert!(begin.elapsed() < Duration::from_millis(200));
    stalled.respond(503);
    let failed = gateway.receive(RECEIVE).unwrap();
    assert_eq!(failed.body().get("kind"), Some(&json!("done")));
    failed.respond(503);
}

#[test]
fn holder_done_sends_push() {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let term = fixture.run("printf '\\033]7501;state=done\\007'; read answer");
    let request = gateway.receive(RECEIVE).unwrap();
    assert_eq!(
        request.body(),
        json!({"handle": HANDLE, "kind": "done", "term": term.to_string()})
    );
    request.respond(202);
}

#[test]
fn push_test_targets_the_calling_device_and_returns_status() {
    let fixture = Fixture::new();
    let gateway = Gateway::new();
    let phone = fixture.phone();
    let disabled = phone.call::<_, Value>("push.test", &Empty {});
    assert!(matches!(disabled, Err(ClientError::Rpc(error))
        if error.code == -32000 && error.message == "push_disabled"));
    fixture.configure(&gateway);
    assert!(matches!(
        phone.call::<_, Empty>("push.gateway.set", &json!({"url": null})),
        Err(ClientError::Rpc(error)) if error.code == -32000 && error.message == "local_only"
    ));
    thread::scope(|scope| {
        let test = scope.spawn(|| phone.call::<_, Value>("push.test", &Empty {}).unwrap());
        let request = gateway.receive(RECEIVE).unwrap();
        let body = request.body();
        assert_eq!(body.get("kind"), Some(&json!("test")));
        assert_eq!(body.get("handle"), Some(&json!(HANDLE)));
        request.respond(202);
        assert_eq!(test.join().unwrap(), json!({"status": 202}));
    });
    let _: Empty = phone.call("push.unregister", &Empty {}).unwrap();
    assert!(!fixture.has_handle());
}

#[test]
fn new_inbox_item_sends_inbox_push() {
    let (fixture, gateway, terminal) = inbox_fixture();
    let result = fixture.notify(terminal, "notify");
    expect_inbox_push(&gateway, result["item"]["id"].as_i64().unwrap());
    assert!(gateway.receive(QUIET).is_none());
}

fn report_view(phone: &Client, screen: Option<PushScreen>) {
    let _: Empty = phone.call(PUSH_VIEW, &PushViewParams { screen }).unwrap();
}

#[test]
fn inbox_update_and_done_send_no_push() {
    let (mut fixture, gateway, terminal) = inbox_fixture();
    fixture.propose(terminal, "first", "First rule");
    let items = fixture.inbox_items();
    assert_eq!(items.len(), 1);
    let id = items[0]["id"].as_i64().unwrap();
    expect_inbox_push(&gateway, id);

    // Restart so the first delivery cannot debounce an erroneous second delivery.
    fixture.restart();
    fixture.propose(terminal, "second", "Second rule");
    let updated = fixture.inbox_items();
    assert_eq!(updated.len(), 1);
    assert_eq!(updated[0]["id"], id);
    assert_ne!(updated[0]["body"], items[0]["body"]);
    let result: Value = fixture
        .local
        .call(
            "bots.inbox_done",
            &json!({
                "key": bot_key(0, "done"), "id": id
            }),
        )
        .unwrap();
    assert!(result["item"]["done_at"].is_number());
    assert!(gateway.receive(QUIET).is_none());
}

#[test]
fn replayed_request_sends_no_second_push() {
    let (mut fixture, gateway, terminal) = inbox_fixture();
    let first = fixture.notify(terminal, "notify");
    expect_inbox_push(&gateway, first["item"]["id"].as_i64().unwrap());
    fixture.restart();
    assert_eq!(fixture.notify(terminal, "notify"), first);
    assert!(gateway.receive(QUIET).is_none());
}

#[test]
fn restart_does_not_repush_existing_items() {
    let (mut fixture, gateway, terminal) = inbox_fixture();
    let first = fixture.notify(terminal, "notify");
    expect_inbox_push(&gateway, first["item"]["id"].as_i64().unwrap());
    fixture.restart();
    assert!(fixture.has_handle());
    let info: PushInfoResult = fixture.local.call("push.info", &Empty {}).unwrap();
    assert_eq!(
        info.gateway,
        Some(format!("http://{}", gateway.0.local_addr().unwrap()))
    );
    assert_eq!(fixture.inbox_items(), vec![first["item"].clone()]);
    assert!(gateway.receive(QUIET).is_none());
}

#[test]
fn muted_kind_and_master_switch_hold_pushes_and_survive_restart() {
    let (mut fixture, gateway, terminal) = inbox_fixture();
    let defaults: PushSettings = fixture.local.call(PUSH_SETTINGS, &Empty {}).unwrap();
    assert_eq!(defaults, PushSettings::default());
    let muted = PushSettings {
        muted: vec![PushKind::Inbox],
        ..PushSettings::default()
    };
    let saved: PushSettings = fixture
        .local
        .call(
            PUSH_SETTINGS_SET,
            &PushSettingsSetParams {
                settings: muted.clone(),
            },
        )
        .unwrap();
    assert_eq!(saved, muted);
    let _first = fixture.notify(terminal, "muted");
    assert!(gateway.receive(QUIET).is_none());

    fixture.restart();
    let read: PushSettings = fixture.local.call(PUSH_SETTINGS, &Empty {}).unwrap();
    assert_eq!(read, muted);
    let off = PushSettings {
        enabled: false,
        ..PushSettings::default()
    };
    let _applied: PushSettings = fixture
        .local
        .call(PUSH_SETTINGS_SET, &PushSettingsSetParams { settings: off })
        .unwrap();
    let _second = fixture.notify(terminal, "switched off");
    assert!(gateway.receive(QUIET).is_none());

    let _applied: PushSettings = fixture
        .local
        .call(
            PUSH_SETTINGS_SET,
            &PushSettingsSetParams {
                settings: PushSettings::default(),
            },
        )
        .unwrap();
    let third = fixture.notify(terminal, "on again");
    expect_inbox_push(&gateway, third["item"]["id"].as_i64().unwrap());
}

#[test]
fn invalid_push_settings_are_rejected() {
    let fixture = Fixture::new();
    let empty_span = PushSettingsSetParams {
        settings: PushSettings {
            quiet: Some(QuietSpan { start: 60, end: 60 }),
            ..PushSettings::default()
        },
    };
    let result = fixture
        .local
        .call::<_, PushSettings>(PUSH_SETTINGS_SET, &empty_span);
    assert!(matches!(result, Err(ClientError::Rpc(error))
        if error.code == -32602 && error.message == "invalid_push_settings"));
    let read: PushSettings = fixture.local.call(PUSH_SETTINGS, &Empty {}).unwrap();
    assert_eq!(read, PushSettings::default());
}

fn inbox_fixture() -> (Fixture, Gateway, u32) {
    let mut fixture = Fixture::new();
    let gateway = Gateway::new();
    fixture.configure(&gateway);
    fixture.offline_phone();
    let terminal = fixture.open_secretary();
    (fixture, gateway, terminal)
}

fn expect_inbox_push(gateway: &Gateway, id: i64) {
    let request = gateway.receive(RECEIVE).unwrap();
    assert_eq!(
        request.body(),
        json!({"handle": HANDLE, "kind": "inbox", "term": format!("i{id}")})
    );
    request.respond(202);
}

fn bot_key(terminal: u32, request_id: &str) -> Value {
    json!({"caller": {"terminal": terminal}, "request_id": request_id})
}

struct Fixture {
    home: PathBuf,
    child: Child,
    local: Client,
    terms: Vec<u32>,
}

impl Fixture {
    fn new() -> Self {
        Self::with_heartbeat(None)
    }

    fn with_heartbeat(ping_ms: Option<&str>) -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kpush-{}-{n}", process::id()));
        fs::create_dir(&home).unwrap();

        let script = home.join("fake-krill");
        fs::write(&script, format!(
            "#!/bin/sh\nprintf '{{\"ok\":true,\"result\":{{\"id\":%s}}}}\\n' \"$(/bin/cat '{}')\"\n",
            home.join("next-id").display()
        )).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
        let (child, local) = Self::serve(&home, ping_ms);
        Self {
            home,
            child,
            local,
            terms: Vec::new(),
        }
    }

    fn serve(home: &Path, ping_ms: Option<&str>) -> (Child, Client) {
        let exe = PathBuf::from(env!("CARGO_BIN_EXE_krill-daemon"));
        let mut command = Command::new(&exe);
        let _command = command
            .arg("serve")
            .env("KRILL_HOME", home)
            .env("KRILL_BOTS_DIR", home.join("bots"))
            .env("KRILL_TEST_LAUNCHER", home.join("fake-krill"))
            .env("KRILL_SESSION", "fixture")
            .env("KRILL_PUSH_ALLOW_HTTP", "1")
            .stderr(fs::File::create(home.join("daemon.stderr")).unwrap());
        if let Some(ms) = ping_ms {
            let _command = command.env("KRILL_REMOTE_PING_MS", ms);
        }
        let mut child = command.spawn().unwrap();
        let mut options = ConnectOptions::new(SessionPaths::at(home.to_path_buf(), "fixture"), exe);
        options.autostart = false;
        let mut local = None;
        if !eventually(TIMEOUT, || {
            local = Client::connect(&options).ok();
            local.is_some()
        }) {
            terminate(&mut child);
        }
        (child, local.unwrap())
    }

    fn restart(&mut self) {
        self.local.daemon_stop_unversioned(TIMEOUT).unwrap();
        assert!(eventually(TIMEOUT, || self
            .child
            .try_wait()
            .unwrap()
            .is_some()));
        (self.child, self.local) = Self::serve(&self.home, None);
    }

    fn open_secretary(&mut self) -> u32 {
        let _created: Value = self
            .local
            .call(
                "bots.bot_create",
                &json!({
                    "key": bot_key(0, "create"), "name": "sec", "role": "secretary",
                    "agent": "claude", "env": [["PATH", "/usr/bin:/bin"]]
                }),
            )
            .unwrap();
        let term = self.run("read answer");
        fs::write(self.home.join("next-id"), term.to_string()).unwrap();
        let opened: Value = self
            .local
            .call(
                "bots.bot_open",
                &json!({
                    "key": bot_key(0, "open"), "name": "sec"
                }),
            )
            .unwrap();
        assert_eq!(opened.pointer("/bot/home_terminal"), Some(&json!(term)));
        term
    }

    fn notify(&self, terminal: u32, request_id: &str) -> Value {
        self.local
            .call(
                "bots.notify",
                &json!({
                    "key": bot_key(terminal, request_id), "title": "Heads up", "body": "details"
                }),
            )
            .unwrap()
    }

    fn propose(&self, terminal: u32, request_id: &str, text: &str) {
        let proposal: Value = self.local.call("bots.memory_propose", &json!({
            "key": bot_key(terminal, request_id), "section": "pref", "op": "add", "text": text
        })).unwrap();
        assert_eq!(proposal.get("applied"), Some(&json!(false)));
    }

    fn inbox_items(&self) -> Vec<Value> {
        let result: Value = self
            .local
            .call("bots.inbox_list", &json!({"include_done": false}))
            .unwrap();
        result.get("items").unwrap().as_array().unwrap().clone()
    }

    fn configure(&self, gateway: &Gateway) {
        let url = format!("http://{}", gateway.0.local_addr().unwrap());
        let _: Empty = self
            .local
            .call("push.gateway.set", &json!({"url": url}))
            .unwrap();
        let info: PushInfoResult = self.local.call("push.info", &Empty {}).unwrap();
        assert_eq!(info.gateway.as_deref(), Some(url.as_str()));
    }

    fn signing_key(&self) -> String {
        self.local
            .call::<_, PushInfoResult>("push.info", &Empty {})
            .unwrap()
            .signing_key
    }

    fn phone(&self) -> Client {
        Self::register_phone(&self.pair_phone().target)
    }

    fn pair_phone(&self) -> Paired {
        let _status: RemoteStatusResult = self
            .local
            .call(
                api::REMOTE_ENABLE,
                &api::RemoteEnableParams {
                    listen: Some("127.0.0.1:0".into()),
                },
            )
            .unwrap();
        let offer: RemotePairOfferResult =
            self.local.call(api::REMOTE_PAIR_OFFER, &Empty {}).unwrap();
        Client::pair(
            &PairOffer::parse(&offer.uri).unwrap(),
            "phone",
            KeyPair::generate().unwrap(),
            TIMEOUT,
        )
        .unwrap()
    }

    fn register_phone(target: &RemoteTarget) -> Client {
        let remote = Client::connect_remote(target).unwrap();
        let _: Empty = remote
            .call("push.register", &json!({"handle": HANDLE}))
            .unwrap();
        remote
    }

    fn offline_phone(&self) {
        drop(self.phone());
        assert!(eventually(RECEIVE, || self.connections() == 0));
    }

    fn connections(&self) -> u32 {
        let status: RemoteStatusResult = self.local.call(api::REMOTE_STATUS, &Empty {}).unwrap();
        status.connections
    }

    fn has_handle(&self) -> bool {
        let result: RemoteDevicesResult = self.local.call(api::REMOTE_DEVICES, &Empty {}).unwrap();
        result.devices.first().unwrap().push
    }

    fn run(&mut self, script: &str) -> u32 {
        let params = json!({"argv": ["/bin/sh", "-c", script], "cwd": self.home, "env": [], "cols": 80, "rows": 24, "label": "private title"});
        let term = self
            .local
            .call::<_, RunResult>(api::RUN, &params)
            .unwrap()
            .id;
        self.terms.push(term);
        term
    }

    fn report(&self, id: u32, body: &str) {
        let _: Empty = self
            .local
            .call(
                api::STATUS_REPORT,
                &api::StatusReportParams {
                    id,
                    body: body.into(),
                },
            )
            .unwrap();
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        for &id in &self.terms {
            drop(self.local.call::<_, Empty>(
                api::SEND,
                &api::SendParams {
                    id,
                    bytes_b64: "Cg==".into(),
                },
            ));
            drop(self.local.call::<_, api::TermWaitResult>(
                api::TERM_WAIT,
                &json!({"id": id, "timeout_ms": 1000, "for": "exit"}),
            ));
        }
        drop(self.local.daemon_stop_unversioned(TIMEOUT));
        if !eventually(TIMEOUT, || self.child.try_wait().unwrap().is_some()) {
            terminate(&mut self.child);
        }
        drop(self.child.wait());
        drop(fs::remove_dir_all(&self.home));
    }
}

fn terminate(child: &mut Child) {
    if matches!(child.try_wait(), Ok(None)) {
        drop(
            Command::new("/bin/kill")
                .args(["-TERM", &child.id().to_string()])
                .status(),
        );
    }
}

fn eventually(timeout: Duration, mut f: impl FnMut() -> bool) -> bool {
    let start = Instant::now();
    while !f() {
        if start.elapsed() >= timeout {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
    true
}

struct Gateway(TcpListener);

impl Gateway {
    fn new() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        Self(listener)
    }

    fn receive(&self, timeout: Duration) -> Option<Delivery> {
        let mut accepted = None;
        eventually(timeout, || match self.0.accept() {
            Ok((stream, _)) => {
                accepted = Some(stream);
                true
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => false,
            Err(error) => unreachable!("accept failed: {error}"),
        })
        .then(|| Delivery::read(accepted.unwrap()))
    }
}

struct Delivery {
    stream: TcpStream,
    headers: BTreeMap<String, String>,
    body: Vec<u8>,
}

impl Delivery {
    fn read(stream: TcpStream) -> Self {
        stream.set_nonblocking(false).unwrap();
        stream.set_read_timeout(Some(RECEIVE)).unwrap();
        let mut reader = BufReader::new(stream);
        let mut line = String::new();
        assert_ne!(reader.read_line(&mut line).unwrap(), 0);
        assert_eq!(line.trim_end(), "POST /v1/send HTTP/1.1");
        let mut headers = BTreeMap::new();
        loop {
            line.clear();
            assert_ne!(reader.read_line(&mut line).unwrap(), 0);
            if line == "\r\n" {
                break;
            }
            let (name, value) = line.split_once(':').unwrap();
            let _previous = headers.insert(name.to_ascii_lowercase(), value.trim().to_owned());
        }
        let length = headers
            .get("content-length")
            .and_then(|value| value.parse().ok())
            .unwrap();
        let mut body = vec![0; length];
        reader.read_exact(&mut body).unwrap();
        Self {
            stream: reader.into_inner(),
            headers,
            body,
        }
    }

    fn body(&self) -> Value {
        serde_json::from_slice(&self.body).unwrap()
    }

    fn verify(&self, key: &str) {
        assert_eq!(
            self.headers.get("x-krill-key").map(String::as_str),
            Some(key)
        );
        let time = self.header("x-krill-time").parse::<u64>().unwrap();
        let nonce = self.header("x-krill-nonce");
        assert_eq!(URL_SAFE_NO_PAD.decode(nonce).unwrap().len(), 16);
        let mut message = format!("krill-push-v1\n{time}\n{nonce}\n");
        for byte in Sha256::digest(&self.body) {
            write!(message, "{byte:02x}").unwrap();
        }
        let key =
            VerifyingKey::from_bytes(&URL_SAFE_NO_PAD.decode(key).unwrap().try_into().unwrap())
                .unwrap();
        let signature = Signature::from_slice(
            &URL_SAFE_NO_PAD
                .decode(self.header("x-krill-signature"))
                .unwrap(),
        )
        .unwrap();
        key.verify_strict(message.as_bytes(), &signature).unwrap();
    }

    fn header(&self, name: &str) -> &str {
        let Some(value) = self.headers.get(name) else {
            unreachable!("missing {name} header");
        };
        value
    }

    fn respond(mut self, code: u16) {
        write!(
            self.stream,
            "HTTP/1.1 {code} Test\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        )
        .unwrap();
    }
}
