//! Integration tests for the remote listener using isolated daemon sessions.
#![cfg(unix)]
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::fs;
use std::io::{self, Read};
use std::net::{Shutdown, TcpStream};
use std::path::PathBuf;
use std::process::{self, Child, Command};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use krill_client::attach::{Stream, StreamEvent};
use krill_client::{Client, ClientError, ConnectOptions, Paired, RemoteTarget};
use krill_protocol::api::{
    self, Empty, LsResult, RemoteEnableParams, RemotePairOfferResult, RemoteRevokeParams,
    RemoteStatusResult, RunResult, TermId, TermReadParams, TermReadResult, TermWaitParams,
    TermWaitResult, WaitFor,
};
use krill_protocol::hello::{self, Hello};
use krill_protocol::paths::SessionPaths;
use krill_protocol::remote::{Intro, IntroReply, KeyPair, PairOffer, initiate};
use krill_protocol::rpc::{Request, Response};
use krill_protocol::wire::{self, Frame, FrameReader, Kind};
use serde_json::json;
use tungstenite::{Message, WebSocket};

const TIMEOUT: Duration = Duration::from_secs(5);
static NEXT: AtomicUsize = AtomicUsize::new(0);

#[test]
fn pair_then_resume_lists_terminals() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let paired = pair(&local);
    let remote = Client::connect_remote(&paired.target).unwrap();
    let expected: LsResult = local.call(api::LS, &Empty {}).unwrap();
    assert_eq!(
        remote.call::<_, LsResult>(api::LS, &Empty {}).unwrap(),
        expected
    );
}

#[test]
fn remote_admin_changes_are_local_only() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let listen = enable(&local).listen;
    let paired = pair(&local);
    let second = pair(&local);
    let remote = Client::connect_remote(&paired.target).unwrap();
    let changes = [
        remote.call::<_, serde_json::Value>(api::REMOTE_ENABLE, &RemoteEnableParams { listen }),
        remote.call(api::REMOTE_PAIR_OFFER, &Empty {}),
    ];
    for change in changes {
        assert!(
            matches!(change, Err(ClientError::Rpc(error)) if error.code == -32000 && error.message == "local_only")
        );
    }
    assert!(
        matches!(remote.call::<_, Empty>(api::REMOTE_DISABLE, &Empty {}), Err(ClientError::Rpc(error)) if error.code == -32000 && error.message == "local_only")
    );
    assert!(status(&remote).enabled);
    let before: api::RemoteDevicesResult = remote.call(api::REMOTE_DEVICES, &Empty {}).unwrap();
    assert_eq!(before.devices.len(), 2);
    let _: Empty = remote
        .call(
            api::REMOTE_REVOKE,
            &RemoteRevokeParams {
                id: second.device_id,
            },
        )
        .unwrap();
    let after: api::RemoteDevicesResult = remote.call(api::REMOTE_DEVICES, &Empty {}).unwrap();
    assert_eq!(after.devices.len(), 1);
}

#[test]
fn remote_agent_session_report_is_local_only() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let paired = pair(&local);
    let remote = Client::connect_remote(&paired.target).unwrap();
    let result = remote.call::<_, Empty>(
        krill_protocol::agent::AGENT_SESSION_REPORT,
        &json!({"id":1,"session":{"agent":"claude","session_id":"remote"}}),
    );
    assert!(matches!(result, Err(ClientError::Rpc(error))
        if error.code == -32000 && error.message == "local_only"));
}

#[test]
fn pair_with_used_offer_fails() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let offer = offer(&local);
    let _device = Client::pair(&offer, "first", KeyPair::generate().unwrap(), TIMEOUT).unwrap();
    assert!(
        matches!(Client::pair(&offer, "second", KeyPair::generate().unwrap(), TIMEOUT), Err(ClientError::Rejected(reason)) if reason == "used")
    );
}

