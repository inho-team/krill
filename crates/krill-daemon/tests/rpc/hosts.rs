use std::io::ErrorKind;
use std::net::TcpStream;
use std::time::Duration;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_ai::bots::Party;
use krill_ai::wiki::{ledger, model::ChangeOp};
use krill_client::{Client as RemoteClient, ClientError};
use krill_core::store::Store;
use krill_protocol::api::{self, Empty, Event};
use krill_protocol::hosts::{
    self, HostSummary, HostsJoinResult, HostsListResult, ListenerState, MAX_HOSTS,
};
use krill_protocol::remote::{Intro, IntroReply, KeyPair, PairOffer, SecureChannel, initiate};
use krill_protocol::rpc::Request;
use krill_protocol::wire::{Frame, Kind, encode};
use serde_json::{Value, json};
use tungstenite::{Error, Message, WebSocket};

use super::{Client, Daemon, channel_id};

const TIMEOUT: Duration = Duration::from_secs(5);

#[test]
fn device_offer_cannot_register_host() {
    let (_daemon, mut local) = start();
    let offer = offer(&mut local, api::REMOTE_PAIR_OFFER);
    let (_, _, reply) = handshake(&offer, &key(), &pair_intro(&offer, "host"));
    assert_rejected(&reply, "host_offer_role");
    assert_eq!(roster(&mut local).hosts.len(), 1);
}

#[test]
fn host_offer_cannot_register_device() {
    let (_daemon, mut local) = start();
    let offer = offer(&mut local, hosts::HOSTS_OFFER);
    let intro = Intro::Pair {
        secret: URL_SAFE_NO_PAD.encode(offer.secret),
        device_name: "phone".into(),
    };
    let (_, _, reply) = handshake(&offer, &key(), &intro);
    assert_rejected(&reply, "host_offer_role");
    assert_eq!(
        local.call(api::REMOTE_DEVICES, json!({}))["devices"],
        json!([])
    );
}

#[test]
fn host_key_in_device_mode_rejected() {
    let (_daemon, mut local) = start();
    let (offer, host) = pair_host(&mut local);
    let (_, _, reply) = handshake(&offer, &host, &Intro::Resume);
    assert_rejected(&reply, "unknown_device");
    let device_offer = fresh_offer(&mut local, api::REMOTE_PAIR_OFFER);
    let intro = Intro::Pair {
        secret: URL_SAFE_NO_PAD.encode(device_offer.secret),
        device_name: "phone".into(),
    };
    let (_, _, reply) = handshake(&device_offer, &host, &intro);
    assert_rejected(&reply, "host_offer_role");
}

#[test]
fn device_key_in_host_mode_rejected() {
    let (_daemon, mut local) = start();
    let offer = offer(&mut local, api::REMOTE_PAIR_OFFER);
    let paired = RemoteClient::pair(&offer, "phone", key(), TIMEOUT).unwrap();
    let (_, _, reply) = handshake(&offer, &paired.target.device, &Intro::ResumeHost);
    assert_rejected(&reply, "host_not_found");
    let host_offer = fresh_offer(&mut local, hosts::HOSTS_OFFER);
    let (_, _, reply) = handshake(
        &host_offer,
        &paired.target.device,
        &pair_intro(&host_offer, "host"),
    );
    assert_rejected(&reply, "host_offer_role");
}

#[test]
fn host_connection_never_reaches_rpc() {
    let (daemon, mut local) = start();
    let (offer, key) = pair_host(&mut local);
    let mut store = Store::open(&daemon.paths.db()).unwrap();
    let batch = pending_batch(&mut store);
    let (mut socket, mut secure, reply) = handshake(&offer, &key, &Intro::ResumeHost);
    assert!(matches!(reply, IntroReply::HostAccepted { .. }));
    let approval = rpc_frame(
        2,
        "wiki.batch_apply",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": "host-approval"},
            "id": batch, "exclude": []
        }),
    );
    let hello = rpc_frame(
        1,
        api::HELLO,
        json!({"protocol": super::PROTOCOL,
        "build_id": "host-test", "methods": [], "client_kind": "desktop"}),
    );
    let mut frames = hello;
    frames.extend(approval);
    let packet = secure.seal(&frames).unwrap().pop().unwrap();
    // Either the write races the close or it completes without an RPC reply.
    drop(socket.send(Message::Binary(packet.into())));
    assert_closed(&mut socket);
    assert_eq!(store.tx(ledger::pending_batch).unwrap(), Some(batch));
}

