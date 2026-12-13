//! End-to-end remote client tests against a small encrypted fake daemon.
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::net::{TcpListener, TcpStream};
use std::sync::mpsc;
use std::thread::{self, JoinHandle};
use std::time::Duration;

use krill_client::{Client, ClientError, RemoteTarget};
use krill_protocol::api::{self, Empty};
use krill_protocol::remote::{IntroReply, KeyPair, PairOffer, SecureChannel, respond};
use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{self, Frame, FrameReader, Kind};
use tungstenite::{Message, WebSocket};

const TIMEOUT: Duration = Duration::from_secs(2);

#[test]
fn connect_tries_next_address() {
    let fake = Fake::start(accepted(), |socket, channel| {
        echo_hello(socket, channel);
    });
    let mut target = fake.target();
    target.addresses.insert(0, "127.0.0.1:1".into());
    assert!(Client::connect_remote(&target).unwrap().hello().is_some());
    fake.worker.join().unwrap();
}

#[test]
fn pair_returns_rejection_reason() {
    let fake = Fake::start(
        IntroReply::Rejected {
            reason: "used".into(),
        },
        |_, _| {},
    );
    let offer = PairOffer {
        role: krill_protocol::remote::OfferRole::Device,
        addresses: vec![fake.address.clone()],
        daemon_key: fake.public,
        secret: [7; 32],
        expires_at: u64::MAX,
    };
    assert!(matches!(
        Client::pair(&offer, "phone", KeyPair::generate().unwrap(), TIMEOUT),
        Err(ClientError::Rejected(reason)) if reason == "used"
    ));
    fake.worker.join().unwrap();
}

#[test]
fn device_pair_rejects_host_offer() {
    let offer = PairOffer {
        role: krill_protocol::remote::OfferRole::Host,
        addresses: Vec::new(),
        daemon_key: [9; 32],
        secret: [7; 32],
        expires_at: u64::MAX,
    };
    assert!(matches!(
        Client::pair(&offer, "phone", KeyPair::generate().unwrap(), TIMEOUT),
        Err(ClientError::Rejected(reason)) if reason == "host_offer_role"
    ));
}

#[test]
fn device_connect_rejects_host_acceptance() {
    let fake = Fake::start(
        IntroReply::HostAccepted {
            host_id: "h_peer".into(),
            host_name: "peer".into(),
        },
        |_, _| {},
    );
    assert!(matches!(
        Client::connect_remote(&fake.target()),
        Err(ClientError::Rejected(reason)) if reason == "host_offer_role"
    ));
    fake.worker.join().unwrap();
}

#[test]
fn server_close_surfaces_error() {
    let fake = Fake::start(accepted(), |socket, channel| {
        echo_hello(socket, channel);
        assert_eq!(read_request(socket, channel).method, api::LS);
    });
    let client = Client::connect_remote(&fake.target()).unwrap();
    let (sent, received) = mpsc::channel();
    let caller = thread::spawn(move || {
        sent.send(client.call::<_, Empty>(api::LS, &Empty {}))
            .unwrap();
    });
    assert!(matches!(
        received.recv_timeout(TIMEOUT).unwrap(),
        Err(ClientError::Io(_) | ClientError::Remote(_))
    ));
    caller.join().unwrap();
    fake.worker.join().unwrap();
}

fn accepted() -> IntroReply {
    IntroReply::Accepted {
        device_id: "d1".into(),
    }
}

struct Fake {
    address: String,
    public: [u8; 32],
    worker: JoinHandle<()>,
}

impl Fake {
    fn start(
        reply: IntroReply,
        handler: impl FnOnce(&mut WebSocket<TcpStream>, &mut SecureChannel) + Send + 'static,
    ) -> Self {
        let daemon = KeyPair::generate().unwrap();
        let public = daemon.public;
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let worker = thread::spawn(move || {
            let (tcp, _) = listener.accept().unwrap();
            tcp.set_read_timeout(Some(TIMEOUT)).unwrap();
            let mut socket = tungstenite::accept(tcp).unwrap();
            let first = binary(&mut socket);
            let (responder, _, _) = respond(&daemon, &first).unwrap();
            let (mut channel, response) = responder.finish(&reply).unwrap();
            socket.send(Message::Binary(response.into())).unwrap();
            handler(&mut socket, &mut channel);
        });
        Self {
            address,
            public,
            worker,
        }
    }

    fn target(&self) -> RemoteTarget {
        RemoteTarget {
            addresses: vec![self.address.clone()],
            daemon_key: self.public,
            device: KeyPair::generate().unwrap(),
            connect_timeout: TIMEOUT,
        }
    }
}

fn binary(socket: &mut WebSocket<TcpStream>) -> tungstenite::Bytes {
    let Message::Binary(bytes) = socket.read().unwrap() else {
        unreachable!("expected a binary message");
    };
    bytes
}

fn read_request(socket: &mut WebSocket<TcpStream>, channel: &mut SecureChannel) -> Request {
    let mut reader = FrameReader::new();
    loop {
        let bytes = channel.open(&binary(socket)).unwrap();
        reader.push(&bytes);
        if let Some(frame) = reader.next().unwrap() {
            return serde_json::from_slice(&frame.payload).unwrap();
        }
    }
}

fn echo_hello(socket: &mut WebSocket<TcpStream>, channel: &mut SecureChannel) {
    let request = read_request(socket, channel);
    assert_eq!(request.method, api::HELLO);
    let response = Response {
        id: request.id,
        result: Ok(request.params),
    };
    let bytes = wire::encode(&Frame {
        channel: 0,
        kind: Kind::Data,
        payload: serde_json::to_vec(&response).unwrap(),
    })
    .unwrap();
    for message in channel.seal(&bytes).unwrap() {
        socket.send(Message::Binary(message.into())).unwrap();
    }
}