#[test]
fn same_device_can_retry_pairing() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let consumed = offer(&local);
    let device = KeyPair::generate().unwrap();
    let public = device.public;
    let private = device.private;
    let first = Client::pair(&consumed, "fixture", device, TIMEOUT).unwrap();
    let fresh = offer(&local);
    for _ in 0..5 {
        let retry = KeyPair { public, private };
        let replied = Client::pair(&consumed, "fixture", retry, TIMEOUT).unwrap();
        assert_eq!(first.device_id, replied.device_id);
    }
    assert!(Client::pair(&fresh, "new fixture", KeyPair::generate().unwrap(), TIMEOUT).is_ok());
}

#[test]
fn device_name_is_truncated_by_character() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let valid = offer(&local);
    let expected = "한".repeat(64);
    let name = format!("{expected}잘림");
    let _paired = Client::pair(&valid, &name, KeyPair::generate().unwrap(), TIMEOUT).unwrap();
    let listed: api::RemoteDevicesResult = local.call(api::REMOTE_DEVICES, &Empty {}).unwrap();
    assert_eq!(listed.devices.first().unwrap().name, expected);
}

#[test]
fn device_name_rejects_controls_even_beyond_the_limit() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let valid = offer(&local);
    let name = format!("{}\n", "한".repeat(64));
    assert!(
        matches!(Client::pair(&valid, &name, KeyPair::generate().unwrap(), TIMEOUT), Err(ClientError::Rejected(reason)) if reason == "invalid_device_name")
    );
    assert!(Client::pair(&valid, "fixture", KeyPair::generate().unwrap(), TIMEOUT).is_ok());
}

#[test]
fn offer_locks_after_failures() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let valid = offer(&local);
    let mut unknown = PairOffer::parse(&valid.to_uri()).unwrap();
    *unknown.secret.first_mut().unwrap() ^= 1;
    for _ in 0..5 {
        assert!(
            matches!(Client::pair(&unknown, "fixture", KeyPair::generate().unwrap(), TIMEOUT), Err(ClientError::Rejected(reason)) if reason == "unknown_offer")
        );
    }
    assert!(
        matches!(Client::pair(&valid, "fixture", KeyPair::generate().unwrap(), TIMEOUT), Err(ClientError::Rejected(reason)) if reason == "rate_limited")
    );
}

#[test]
fn used_pair_attempts_leave_a_new_offer_available() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let used = offer(&local);
    let _paired = Client::pair(&used, "fixture", KeyPair::generate().unwrap(), TIMEOUT).unwrap();
    let valid = offer(&local);
    for _ in 0..5 {
        assert!(
            matches!(Client::pair(&used, "fixture", KeyPair::generate().unwrap(), TIMEOUT), Err(ClientError::Rejected(reason)) if reason == "used")
        );
    }
    assert!(Client::pair(&valid, "fixture", KeyPair::generate().unwrap(), TIMEOUT).is_ok());
}

#[test]
fn unknown_device_is_rejected() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let offer = offer(&local);
    let target = RemoteTarget {
        addresses: offer.addresses,
        daemon_key: offer.daemon_key,
        device: KeyPair::generate().unwrap(),
        connect_timeout: TIMEOUT,
    };
    assert!(
        matches!(Client::connect_remote(&target), Err(ClientError::Rejected(reason)) if reason == "unknown_device")
    );
}

