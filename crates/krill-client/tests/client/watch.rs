//! Driver tests for `Watch` against an isolated daemon.

use std::io::{ErrorKind, Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use krill_client::connect::{Client, ClientError};
use krill_client::watch::{Connector, Phase, RetryPolicy, Watch, WatchOptions, WatchUpdate};
use krill_protocol::api::{self, DaemonInfoResult, Empty};
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::layout::LAYOUT_GET;
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, FrameReader, Kind, encode};
use serde_json::{Value, json};

use super::fixture::{self, Daemon};

const WAIT: Duration = Duration::from_secs(10);

#[derive(Clone, Default)]
struct Recorder(Arc<Mutex<Vec<WatchUpdate>>>);

impl Recorder {
    fn listener(&self) -> krill_client::watch::Listener {
        let updates = Arc::clone(&self.0);
        Box::new(move |update| updates.lock().unwrap().push(update))
    }

    fn len(&self) -> usize {
        self.0.lock().unwrap().len()
    }

    fn phases(&self) -> Vec<Phase> {
        let mut phases: Vec<Phase> = Vec::new();
        for update in self.0.lock().unwrap().iter() {
            if let WatchUpdate::State(snapshot) = update
                && phases.last() != Some(&snapshot.phase)
            {
                phases.push(snapshot.phase);
            }
        }
        phases
    }

