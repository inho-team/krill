use std::net::TcpStream;
use std::time::Duration;

use krill_client::RemoteTarget;
use krill_protocol::api;
use krill_protocol::hello::{self, Hello};
use krill_protocol::remote::{Intro, IntroReply, initiate};
use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{self, Frame, FrameReader, Kind};
use tungstenite::{Message, WebSocket};

const TIMEOUT: Duration = Duration::from_secs(5);

pub(super) fn raw_remote(address: &str, target: &RemoteTarget) -> WebSocket<TcpStream> {
    let tcp = TcpStream::connect(address).unwrap();
    tcp.set_read_timeout(Some(TIMEOUT)).unwrap();
    let (mut socket, _) = tungstenite::client(format!("ws://{address}/krill"), tcp).unwrap();
    let (initiator, first) = initiate(&target.daemon_key, &target.device, &Intro::Resume).unwrap();
    socket.send(Message::Binary(first.into())).unwrap();
    let (mut secure, response) = initiator.finish(&read_binary(&mut socket)).unwrap();
    assert!(matches!(response, IntroReply::Accepted { .. }));
    let request = Request {
        id: 1,
        method: api::HELLO.into(),
        params: serde_json::to_value(Hello {
            protocol: hello::PROTOCOL,
            build_id: "fixture".into(),
            methods: Vec::new(),
        })
        .unwrap(),
    };
    let bytes = wire::encode(&Frame {
        channel: 0,
        kind: Kind::Data,
        payload: serde_json::to_vec(&request).unwrap(),
    })
    .unwrap();
    for packet in secure.seal(&bytes).unwrap() {
        socket.send(Message::Binary(packet.into())).unwrap();
    }
    let mut reader = FrameReader::new();
    loop {
        reader.push(&secure.open(&read_binary(&mut socket)).unwrap());
        if let Some(frame) = reader.next().unwrap() {
            let response: Response = serde_json::from_slice(&frame.payload).unwrap();
            assert!(response.result.is_ok());
            return socket;
        }
    }
}

fn read_binary(socket: &mut WebSocket<TcpStream>) -> tungstenite::Bytes {
    let Message::Binary(bytes) = socket.read().unwrap() else {
        unreachable!("expected binary")
    };
    bytes
}
