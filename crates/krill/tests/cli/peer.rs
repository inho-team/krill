use std::fs;
use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::process::Stdio;
use std::thread;
use std::time::Instant;

use krill_protocol::api::{self, AttachParams, AttachResult, DaemonInfoResult, HolderInfo};
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, FrameReader, Kind, encode};
use serde::Serialize;

use super::fixture::{ChildGuard, Fixture, Lines, TIMEOUT, json, until};

#[test]
fn attach_retries_after_lagged() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = f.attach("7");
    let output = Lines::new(cli.0.stdout.take().unwrap());
    let server = thread::spawn(move || {
        let mut peer = Peer::accept(&listener);
        let request = peer.request(api::ATTACH);
        peer.reply(&Response {
            id: request.id,
            result: Err(RpcError {
                code: -32004,
                message: "terminal_unavailable".into(),
            }),
        });
        let after_rejection = Instant::now();
        peer.attach(1);
        assert!(after_rejection.elapsed().as_millis() >= 900);
        peer.close(1, "lagged");
        peer.attach(2);
        peer.write(2, Kind::Data, b"reattached\n".to_vec());
        peer.close(2, "eof");
    });
    output.wait_for("reattached");
    assert!(cli.wait().success());
    server.join().unwrap();
}

#[test]
fn doctor_reports_idle_and_undrained_holders() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = ChildGuard(
        f.cli()
            .args(["doctor", "--json"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let info = DaemonInfoResult {
        build_id: "current".into(),
        pid: std::process::id(),
        generation: 2,
        holders: vec![
            HolderInfo {
                pid: 101,
                build_id: "current".into(),
                draining: false,
                terms: 0,
            },
            HolderInfo {
                pid: 102,
                build_id: "previous".into(),
                draining: false,
                terms: 1,
            },
        ],
    };
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::DAEMON_INFO);
    peer.success(request.id, &info);
    drop(peer);
    drop(listener);

    let returned: DaemonInfoResult = json(&Lines::new(cli.0.stdout.take().unwrap()).next());
    assert_eq!(returned, info);
    assert_eq!(cli.wait().code(), Some(1));
    let mut errors = String::new();
    let _count = cli
        .0
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut errors)
        .unwrap();
    assert!(errors.contains("PID 101"));
    assert!(errors.contains("PID 102"));
}

fn listen(f: &Fixture) -> UnixListener {
    fs::create_dir_all(&f.paths.root).unwrap();
    let listener = UnixListener::bind(&f.paths.core_sock).unwrap();
    listener.set_nonblocking(true).unwrap();
    listener
}

struct Peer {
    socket: UnixStream,
    frames: FrameReader,
}

impl Peer {
    fn accept(listener: &UnixListener) -> Self {
        let mut stream = None;
        until(|| {
            stream = listener.accept().ok().map(|(stream, _)| stream);
            stream.is_some()
        });
        let socket = stream.unwrap();
        socket.set_nonblocking(false).unwrap();
        socket.set_read_timeout(Some(TIMEOUT)).unwrap();
        socket.set_write_timeout(Some(TIMEOUT)).unwrap();
        let mut peer = Self {
            socket,
            frames: FrameReader::new(),
        };
        let hello = peer.request(api::HELLO);
        peer.success(
            hello.id,
            &Hello {
                protocol: PROTOCOL,
                build_id: "peer".into(),
                methods: Vec::new(),
            },
        );
        peer
    }

    fn request(&mut self, method: &str) -> Request {
        let mut buffer = [0; 4096];
        loop {
            match self.frames.next().unwrap() {
                Some(frame) if frame.channel == 0 => {
                    assert_eq!(frame.kind, Kind::Data);
                    let request: Request = serde_json::from_slice(&frame.payload).unwrap();
                    assert_eq!(request.method, method);
                    return request;
                }
                Some(_) => {}
                None => {
                    let count = self.socket.read(&mut buffer).unwrap();
                    assert_ne!(count, 0);
                    self.frames.push(buffer.get(..count).unwrap());
                }
            }
        }
    }

    fn attach(&mut self, channel: u32) {
        let request = self.request(api::ATTACH);
        let params: AttachParams = serde_json::from_value(request.params).unwrap();
        assert_eq!(
            params,
            AttachParams {
                id: 7,
                cols: 80,
                rows: 24
            }
        );
        self.success(
            request.id,
            &AttachResult {
                channel,
                tail_start: 0,
                lost: false,
            },
        );
    }

    fn close(&mut self, channel: u32, reason: &str) {
        let close = serde_json::json!({ "reason": reason });
        self.write(channel, Kind::Close, serde_json::to_vec(&close).unwrap());
    }

    fn success(&mut self, id: u64, result: &impl Serialize) {
        self.reply(&Response {
            id,
            result: Ok(serde_json::to_value(result).unwrap()),
        });
    }

    fn reply(&mut self, response: &Response) {
        self.write(0, Kind::Data, serde_json::to_vec(response).unwrap());
    }

    fn write(&mut self, channel: u32, kind: Kind, payload: Vec<u8>) {
        self.socket
            .write_all(
                &encode(&Frame {
                    channel,
                    kind,
                    payload,
                })
                .unwrap(),
            )
            .unwrap();
    }
}