#[test]
fn large_response_over_remote() {
    let (daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let remote = Client::connect_remote(&pair(&local).target).unwrap();
    let command = format!("yes {} | head -n 300", "x".repeat(1024));
    let id = daemon.run(&local, &command);
    wait_term(&local, id);
    let params = TermReadParams {
        id,
        cursor: Some(0),
        limit: Some(400),
    };
    let expected: TermReadResult = local.call(api::TERM_READ, &params).unwrap();
    assert_eq!(
        expected.lines.iter().map(String::len).sum::<usize>(),
        300 * 1024
    );
    assert_eq!(
        remote
            .call::<_, TermReadResult>(api::TERM_READ, &params)
            .unwrap(),
        expected
    );
    remove_term(&local, id);
}

#[test]
fn revoke_cuts_live_attach() {
    let (daemon, local) = Daemon::start_new(10_000);
    let _status = enable(&local);
    let paired = pair(&local);
    let remote = Client::connect_remote(&paired.target).unwrap();
    let id = daemon.run(&local, "printf 'ready\\n'; exec sleep 15");
    let stream = Stream::open_with_timeout(&remote, id, 80, 24, TIMEOUT).unwrap();
    let (sender, receiver) = mpsc::channel();
    let reader = thread::spawn(move || {
        while let Ok(StreamEvent::Output(_)) = stream.read() {}
        sender.send(()).unwrap();
    });
    let _: Empty = local
        .call(
            api::REMOTE_REVOKE,
            &RemoteRevokeParams {
                id: paired.device_id,
            },
        )
        .unwrap();
    receiver.recv_timeout(Duration::from_secs(1)).unwrap();
    reader.join().unwrap();
    let _: Empty = local
        .call(
            api::KILL,
            &api::KillParams {
                id,
                signal: Some(15),
            },
        )
        .unwrap();
    wait_term(&local, id);
    remove_term(&local, id);
}

#[test]
fn paired_device_reconnects_after_daemon_restart() {
    let (mut daemon, local) = Daemon::start_new(10_000);
    let first = enable(&local);
    let paired = pair(&local);
    drop(Client::connect_remote(&paired.target).unwrap());
    local.daemon_stop_unversioned(TIMEOUT).unwrap();
    daemon.wait();

    let local = daemon.start();
    assert_eq!(status(&local).listen, first.listen);
    let remote = Client::connect_remote(&paired.target).unwrap();
    assert!(remote.call::<_, LsResult>(api::LS, &Empty {}).is_ok());
}

#[test]
fn dropped_tcp_releases_connection() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let listen = enable(&local).listen.unwrap();
    let socket = raw_remote(&listen, &pair(&local).target);
    assert_eq!(status(&local).connections, 1);
    socket.get_ref().shutdown(Shutdown::Both).unwrap();
    drop(socket);
    assert!(eventually(Duration::from_secs(2), || status(&local)
        .connections
        == 0));
}

#[test]
fn stalled_peers_yield_slots_to_resume() {
    let (_daemon, local) = Daemon::start_new(10_000);
    let listen = enable(&local).listen.unwrap();
    let mut paired = pair(&local);
    paired.target.connect_timeout = Duration::from_millis(500);
    let mut stalled: Vec<_> = (0..8)
        .map(|_| TcpStream::connect(&listen).unwrap())
        .collect();
    for socket in stalled.iter_mut().take(6) {
        assert_tcp_closed(socket, Duration::from_millis(500));
    }
    let remote = Client::connect_remote(&paired.target).unwrap();
    assert!(remote.call::<_, LsResult>(api::LS, &Empty {}).is_ok());
}

#[test]
fn http_upgrade_has_its_own_deadline() {
    let (_daemon, local) = Daemon::start_new(150);
    let listen = enable(&local).listen.unwrap();
    let mut stalled = TcpStream::connect(&listen).unwrap();
    stalled
        .set_read_timeout(Some(Duration::from_millis(400)))
        .unwrap();
    assert!(
        matches!(stalled.read(&mut [0]), Err(error) if matches!(error.kind(), io::ErrorKind::WouldBlock | io::ErrorKind::TimedOut))
    );
    assert_tcp_closed(&mut stalled, Duration::from_secs(3));
}

fn assert_tcp_closed(socket: &mut TcpStream, timeout: Duration) {
    socket.set_read_timeout(Some(timeout)).unwrap();
    let result = socket.read(&mut [0]);
    assert!(
        matches!(result, Ok(0))
            || matches!(result, Err(ref e) if e.kind() == io::ErrorKind::ConnectionReset),
        "{result:?}"
    );
}