#[test]
fn seventeenth_host_rejected_with_host_limit() {
    let (_daemon, mut local) = start();
    let _enabled = local.call(api::REMOTE_ENABLE, json!({"listen": "127.0.0.1:0"}));
    for n in 1..MAX_HOSTS {
        let offer = fresh_offer(&mut local, hosts::HOSTS_OFFER);
        let (_, _, reply) = handshake(&offer, &key(), &pair_intro(&offer, &format!("peer-{n}")));
        assert!(
            matches!(reply, IntroReply::HostAccepted { .. }),
            "{reply:?}"
        );
    }
    let offer = fresh_offer(&mut local, hosts::HOSTS_OFFER);
    let newcomer = key();
    let intro = pair_intro(&offer, "extra");
    let (_, _, reply) = handshake(&offer, &newcomer, &intro);
    assert_rejected(&reply, "host_limit");
    assert_eq!(roster(&mut local).hosts.len(), MAX_HOSTS);
    let _removed = local.call(hosts::HOSTS_REMOVE, json!({"name": "peer-1"}));
    let (_, _, reply) = handshake(&offer, &newcomer, &intro);
    assert!(matches!(reply, IntroReply::HostAccepted { .. }));
}

#[test]
fn hosts_join_refused_from_agent_terminal() {
    let (daemon, mut local) = start();
    let terminal = daemon.run(&mut local, "read -r line");
    let _report = local.call(
        krill_protocol::agent::AGENT_SESSION_REPORT,
        json!({"id": terminal, "session": {"agent": "claude", "session_id": "host-test"}}),
    );
    let error = local
        .request(
            hosts::HOSTS_JOIN,
            json!({"uri": "unparsed", "caller": {"terminal": terminal}}),
        )
        .unwrap_err();
    assert_eq!(error.message, "host_human_only");
}

#[test]
fn hosts_offer_local_only() {
    let (_daemon, mut local) = start();
    let offer = offer(&mut local, api::REMOTE_PAIR_OFFER);
    let device = RemoteClient::pair(&offer, "phone", key(), TIMEOUT).unwrap();
    let remote = RemoteClient::connect_remote(&device.target).unwrap();
    for (method, args) in [
        (hosts::HOSTS_OFFER, json!({})),
        (hosts::HOSTS_JOIN, json!({"uri": "unparsed"})),
    ] {
        assert!(
            matches!(remote.call::<_, Value>(method, &args), Err(ClientError::Rpc(error)) if error.message == "local_only")
        );
    }
    let _remote_roster: HostsListResult = remote.call(hosts::HOSTS_LIST, &Empty {}).unwrap();
}

#[test]
fn pairing_once_registers_both_sides() {
    let (_issuer, mut a) = start();
    let (_joiner, mut b) = start();
    let a_events = subscribe(&mut a);
    let b_events = subscribe(&mut b);
    let offer = offer(&mut a, hosts::HOSTS_OFFER);
    // An unavailable preferred address must fall back to the next advertised address.
    let mut offer = offer;
    offer.addresses.insert(0, "127.0.0.1:0".into());
    let joined: HostsJoinResult =
        serde_json::from_value(b.call(hosts::HOSTS_JOIN, json!({"uri": offer.to_uri()}))).unwrap();
    let a_roster = roster(&mut a);
    let b_roster = roster(&mut b);
    assert_eq!(a_roster.hosts.len(), 2);
    assert_eq!(b_roster.hosts.len(), 2);
    assert_eq!(
        find(&a_roster, &a_roster.self_id).listener,
        ListenerState::Enabled
    );
    assert_eq!(
        find(&b_roster, &b_roster.self_id).listener,
        ListenerState::Disabled
    );
    let peer = find(&b_roster, &a_roster.self_id);
    assert_eq!(peer, &joined.host);
    assert_eq!(
        find(&a_roster, &b_roster.self_id).name,
        find(&b_roster, &b_roster.self_id).name
    );
    assert_changed(&mut a, a_events);
    assert_changed(&mut b, b_events);
}

