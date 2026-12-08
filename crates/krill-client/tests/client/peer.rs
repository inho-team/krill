use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::thread;
use std::time::Duration;

use krill_client::{Client, ClientError};
use krill_protocol::api::{self, Empty};
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{Frame, FrameReader, Kind, encode};
use serde::Serialize;

use super::fixture::{Daemon, TIMEOUT};

#[test]
fn mismatch_is_reported() {
    let daemon = Daemon::started();
    let (proxy, listener) = listener();
    thread::scope(|scope| {
        let poll = scope.spawn(|| {
            let mut client = Peer::accept(&listener);
            let mut daemon = Peer::new(UnixStream::connect(&daemon.paths.core_sock).unwrap());
            let mut request = client.request();
            assert_eq!(request.method, api::HELLO);
            let mut hello: Hello = serde_json::from_value(request.params).unwrap();
            assert_eq!(hello.protocol, PROTOCOL);
            hello.protocol += 1;
            request.params = serde_json::to_value(hello).unwrap();
            daemon.send(&request);
            let response: Response = serde_json::from_slice(&daemon.data()).unwrap();
            assert!(matches!(&response.result, Err(error) if error.code == -32000));
            client.send(&response);
        });
        assert!(matches!(
            Client::connect(&proxy.options()),
            Err(ClientError::Mismatch {
                client: PROTOCOL,
                server: None
            })
        ));
        poll.join().unwrap();
    });
}

#[test]
fn mismatch_preserves_a_reported_server_version() {
    let (host, listener) = listener();
    thread::scope(|scope| {
        let peer = scope.spawn(|| Peer::accept(&listener).hello(PROTOCOL + 1));
        assert!(matches!(
            Client::connect(&host.options()),
            Err(ClientError::Mismatch { client: PROTOCOL, server: Some(server) })
                if server == PROTOCOL + 1
        ));
        peer.join().unwrap();
    });
}

#[test]
fn timed_out_reply_does_not_satisfy_another_call() {
    let (host, listener) = listener();
    thread::scope(|scope| {
        let peer = scope.spawn(|| {
            let mut peer = Peer::accept(&listener);
            peer.hello(PROTOCOL);
            let first = peer.request();
            let second = peer.request();
            peer.respond(first.id, "late");
            peer.respond(second.id, "next");
        });
        let client = host.connect();
        let result =
            client.call_with_timeout::<_, String>("delayed", &Empty {}, Duration::from_millis(30));
        assert!(matches!(result, Err(ClientError::Timeout)));
        let result: String = client.call("next", &Empty {}).unwrap();
        assert_eq!(result, "next");
        peer.join().unwrap();
    });
}

struct Peer {
    socket: UnixStream,
    reader: FrameReader,
}

impl Peer {
    fn accept(listener: &UnixListener) -> Self {
        listener.set_nonblocking(true).unwrap();
        let socket = super::fixture::wait_for(|| listener.accept().ok()).0;
        Self::new(socket)
    }

    fn new(socket: UnixStream) -> Self {
        socket.set_nonblocking(false).unwrap();
        socket.set_read_timeout(Some(TIMEOUT)).unwrap();
        socket.set_write_timeout(Some(TIMEOUT)).unwrap();
        Self {
            socket,
            reader: FrameReader::new(),
        }
    }

    fn request(&mut self) -> Request {
        serde_json::from_slice(&self.data()).unwrap()
    }

    fn data(&mut self) -> Vec<u8> {
        let mut bytes = [0; 4096];
        loop {
            if let Some(frame) = self.reader.next().unwrap() {
                assert_eq!((frame.channel, frame.kind), (0, Kind::Data));
                return frame.payload;
            }
            let count = self.socket.read(&mut bytes).unwrap();
            assert_ne!(count, 0);
            self.reader.push(bytes.get(..count).unwrap());
        }
    }

    fn hello(&mut self, protocol: u32) {
        let request = self.request();
        assert_eq!(request.method, api::HELLO);
        self.respond(
            request.id,
            Hello {
                protocol,
                build_id: "peer".into(),
                methods: Vec::new(),
            },
        );
    }

    fn respond(&mut self, id: u64, result: impl Serialize) {
        self.send(&Response {
            id,
            result: Ok(serde_json::to_value(result).unwrap()),
        });
    }

    fn send(&mut self, message: &impl Serialize) {
        let frame = Frame {
            channel: 0,
            kind: Kind::Data,
            payload: serde_json::to_vec(message).unwrap(),
        };
        self.socket.write_all(&encode(&frame).unwrap()).unwrap();
    }
}

fn listener() -> (Daemon, UnixListener) {
    let daemon = Daemon::stopped();
    std::fs::create_dir_all(&daemon.paths.root).unwrap();
    let listener = UnixListener::bind(&daemon.paths.core_sock).unwrap();
    (daemon, listener)
}