fn wait_term(local: &Client, id: TermId) {
    let params = TermWaitParams {
        id,
        r#for: WaitFor::Exit,
        timeout_ms: Some(5000),
    };
    let result: TermWaitResult = local
        .call_with_timeout(api::TERM_WAIT, &params, TIMEOUT)
        .unwrap();
    assert!(result.satisfied);
}

fn remove_term(local: &Client, id: TermId) {
    let _: Empty = local.call(api::RM, &api::RmParams { id }).unwrap();
}

fn enable(local: &Client) -> RemoteStatusResult {
    let _enabled: RemoteStatusResult = local
        .call(
            api::REMOTE_ENABLE,
            &RemoteEnableParams {
                listen: Some("127.0.0.1:0".into()),
            },
        )
        .unwrap();
    status(local)
}

fn status(local: &Client) -> RemoteStatusResult {
    local
        .call_with_timeout(api::REMOTE_STATUS, &Empty {}, TIMEOUT)
        .unwrap()
}

fn offer(local: &Client) -> PairOffer {
    let response: RemotePairOfferResult = local.call(api::REMOTE_PAIR_OFFER, &Empty {}).unwrap();
    PairOffer::parse(&response.uri).unwrap()
}

fn pair(local: &Client) -> Paired {
    Client::pair(
        &offer(local),
        "fixture",
        KeyPair::generate().unwrap(),
        TIMEOUT,
    )
    .unwrap()
}

fn raw_remote(address: &str, target: &RemoteTarget) -> WebSocket<TcpStream> {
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

fn eventually(timeout: Duration, mut condition: impl FnMut() -> bool) -> bool {
    let start = Instant::now();
    while !condition() {
        if start.elapsed() >= timeout {
            return false;
        }
        thread::sleep(Duration::from_millis(5));
    }
    true
}

struct Daemon {
    home: PathBuf,
    handshake_ms: u64,
    child: Option<Child>,
}

impl Daemon {
    fn start_new(handshake_ms: u64) -> (Self, Client) {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kremote-{}-{n}", process::id()));
        fs::create_dir(&home).unwrap();
        let mut daemon = Self {
            home,
            handshake_ms,
            child: None,
        };
        let client = daemon.start();
        (daemon, client)
    }

    fn start(&mut self) -> Client {
        let exe = PathBuf::from(env!("CARGO_BIN_EXE_krill-daemon"));
        let child = Command::new(&exe)
            .arg("serve")
            .env("KRILL_HOME", &self.home)
            .env("KRILL_SESSION", "fixture")
            .env("KRILL_REMOTE_HANDSHAKE_MS", self.handshake_ms.to_string())
            .spawn()
            .unwrap();
        self.child = Some(child);
        let mut options = ConnectOptions::new(SessionPaths::at(self.home.clone(), "fixture"), exe);
        options.autostart = false;
        let mut connected = None;
        assert!(eventually(TIMEOUT, || {
            connected = Client::connect(&options).ok();
            connected.is_some()
        }));
        connected.unwrap()
    }

    fn run(&self, local: &Client, script: &str) -> TermId {
        let params = json!({ "argv": ["/bin/sh", "-c", script], "cwd": self.home, "env": [], "cols": 80, "rows": 24 });
        local.call::<_, RunResult>(api::RUN, &params).unwrap().id
    }

    fn wait(&mut self) {
        let child = self.child.as_mut().unwrap();
        assert!(eventually(TIMEOUT, || child.try_wait().unwrap().is_some()));
        assert!(child.wait().unwrap().success());
        self.child = None;
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take()
            && matches!(child.try_wait(), Ok(None))
        {
            terminate(&child);
            if !eventually(TIMEOUT, || {
                child.try_wait().is_ok_and(|status| status.is_some())
            }) {
                terminate(&child);
            }
            drop(child.wait());
        }
        drop(fs::remove_dir_all(&self.home));
    }
}

fn terminate(child: &Child) {
    drop(
        Command::new("/bin/kill")
            .args(["-TERM", &child.id().to_string()])
            .status(),
    );
}