    fn wait_for(&self, within: Duration, check: impl Fn(&[WatchUpdate]) -> bool) {
        let deadline = Instant::now() + within;
        while !check(&self.0.lock().unwrap()) {
            assert!(Instant::now() < deadline, "watch update timed out");
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn wait_for_phase(&self, phase: Phase, within: Duration) {
        self.wait_for(within, |updates| {
            updates
                .iter()
                .any(|u| matches!(u, WatchUpdate::State(s) if s.phase == phase))
        });
    }
}

fn options(retry_delay: Duration) -> WatchOptions {
    WatchOptions {
        retry: RetryPolicy::Fixed(retry_delay),
        rpc_timeout: Duration::from_secs(5),
    }
}

fn connector(daemon: &Daemon) -> Connector {
    let options = daemon.options();
    Box::new(move || Client::connect(&options))
}

/// Fails the first `failures` calls, then connects; counts every call.
fn flaky(daemon: &Daemon, failures: usize, calls: &Arc<AtomicUsize>) -> Connector {
    let options = daemon.options();
    let calls = Arc::clone(calls);
    Box::new(move || {
        if calls.fetch_add(1, Ordering::SeqCst) < failures {
            Err(ClientError::Unavailable)
        } else {
            Client::connect(&options)
        }
    })
}

#[test]
fn watch_goes_live_with_snapshot_and_layout() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for(WAIT, |updates| {
        updates.iter().any(|u| {
            matches!(u, WatchUpdate::State(s) if s.phase == Phase::Live && s.layout_json.is_some())
        })
    });
    assert!(watch.client().is_some());
    assert!(
        recorder
            .0
            .lock()
            .unwrap()
            .iter()
            .any(|u| matches!(u, WatchUpdate::Event(line) if line.contains("snapshot")))
    );
}

#[test]
fn watch_retries_after_connect_failure() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let _watch = Watch::start(
        flaky(&daemon, 1, &calls),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    assert_eq!(recorder.phases(), [Phase::Reconnecting, Phase::Live]);
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[test]
fn watch_reconnect_skips_the_delay() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let watch = Watch::start(
        flaky(&daemon, 1, &calls),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    watch.reconnect();
    recorder.wait_for_phase(Phase::Live, Duration::from_secs(2));
}

#[test]
fn watch_reports_retry_attempt_before_recovery() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let _watch = Watch::start(
        flaky(&daemon, 1, &calls),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let updates = recorder.0.lock().unwrap();
    assert_eq!(
        updates
            .iter()
            .filter_map(|update| match update {
                WatchUpdate::State(s) if s.phase == Phase::Reconnecting => Some(s.waiting_to_retry),
                _ => None,
            })
            .collect::<Vec<_>>(),
        [true, false],
        "watch must publish both waiting and dialing before the recovered snapshot"
    );
}

#[test]
fn watch_mobile_retry_request_wakes_and_resets_backoff() {
    let recorder = Recorder::default();
    let (attempt, attempts) = mpsc::channel();
    let connect: Connector = Box::new(move || {
        let _ = attempt.send(Instant::now());
        Err(ClientError::Unavailable)
    });
    let watch = Watch::start(
        connect,
        recorder.listener(),
        WatchOptions {
            retry: RetryPolicy::Mobile,
            rpc_timeout: Duration::from_secs(5),
        },
    )
    .unwrap();
    let first = attempts.recv_timeout(WAIT).unwrap();
    let second = attempts.recv_timeout(WAIT).unwrap();
    assert!(second.duration_since(first) >= Duration::from_secs(1));
    recorder.wait_for(WAIT, |updates| {
        updates
            .iter()
            .filter(|update| matches!(update, WatchUpdate::State(s) if s.waiting_to_retry))
            .count()
            >= 2
    });
    watch.reconnect();
    let third = attempts.recv_timeout(Duration::from_millis(1500)).unwrap();
    let fourth = attempts.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(fourth.duration_since(third) >= Duration::from_secs(1));
}

#[test]
fn watch_refresh_returns_after_ls() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let client = watch.client().unwrap();
    let id = daemon.run(&client, "sleep 30");
    assert_eq!(watch.refresh(id), Ok(()));
    let snapshot = last_state(&recorder);
    assert!(snapshot.terms.iter().any(|t| t.info.id == id));
    assert_eq!(watch.refresh(id + 1000), Ok(()));
}

#[test]
fn watch_refresh_is_unavailable_before_live() {
    let recorder = Recorder::default();
    let watch = Watch::start(
        Box::new(|| Err(ClientError::Unavailable)),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    assert_eq!(watch.refresh(1), Err("rpc:-32004:unavailable".to_owned()));
    assert!(watch.client().is_none());
}

#[test]
fn watch_close_joins_threads_while_waiting() {
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&calls);
    let watch = Watch::start(
        Box::new(move || {
            let _ = counted.fetch_add(1, Ordering::SeqCst);
            Err(ClientError::Unavailable)
        }),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    let started = Instant::now();
    watch.close();
    assert!(started.elapsed() < Duration::from_secs(1));
    let seen = recorder.len();
    thread::sleep(Duration::from_millis(200));
    assert_eq!(recorder.len(), seen);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn watch_close_closes_live_client() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let client = watch.client().unwrap();
    let started = Instant::now();
    watch.close();
    assert!(started.elapsed() < Duration::from_secs(1));
    assert!(watch.client().is_none());
    assert!(
        client
            .call_with_timeout::<_, DaemonInfoResult>(api::DAEMON_INFO, &Empty {}, WAIT)
            .is_err()
    );
}

#[test]
fn watch_survives_daemon_stop() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let pid = fixture::wait_for(|| daemon.serve_pids().first().copied());
    fixture::stop(pid);
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    assert!(watch.client().is_none());
    assert_eq!(watch.refresh(1), Err("rpc:-32004:unavailable".to_owned()));
}

#[test]
fn watch_reconnect_emits_reconnected_before_state() {
    let first = Daemon::started();
    let target = Arc::new(Mutex::new(first.options()));
    let shared = Arc::clone(&target);
    let recorder = Recorder::default();
    let _watch = Watch::start(
        Box::new(move || Client::connect(&shared.lock().unwrap())),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let pid = fixture::wait_for(|| first.serve_pids().first().copied());
    fixture::stop(pid);
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    let second = Daemon::started();
    *target.lock().unwrap() = second.options();
    recorder.wait_for(WAIT, |updates| {
        updates
            .iter()
            .position(|u| matches!(u, WatchUpdate::Reconnected))
            .is_some_and(|at| {
                updates.iter().skip(at + 1).any(|u| {
                    matches!(u, WatchUpdate::State(s) if s.phase == Phase::Live && s.generation == 2)
                })
            })
    });
    let updates = recorder.0.lock().unwrap().clone();
    let at = updates
        .iter()
        .position(|u| matches!(u, WatchUpdate::Reconnected))
        .unwrap();
    assert!(matches!(
        updates.get(at.wrapping_sub(1)),
        Some(WatchUpdate::Event(line)) if line.contains("snapshot")
    ));
    assert!(matches!(
        updates.get(at + 1),
        Some(WatchUpdate::State(s)) if s.phase == Phase::Live && s.generation == 2
    ));
    assert!(!updates[..at].iter().any(
        |u| matches!(u, WatchUpdate::State(s) if s.generation == 2 && s.phase == Phase::Live)
    ));
}

#[test]
fn failed_ls_answers_a_refresh_that_arrived_during_it() {
    let (host, listener) = fake_host();
    let (ls_started, entered) = mpsc::channel();
    let (release, released) = mpsc::channel();
    let server = thread::spawn(move || {
        let mut peer = FakePeer::accept(&listener);
        peer.go_live(&[1]);
        peer.event(r#"{"type":"created","id":1}"#);
        let ls = peer.request().unwrap();
        assert_eq!(ls.method, api::LS);
        ls_started.send(()).unwrap();
        released.recv().unwrap();
        peer.fail_ls(ls.id);
        // A refresh that misses the first `ls` triggers another one; fail it too.
        while let Some(request) = peer.request() {
            assert_eq!(request.method, api::LS);
            peer.fail_ls(request.id);
        }
    });
    let recorder = Recorder::default();
    let watch = Watch::start(
        fake_connector(&host),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    entered.recv_timeout(WAIT).unwrap();
    thread::scope(|scope| {
        let refresh = scope.spawn(|| watch.refresh(2));
        // Give the refresh time to queue while the first `ls` is in flight.
        thread::sleep(Duration::from_millis(100));
        release.send(()).unwrap();
        assert_eq!(
            refresh.join().unwrap(),
            Err(format!("rpc:{LS_FAILURE_CODE}:{LS_FAILURE}"))
        );
    });
    assert_eq!(last_state(&recorder).phase, Phase::Live);
    watch.close();
    server.join().unwrap();
}

#[test]
fn lines_from_a_lost_connection_are_dropped() {
    let (host, listener) = fake_host();
    let server = thread::spawn(move || {
        let mut first = FakePeer::accept(&listener);
        first.go_live(&[1]);
        // The malformed snapshot loses the connection; lines after it are stale.
        first.event(concat!(
            r#"{"type":"missed"}"#,
            "\n",
            r#"{"type":"snapshot","terms":[{"state":"running"}]}"#,
            "\n",
            r#"{"type":"created","id":9}"#,
            "\n",
            r#"{"type":"status","id":9,"status":"blocked","seq":1}"#,
        ));
        while first.request().is_some() {}
        let mut second = FakePeer::accept(&listener);
        second.go_live(&[1]);
        while second.request().is_some() {}
    });
    let recorder = Recorder::default();
    let watch = Watch::start(
        fake_connector(&host),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for(WAIT, |updates| {
        updates.iter().any(|u| {
            matches!(u, WatchUpdate::State(s)
                if s.phase == Phase::Live && s.generation == 2 && s.layout_json.is_some())
        })
    });
    watch.close();
    server.join().unwrap();
    assert_eq!(
        recorder.phases(),
        [Phase::Live, Phase::Reconnecting, Phase::Live]
    );
    let updates = recorder.0.lock().unwrap().clone();
    assert!(
        !updates
            .iter()
            .any(|u| matches!(u, WatchUpdate::Event(line) if line.contains(r#""id":9"#)))
    );
    assert!(updates.iter().all(|u| match u {
        WatchUpdate::State(s) => s.terms.iter().all(|t| t.info.id == 1),
        _ => true,
    }));
}

const LS_FAILURE_CODE: i32 = -32603;
const LS_FAILURE: &str = "ls exploded";
const EVENT_CHANNEL: u32 = 1;

/// Session paths with a bound socket and no daemon behind it.
fn fake_host() -> (Daemon, UnixListener) {
    let host = Daemon::stopped();
    std::fs::create_dir_all(&host.paths.root).unwrap();
    let listener = UnixListener::bind(&host.paths.core_sock).unwrap();
    (host, listener)
}

fn fake_connector(host: &Daemon) -> Connector {
    let options = host.options();
    Box::new(move || Client::connect(&options))
}

fn term_json(id: u32) -> Value {
    json!({
        "id": id, "pid": 1, "label": null, "cols": 80, "rows": 24,
        "state": "running", "exit_code": null, "exit_signal": null,
        "status": "idle", "status_seq": 0, "holder_pid": 1, "holder_build": "b"
    })
}

/// Progress of one read from a [`FakePeer`].
enum Polled {
    Request(Request),
    Eof,
    Pending,
}

/// The daemon side of one scripted connection.
struct FakePeer {
    socket: UnixStream,
    reader: FrameReader,
}

impl FakePeer {
    fn accept(listener: &UnixListener) -> Self {
        let (socket, _) = listener.accept().unwrap();
        socket.set_read_timeout(Some(WAIT)).unwrap();
        socket.set_write_timeout(Some(WAIT)).unwrap();
        Self {
            socket,
            reader: FrameReader::new(),
        }
    }

    /// Answers `hello`, `events.subscribe` and `layout.get` around a snapshot.
    fn go_live(&mut self, terms: &[u32]) {
        let hello = self.request().unwrap();
        assert_eq!(hello.method, api::HELLO);
        self.reply(
            hello.id,
            Ok(serde_json::to_value(Hello {
                protocol: PROTOCOL,
                build_id: "fake".into(),
                methods: Vec::new(),
            })
            .unwrap()),
        );
        let subscribe = self.request().unwrap();
        assert_eq!(subscribe.method, api::EVENTS_SUBSCRIBE);
        self.reply(subscribe.id, Ok(json!({"channel": EVENT_CHANNEL})));
        let terms: Vec<Value> = terms.iter().map(|id| term_json(*id)).collect();
        self.event(&json!({"type": "snapshot", "terms": terms}).to_string());
        let layout = self.request().unwrap();
        assert_eq!(layout.method, LAYOUT_GET);
        self.reply(layout.id, Ok(json!({"rev": 1, "spaces": []})));
    }

    fn fail_ls(&mut self, id: u64) {
        self.reply(
            id,
            Err(RpcError {
                code: LS_FAILURE_CODE,
                message: LS_FAILURE.into(),
                data: None,
            }),
        );
    }

    /// Reads the next RPC request, skipping stream frames; `None` at EOF.
    fn request(&mut self) -> Option<Request> {
        loop {
            match self.poll() {
                Polled::Request(request) => return Some(request),
                Polled::Eof => return None,
                Polled::Pending => {}
            }
        }
    }

    fn poll(&mut self) -> Polled {
        while let Some(frame) = self.reader.next().unwrap() {
            if (frame.channel, frame.kind) == (0, Kind::Data) {
                return Polled::Request(serde_json::from_slice(&frame.payload).unwrap());
            }
        }
        let mut bytes = [0; 4096];
        let count = match self.socket.read(&mut bytes) {
            Err(error) if error.kind() == ErrorKind::ConnectionReset => 0,
            other => other.unwrap(),
        };
        if count == 0 {
            return Polled::Eof;
        }
        self.reader.push(bytes.get(..count).unwrap());
        Polled::Pending
    }

    fn reply(&mut self, id: u64, result: Result<Value, RpcError>) {
        let payload = serde_json::to_vec(&Response { id, result }).unwrap();
        self.write(0, payload);
    }

    /// Sends event lines on the subscription channel, adding the final newline.
    fn event(&mut self, lines: &str) {
        self.write(EVENT_CHANNEL, format!("{lines}\n").into_bytes());
    }

    fn write(&mut self, channel: u32, payload: Vec<u8>) {
        let frame = Frame {
            channel,
            kind: Kind::Data,
            payload,
        };
        self.socket.write_all(&encode(&frame).unwrap()).unwrap();
    }
}

fn last_state(recorder: &Recorder) -> krill_client::watch::WatchSnapshot {
    recorder
        .0
        .lock()
        .unwrap()
        .iter()
        .rev()
        .find_map(|u| match u {
            WatchUpdate::State(s) => Some(s.clone()),
            _ => None,
        })
        .unwrap()
}