#[test]
fn removed_host_key_rejected() {
    let (_daemon, mut local) = start();
    let (offer, host) = pair_host(&mut local);
    let events = subscribe(&mut local);
    let _removed = local.call(hosts::HOSTS_REMOVE, json!({"name": "peer"}));
    assert_changed(&mut local, events);
    let (mut socket, _, reply) = handshake(&offer, &host, &Intro::ResumeHost);
    assert_rejected(&reply, "host_not_found");
    assert_closed(&mut socket);
    let (_, _, reply) = handshake(&offer, &host, &pair_intro(&offer, "peer"));
    assert_rejected(&reply, "used");
}

#[test]
fn unpaired_host_key_gets_no_sync_bytes() {
    let (_daemon, mut local) = start();
    let offer = offer(&mut local, api::REMOTE_PAIR_OFFER);
    let (mut socket, _, reply) = handshake(&offer, &key(), &Intro::ResumeHost);
    assert_rejected(&reply, "host_not_found");
    assert_closed(&mut socket);
}

#[test]
fn shared_hosts_list_uses_membership_and_curator() {
    let mut daemon = Daemon::stopped();
    "default".clone_into(&mut daemon.session);
    daemon.paths = krill_protocol::paths::SessionPaths::at(daemon.home.clone(), "default");
    daemon.start_configured("rpc-shared-host-test", |command, home| {
        let _command = command
            .env("KRILL_BOTS_DIR", home.join("bots"))
            .env("KRILL_HOSTS_DIR", home.join("hosts"));
    });
    let mut local = daemon.client();
    let (_offer, _host) = pair_host(&mut local);
    assert_eq!(roster(&mut local).hosts.len(), 2);

    let _initialized = local.call("wiki.share_init", json!({}));
    let shared = roster(&mut local);
    assert_eq!(shared.hosts.len(), 1);
    let current = find(&shared, &shared.self_id);
    assert!(current.curator);
    assert_eq!(current.listener, ListenerState::Enabled);
}

fn start() -> (Daemon, Client) {
    let mut daemon = Daemon::stopped();
    daemon.start_configured("rpc-host-test", |command, home| {
        let _command = command
            .env("KRILL_BOTS_DIR", home.join("bots"))
            .env("KRILL_HOSTS_DIR", home.join("hosts"));
    });
    let mut client = daemon.connect();
    let hello = client.hello(super::PROTOCOL).unwrap();
    for method in [
        hosts::HOSTS_OFFER,
        hosts::HOSTS_JOIN,
        hosts::HOSTS_LIST,
        hosts::HOSTS_REMOVE,
    ] {
        assert!(
            hello
                .get("methods")
                .unwrap()
                .as_array()
                .unwrap()
                .contains(&json!(method))
        );
    }
    (daemon, client)
}

fn offer(local: &mut Client, method: &str) -> PairOffer {
    let _enabled = local.call(api::REMOTE_ENABLE, json!({"listen": "127.0.0.1:0"}));
    fresh_offer(local, method)
}

fn fresh_offer(local: &mut Client, method: &str) -> PairOffer {
    let result = local.call(method, json!({}));
    PairOffer::parse(result.get("uri").unwrap().as_str().unwrap()).unwrap()
}

fn key() -> KeyPair {
    KeyPair::generate().unwrap()
}

fn pair_intro(offer: &PairOffer, name: &str) -> Intro {
    Intro::PairHost {
        secret: URL_SAFE_NO_PAD.encode(offer.secret),
        host_name: name.into(),
        addresses: vec!["127.0.0.1:7731".into()],
    }
}

fn pair_host(local: &mut Client) -> (PairOffer, KeyPair) {
    let offer = offer(local, hosts::HOSTS_OFFER);
    let key = key();
    let (_, _, reply) = handshake(&offer, &key, &pair_intro(&offer, "peer"));
    assert!(
        matches!(reply, IntroReply::HostAccepted { .. }),
        "{reply:?}"
    );
    (offer, key)
}

fn handshake(
    offer: &PairOffer,
    key: &KeyPair,
    intro: &Intro,
) -> (WebSocket<TcpStream>, SecureChannel, IntroReply) {
    let address = offer.addresses.last().unwrap();
    let tcp = TcpStream::connect_timeout(&address.parse().unwrap(), TIMEOUT).unwrap();
    tcp.set_read_timeout(Some(TIMEOUT)).unwrap();
    tcp.set_write_timeout(Some(TIMEOUT)).unwrap();
    let (mut socket, _) = tungstenite::client(format!("ws://{address}/krill"), tcp).unwrap();
    let (initiator, first) = initiate(&offer.daemon_key, key, intro).unwrap();
    socket.send(Message::Binary(first.into())).unwrap();
    let Message::Binary(response) = socket.read().unwrap() else {
        unreachable!("expected Noise response")
    };
    let (secure, reply) = initiator.finish(&response).unwrap();
    (socket, secure, reply)
}

fn assert_rejected(reply: &IntroReply, expected: &str) {
    assert_eq!(
        reply,
        &IntroReply::Rejected {
            reason: expected.into()
        }
    );
}

fn assert_closed(socket: &mut WebSocket<TcpStream>) {
    let result = socket.read();
    let closed = match &result {
        Ok(Message::Close(_))
        | Err(
            Error::ConnectionClosed
            | Error::Protocol(tungstenite::error::ProtocolError::ResetWithoutClosingHandshake),
        ) => true,
        Err(Error::Io(error)) => error.kind() == ErrorKind::ConnectionReset,
        _ => false,
    };
    assert!(closed, "expected close without data, got {result:?}");
}

fn roster(local: &mut Client) -> HostsListResult {
    serde_json::from_value(local.call(hosts::HOSTS_LIST, json!({}))).unwrap()
}

fn find<'a>(roster: &'a HostsListResult, id: &str) -> &'a HostSummary {
    roster.hosts.iter().find(|host| host.id == id).unwrap()
}

fn subscribe(local: &mut Client) -> u32 {
    let channel = channel_id(&local.call(api::EVENTS_SUBSCRIBE, json!({})));
    let _snapshot = local.event(channel);
    channel
}

fn assert_changed(local: &mut Client, channel: u32) {
    assert_eq!(
        local.event(channel),
        serde_json::to_value(Event::HostsChanged).unwrap()
    );
}

fn pending_batch(store: &mut Store) -> i64 {
    let change = ledger::NewChange {
        path: "pages/peer.md",
        op: ChangeOp::Create,
        base_hash: None,
        content: Some("+++\ntitle = \"Peer\"\nsummary = \"Peer\"\n+++\nPeer.\n"),
        reason: "host test",
        notes: &[],
        raw: &[],
    };
    let batch = ledger::NewBatch {
        changes: &[change],
        dismiss: &[],
        dismiss_raw: &[],
    };
    store
        .write(|tx| ledger::create_batch(tx, &Party::Bot("secretary".into()), &batch, 1))
        .unwrap()
}

fn rpc_frame(id: u64, method: &str, params: Value) -> Vec<u8> {
    let request = Request {
        id,
        method: method.into(),
        params,
    };
    encode(&Frame {
        channel: 0,
        kind: Kind::Data,
        payload: serde_json::to_vec(&request).unwrap(),
    })
    .unwrap()
}
