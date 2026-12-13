//! End-to-end framed RPC tests with an isolated daemon and real PTYs.
#![cfg(unix)]
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

use std::collections::VecDeque;
use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{self, Child, Command};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use krill_daemon::lock::CoreLock;
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::holder::{self, CoreHello, HeldTerm, HolderWelcome, Msg};
use krill_protocol::paths::SessionPaths;
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, FrameReader, Kind, MAX_PENDING, RECOVERY_BYTES, WINDOW, encode};
use serde_json::{Value, json};

#[path = "rpc/agent.rs"]
mod agent;
#[path = "rpc/agent_update.rs"]
mod agent_update;
#[path = "rpc/bots.rs"]
mod bots;
#[path = "rpc/browser.rs"]
mod browser;
#[path = "rpc/chat.rs"]
mod chat;
#[path = "rpc/editor.rs"]
mod editor;
#[path = "rpc/editor_docs.rs"]
mod editor_docs;
#[path = "rpc/editor_resources.rs"]
mod editor_resources;
#[path = "rpc/fs.rs"]
mod files;
#[path = "rpc/git.rs"]
mod git;
#[path = "share/host_ref.rs"]
mod host_ref;
#[path = "rpc/hosts.rs"]
mod hosts;
#[path = "rpc/layout.rs"]
mod layout;
#[path = "rpc/lsp.rs"]
mod lsp;
#[path = "rpc/power.rs"]
mod power;
#[path = "rpc/search.rs"]
mod search;
#[path = "share/migrate.rs"]
mod share_migrate;
#[path = "share/session.rs"]
mod share_session;
#[path = "rpc/size.rs"]
mod size;
#[path = "rpc/usage.rs"]
mod usage;

// Keep fixture deadlines above the daemon's five-second holder operations.
const TIMEOUT: Duration = Duration::from_secs(30);
static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Daemon {
    home: PathBuf,
    session: String,
    paths: SessionPaths,
    child: Option<Child>,
}

impl Daemon {
    fn new() -> Self {
        let mut daemon = Self::stopped();
        daemon.start("rpc-test");
        daemon
    }

    fn stopped() -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/krpc-{}-{n}", process::id()));
        let session = format!("rpc-{n}");
        fs::create_dir(&home).unwrap();
        let paths = SessionPaths::at(home.clone(), &session);
        Self {
            home,
            session,
            paths,
            child: None,
        }
    }

    fn start(&mut self, build_id: &str) {
        self.start_configured(build_id, |_, _| {});
    }

    fn start_configured(&mut self, build_id: &str, configure: impl FnOnce(&mut Command, &Path)) {
        let mut command = Command::new(env!("CARGO_BIN_EXE_krill-daemon"));
        let _command = command
            .args(["serve", "--build-id", build_id])
            .env("KRILL_HOME", &self.home)
            .env("KRILL_SESSION", &self.session)
            // Keeps every fixture away from the user's real wiki.
            .env("KRILL_WIKI_DIR", self.home.join("wiki"));
        configure(&mut command, &self.home);
        self.child = Some(command.spawn().unwrap());
    }

    fn connect(&mut self) -> Client {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            if let Ok(stream) = UnixStream::connect(&self.paths.core_sock) {
                return Client::new(stream);
            }
            let exit = self.child.as_mut().unwrap().try_wait().unwrap();
            assert!(exit.is_none(), "serve exited before listening: {exit:?}");
            assert!(Instant::now() < deadline, "serve never started listening");
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn client(&mut self) -> Client {
        let mut client = self.connect();
        let _hello = client.hello(PROTOCOL).unwrap();
        client
    }

    fn run(&self, client: &mut Client, script: &str) -> Value {
        client
            .call("run", self.run_params(script))
            .get("id")
            .unwrap()
            .clone()
    }

    fn run_params(&self, script: &str) -> Value {
        json!({ "argv": ["/bin/sh", "-c", script], "cwd": self.home,
            "env": [], "label": "fixture", "cols": 80, "rows": 24 })
    }

    fn sigterm(&self) {
        self.signal("-TERM");
    }

    fn signal(&self, signal: &str) {
        assert!(
            Command::new("/bin/kill")
                .args([signal, &self.child.as_ref().unwrap().id().to_string()])
                .status()
                .unwrap()
                .success()
        );
    }

    fn wait(&mut self) {
        let deadline = Instant::now() + TIMEOUT;
        let child = self.child.as_mut().unwrap();
        loop {
            if let Some(exit) = child.try_wait().unwrap() {
                assert_eq!(exit.code(), Some(0));
                self.child = None;
                return;
            }
            assert!(Instant::now() < deadline, "serve did not exit");
            thread::sleep(Duration::from_millis(10));
        }
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            drop(child.kill());
            drop(child.wait());
        }
        if let Ok(entries) = fs::read_dir(&self.paths.holders_dir) {
            for entry in entries.flatten() {
                clean_holder(&entry.path());
            }
        }
        drop(fs::remove_dir_all(&self.home));
    }
}

#[track_caller]
fn stop_fixture(child: Option<Child>, timeout: Duration) {
    let Some(mut child) = child else {
        return;
    };
    if let Err(error) = terminate_fixture(&mut child, timeout) {
        assert!(thread::panicking(), "fixture shutdown failed: {error}");
        drop(writeln!(
            io::stderr().lock(),
            "fixture shutdown also failed: {error}"
        ));
    }
}

fn terminate_fixture(child: &mut Child, timeout: Duration) -> io::Result<()> {
    if child.try_wait()?.is_none() {
        let pid = rustix::process::Pid::from_child(child);
        match rustix::process::kill_process(pid, rustix::process::Signal::TERM) {
            Ok(()) | Err(rustix::io::Errno::SRCH) => {}
            Err(error) => return Err(error.into()),
        }
    }
    let deadline = Instant::now() + timeout;
    loop {
        if let Some(status) = child.try_wait()? {
            return if status.success() {
                Ok(())
            } else {
                Err(io::Error::other(format!("daemon exited with {status}")))
            };
        }
        if Instant::now() >= deadline {
            return Err(io::Error::new(
                io::ErrorKind::TimedOut,
                format!("daemon {} did not exit", child.id()),
            ));
        }
        thread::sleep(Duration::from_millis(10));
    }
}

fn clean_holder(path: &Path) {
    // The private session socket inventory only addresses holders launched by this fixture.
    let Ok(mut stream) = UnixStream::connect(path) else {
        return;
    };
    drop(stream.set_read_timeout(Some(TIMEOUT)));
    let hello = Msg::Hello(CoreHello {
        version: holder::VERSION,
        build_id: "cleanup".into(),
        generation: u64::MAX,
    });
    if stream.write_all(&holder::encode(&hello).unwrap()).is_err() {
        return;
    }
    let mut reader = holder::Reader::new();
    let mut buf = [0; 4096];
    while let Ok(count) = stream.read(&mut buf) {
        if count == 0 {
            return;
        }
        reader.push(buf.get(..count).unwrap());
        if let Ok(Some(Msg::Welcome(welcome))) = reader.next() {
            for term in welcome.terms {
                drop(stream.write_all(&holder::encode(&Msg::Release { term: term.term }).unwrap()));
            }
            drop(stream.write_all(&holder::encode(&Msg::Goodbye).unwrap()));
            let deadline = Instant::now() + TIMEOUT;
            while path.exists() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(10));
            }
            return;
        }
    }
}

struct Client {
    stream: UnixStream,
    reader: FrameReader,
    queued: VecDeque<Frame>,
    id: u64,
}

impl Client {
    fn new(stream: UnixStream) -> Self {
        stream.set_read_timeout(Some(TIMEOUT)).unwrap();
        stream.set_write_timeout(Some(TIMEOUT)).unwrap();
        Self {
            stream,
            reader: FrameReader::new(),
            queued: VecDeque::new(),
            id: 0,
        }
    }

    fn hello(&mut self, protocol: u32) -> Result<Value, RpcError> {
        let hello = Hello {
            protocol,
            build_id: "test-client".into(),
            methods: Vec::new(),
        };
        self.request("hello", json!(hello))
    }

    fn request(&mut self, method: &str, params: Value) -> Result<Value, RpcError> {
        self.response(method, params).result
    }

    fn response(&mut self, method: &str, params: Value) -> Response {
        let id = self.queue_request(method, params);
        let frame = self.channel(0);
        assert_eq!(frame.kind, Kind::Data);
        let response: Response = serde_json::from_slice(&frame.payload).unwrap();
        assert_eq!(response.id, id);
        response
    }

    fn queue_request(&mut self, method: &str, params: Value) -> u64 {
        self.id += 1;
        let request = Request {
            id: self.id,
            method: method.into(),
            params,
        };
        self.send(0, Kind::Data, serde_json::to_vec(&request).unwrap());
        self.id
    }

    fn call(&mut self, method: &str, params: Value) -> Value {
        self.request(method, params).unwrap()
    }

    fn send(&mut self, channel: u32, kind: Kind, payload: Vec<u8>) {
        self.stream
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

    fn read(&mut self) -> Option<Frame> {
        let mut bytes = [0; 8192];
        loop {
            if let Some(frame) = self.reader.next().unwrap() {
                return Some(frame);
            }
            let count = self.stream.read(&mut bytes).unwrap();
            if count == 0 {
                return None;
            }
            self.reader.push(bytes.get(..count)?);
        }
    }

    fn channel(&mut self, channel: u32) -> Frame {
        if let Some(index) = self
            .queued
            .iter()
            .position(|frame| frame.channel == channel)
        {
            return self.queued.remove(index).unwrap();
        }
        loop {
            let frame = self.read().unwrap();
            if frame.channel == channel {
                return frame;
            }
            self.queued.push_back(frame);
        }
    }

    fn attach(&mut self, id: &Value) -> u32 {
        channel_id(&self.call("attach", json!({"id": id, "cols": 80, "rows": 24})))
    }

    fn credit(&mut self, channel: u32, bytes: usize) {
        self.send(
            channel,
            Kind::Credit,
            u32::try_from(bytes).unwrap().to_le_bytes().to_vec(),
        );
    }

    fn output(&mut self, channel: u32, marker: &[u8]) -> Vec<u8> {
        let mut output = Vec::new();
        while !output.windows(marker.len()).any(|bytes| bytes == marker) {
            let frame = self.channel(channel);
            assert_eq!(
                frame.kind,
                Kind::Data,
                "unexpected stream end: {:?}",
                frame.payload
            );
            self.credit(channel, frame.payload.len());
            output.extend(frame.payload);
        }
        output
    }

    fn event(&mut self, channel: u32) -> Value {
        let frame = self.channel(channel);
        assert_eq!(frame.kind, Kind::Data);
        assert!(frame.payload.ends_with(b"\n"));
        self.credit(channel, frame.payload.len());
        serde_json::from_slice(&frame.payload).unwrap()
    }
}

#[test]
fn malformed_rpc_recovers_and_hello_is_idempotent() {
    let mut daemon = Daemon::new();
    let mut client = daemon.connect();
    client.send(0, Kind::Close, Vec::new());
    for (payload, id) in [(b"{".as_slice(), 0), (br#"{"id":41,"method":false}"#, 41)] {
        client.send(0, Kind::Data, payload.to_vec());
        let frame = client.channel(0);
        let response: Response = serde_json::from_slice(&frame.payload).unwrap();
        assert_eq!(response.id, id);
        assert_eq!(
            response.result,
            Err(RpcError {
                data: None,
                code: -32700,
                message: "parse_error".into()
            })
        );
    }
    let greeting = client.hello(PROTOCOL).unwrap();
    assert_eq!(client.hello(PROTOCOL).unwrap(), greeting);
    assert_eq!(client.call("ls", json!({})), json!({"terms": []}));
}

#[test]
fn channel_limit_recovers_after_detach() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let mut ids = Vec::new();
    for _ in 0..64 {
        ids.push(channel_id(&client.call("events.subscribe", json!({}))));
    }
    let error = client.request("events.subscribe", json!({})).unwrap_err();
    assert_eq!((error.code, error.message.as_str()), (-32005, "too_many"));
    client.send(ids.remove(0), Kind::Close, Vec::new());
    assert!(!ids.contains(&channel_id(&client.call("events.subscribe", json!({})))));
}

fn flood(daemon: &Daemon, client: &mut Client) -> u32 {
    const BLOCK: usize = 8192;
    let blocks = (MAX_PENDING + WINDOW) / BLOCK + 1;
    let script = format!(
        "stty -echo; echo ready; read -r line; dd if=/dev/zero bs={BLOCK} count={blocks} 2>/dev/null && : > flood-done; read -r line"
    );
    let id = daemon.run(client, &script);
    let channel = client.attach(&id);
    let _ready = client.output(channel, b"ready");
    client.send(channel, Kind::Data, b"go\n".to_vec());
    let marker = daemon.home.join("flood-done");
    wait_for(|| marker.exists());
    channel
}

#[test]
fn paused_reader_only_lags_its_channel() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(client.event(events)["type"], "snapshot");
    let channel = flood(&daemon, &mut client);
    assert_eq!(
        client.call("daemon.info", json!({}))["build_id"],
        "rpc-test"
    );
    loop {
        let frame = client.channel(channel);
        if frame.kind == Kind::Close {
            assert_eq!(
                serde_json::from_slice::<Value>(&frame.payload).unwrap(),
                json!({"reason": "lagged"})
            );
            break;
        }
    }
    assert_eq!(client.event(events)["type"], "created");
}

#[test]
fn client_writing_while_not_reading_does_not_deadlock() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let _channel = flood(&daemon, &mut client);
    let padding = "x".repeat(4096);
    for _ in 0..128 {
        let _id = client.queue_request("daemon.info", json!({"unused": padding}));
    }
    for _ in 0..128 {
        let reply: Response = serde_json::from_slice(&client.channel(0).payload).unwrap();
        assert_eq!(reply.result.unwrap()["build_id"], "rpc-test");
    }
}

#[track_caller]
fn wait_for(condition: impl FnMut() -> bool) {
    wait_for_within(TIMEOUT, condition);
}

#[track_caller]
fn wait_for_within(timeout: Duration, mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + timeout;
    while !condition() {
        assert!(Instant::now() < deadline, "condition did not become true");
        thread::sleep(Duration::from_millis(10));
    }
}

struct MockLink(UnixStream, holder::Reader);

impl MockLink {
    fn accept(listener: &UnixListener) -> Self {
        let (stream, _) = listener.accept().unwrap();
        stream.set_read_timeout(Some(TIMEOUT)).unwrap();
        let mut link = Self(stream, holder::Reader::new());
        assert!(matches!(link.receive(), Msg::Hello(_)));
        link
    }

    fn receive(&mut self) -> Msg {
        let mut bytes = [0; 4096];
        loop {
            if let Some(msg) = self.1.next().unwrap() {
                return msg;
            }
            let count = self.0.read(&mut bytes).unwrap();
            assert_ne!(count, 0);
            self.1.push(bytes.get(..count).unwrap());
        }
    }

    fn send(&mut self, msg: &Msg) {
        self.0.write_all(&holder::encode(msg).unwrap()).unwrap();
    }

    fn welcome(&mut self, terms: Vec<HeldTerm>) {
        self.send(&Msg::Welcome(HolderWelcome {
            version: holder::VERSION,
            build_id: "rpc-test".into(),
            pid: process::id(),
            draining: false,
            input_receipts: false,
            terms,
        }));
    }

    fn next_spawn(&mut self) -> u32 {
        loop {
            if let Msg::Spawn(req) = self.receive() {
                return req.term;
            }
        }
    }

    fn started(&mut self, term: u32) {
        self.send(&Msg::Spawned {
            term,
            pid: 4320 + term,
        });
    }

    fn inventory(term: u32) -> HeldTerm {
        HeldTerm {
            term,
            pid: 4320 + term,
            cols: 80,
            rows: 1,
            offset: 0,
            exited: false,
        }
    }

    fn wait_for_controls(&mut self, term: u32) {
        let mut count = false;
        let mut resized = false;
        while !count || !resized {
            let message = self.receive();
            assert!(
                !matches!(message, Msg::Input { .. }),
                "unavailable input was replayed"
            );
            match message {
                Msg::Viewers { term: id, count: 1 } if id == term => count = true,
                Msg::Resize {
                    term: id,
                    cols: 79,
                    rows: 1,
                } if id == term => resized = true,
                _ => {}
            }
        }
    }
}

#[test]
fn attach_during_holder_reconnect_waits_for_adoption() {
    let mut daemon = Daemon::stopped();
    fs::create_dir_all(&daemon.paths.holders_dir).unwrap();
    let path = daemon.paths.holders_dir.join("mock.sock");
    let listener = UnixListener::bind(&path).unwrap();
    let (cut, disconnect) = mpsc::channel();
    let (resume, replay) = mpsc::channel();
    let (controls, restored) = mpsc::channel();
    let worker = thread::spawn(move || {
        let mut first = MockLink::accept(&listener);
        first.welcome(Vec::new());
        let term = first.next_spawn();
        first.started(term);
        first.send(&Msg::Output {
            term,
            offset: 0,
            bytes: b"before".to_vec(),
        });
        let other = first.next_spawn();
        first.started(other);
        disconnect.recv_timeout(TIMEOUT).unwrap();
        drop(first);
        let mut second = MockLink::accept(&listener);
        second.welcome(vec![MockLink::inventory(term), MockLink::inventory(other)]);
        replay.recv_timeout(TIMEOUT).unwrap();
        second.send(&Msg::Tail {
            term,
            offset: 0,
            bytes: b"beforeafter".to_vec(),
        });
        second.send(&Msg::Tail {
            term: other,
            offset: 9000,
            bytes: b"retained".to_vec(),
        });
        second.wait_for_controls(term);
        controls.send(()).unwrap();
        while second.receive() != Msg::Goodbye {}
        fs::remove_file(path).unwrap();
    });
    daemon.start("rpc-test");
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "exit 99");
    let other = daemon.run(&mut client, "exit 99");
    let first = channel_id(&client.call("attach", json!({"id": id, "cols": 80, "rows": 1})));
    let _before = client.output(first, b"before");
    cut.send(()).unwrap();
    wait_for(|| client.call("ls", json!({}))["terms"][0]["state"] == "unreachable");
    client.send(first, Kind::Data, b"drop".to_vec());
    client.send(
        first,
        Kind::Resize,
        [79_u16.to_le_bytes(), 1_u16.to_le_bytes()].concat(),
    );
    let _barrier = client.call("daemon.info", json!({}));
    let mut attaching = daemon.client();
    let (done, attached) = mpsc::channel();
    let attach = thread::spawn(move || {
        let response = attaching.call("attach", json!({"id": other, "cols": 80, "rows": 1}));
        done.send(response).unwrap();
    });
    let early = attached.recv_timeout(Duration::from_millis(350));
    resume.send(()).unwrap();
    assert_eq!(early, Err(mpsc::RecvTimeoutError::Timeout));
    let attach_result = attached.recv_timeout(TIMEOUT).unwrap();
    assert_ne!(channel_id(&attach_result), 0);
    assert_eq!(attach_result["tail_start"], 9000);
    assert_eq!(attach_result["lost"], true);
    restored.recv_timeout(TIMEOUT).unwrap();
    let _after = client.output(first, b"after");
    attach.join().unwrap();
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();
    worker.join().unwrap();
}

#[test]
fn pending_run_does_not_block_terminal_output_or_credit() {
    let mut daemon = Daemon::stopped();
    fs::create_dir_all(&daemon.paths.holders_dir).unwrap();
    let path = daemon.paths.holders_dir.join("mock.sock");
    let listener = UnixListener::bind(&path).unwrap();
    let (resume, wait) = mpsc::channel();
    let mock = thread::spawn(move || {
        let mut link = MockLink::accept(&listener);
        link.welcome(Vec::new());
        let first = link.next_spawn();
        link.started(first);
        let second = link.next_spawn();
        let mut bytes = vec![b'x'; WINDOW + 16];
        bytes.extend_from_slice(b"live");
        link.send(&Msg::Output {
            term: first,
            offset: 0,
            bytes,
        });
        wait.recv_timeout(TIMEOUT).unwrap();
        link.started(second);
        while link.receive() != Msg::Goodbye {}
        fs::remove_file(path).unwrap();
    });
    daemon.start("rpc-test");
    let mut client = daemon.client();
    let first = daemon.run(&mut client, "exit 99");
    let channel = client.attach(&first);
    let id = client.queue_request("run", daemon.run_params("exit 99"));
    let output = client.output(channel, b"live");
    assert_eq!(output.len(), WINDOW + 20);
    resume.send(()).unwrap();
    let response: Response = serde_json::from_slice(&client.channel(0).payload).unwrap();
    assert_eq!(response.id, id);
    assert!(response.result.is_ok());
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();
    mock.join().unwrap();
}

#[test]
fn second_signal_forces_exit_during_shutdown() {
    let mut daemon = Daemon::stopped();
    fs::create_dir_all(&daemon.paths.holders_dir).unwrap();
    let path = daemon.paths.holders_dir.join("mock.sock");
    let listener = UnixListener::bind(&path).unwrap();
    daemon.start("rpc-test");
    let _holder = MockLink::accept(&listener);
    daemon.sigterm();
    thread::sleep(Duration::from_millis(100));
    daemon.signal("-INT");
    let started = Instant::now();
    wait_for(|| daemon.child.as_mut().unwrap().try_wait().unwrap().is_some());
    assert!(started.elapsed() < Duration::from_secs(2));
    assert_eq!(
        daemon.child.take().unwrap().wait().unwrap().code(),
        Some(130)
    );
    fs::remove_file(path).unwrap();
}

fn channel_id(result: &Value) -> u32 {
    u32::try_from(result["channel"].as_u64().unwrap()).unwrap()
}

#[test]
fn run_ls_send_roundtrip() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        "stty -echo; echo ready; read -r line; printf '<%s>' \"$line\"; exit 7",
    );
    let terms = client.call("ls", json!({}));
    assert_eq!(terms["terms"][0]["id"], id);
    assert_eq!(terms["terms"][0]["state"], "running");
    let error = client.request("rm", json!({"id": id})).unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32002, "terminal_active")
    );
    let channel = client.attach(&id);
    let _output = client.output(channel, b"ready");
    assert_eq!(
        client.call("send", json!({"id": id, "bytes_b64": "aGVsbG8K"})),
        json!({})
    );
    let _output = client.output(channel, b"<hello>");
    assert_eq!(client.channel(channel).kind, Kind::Close);
    let terms = client.call("ls", json!({}));
    assert_eq!(terms["terms"][0]["state"], "exited");
    assert_eq!(terms["terms"][0]["exit_code"], 7);
    assert_eq!(client.call("rm", json!({"id": id})), json!({}));
    let error = client
        .request("send", json!({"id": id, "bytes_b64": ""}))
        .unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32001, "unknown_terminal")
    );
}

#[test]
fn attach_replays_tail_then_live_without_gap() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        r#"stty -echo; printf HEAD; read -r line
        i=0
        while [ "$i" -lt 2000 ]; do
            if [ "$i" -eq 1000 ]; then printf MID; read -r line; fi
            printf '%04d' "$i"; i=$((i+1))
        done
        printf END"#,
    );
    let first = client.attach(&id);
    let _output = client.output(first, b"HEAD");
    client.send(first, Kind::Data, b"go\n".to_vec());
    let attach = client.call("attach", json!({"id": id, "cols": 80, "rows": 24}));
    assert_eq!(attach["tail_start"], 0);
    assert_eq!(attach["lost"], false);
    let second = channel_id(&attach);
    let mut actual = client.output(second, b"MID");
    client.send(second, Kind::Data, b"go\n".to_vec());
    actual.extend(client.output(second, b"END"));
    let mut expected = b"HEAD".to_vec();
    for number in 0..2000 {
        if number == 1000 {
            expected.extend(b"MID");
        }
        expected.extend(format!("{number:04}").bytes());
    }
    expected.extend(b"END");
    assert_eq!(actual, expected);
    assert_eq!(client.channel(second).kind, Kind::Close);
}

#[test]
fn attach_nudges_resize_after_replay() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        "stty -echo; read -r arm; trap 'echo WINCH' WINCH; echo armed; while read -r line; do :; done",
    );
    let first = client.attach(&id);
    client.send(first, Kind::Data, b"arm\n".to_vec());
    let _output = client.output(first, b"armed");
    let second = client.attach(&id);
    let output = client.output(second, b"WINCH");
    assert!(output.windows(7).any(|bytes| bytes == b"armed\r\n"));
    client.send(
        second,
        Kind::Resize,
        [90_u16.to_le_bytes(), 30_u16.to_le_bytes()].concat(),
    );
    let terms = client.call("ls", json!({}));
    assert_eq!(terms["terms"][0]["cols"], 90);
    assert_eq!(terms["terms"][0]["rows"], 30);
}

#[test]
fn attach_acks_done_to_idle() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let _result = client.call("status.report", json!({"id": id, "body": "state=done"}));
    assert_eq!(
        client.call("status", json!({"id": id})),
        json!({"terms": [[id, "done", 1]]})
    );
    let _channel = client.attach(&id);
    assert_eq!(
        client.call("status", json!({"id": id})),
        json!({"terms": [[id, "idle", 1]]})
    );
}

#[test]
fn status_report_rpc_updates_book() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    for (seq, status) in ["working", "blocked", "done"].into_iter().enumerate() {
        assert_eq!(
            client.call(
                "status.report",
                json!({"id": id, "body": format!("state={status}")})
            ),
            json!({})
        );
        assert_eq!(
            client.call("status", json!({})),
            json!({"terms": [[id, status, seq + 1]]})
        );
    }
    let _stale = client.call("ack", json!({"id": id, "seq": 2}));
    assert_eq!(client.call("status", json!({}))["terms"][0][1], "done");
    let _ack = client.call("ack", json!({"id": id, "seq": 3}));
    assert_eq!(client.call("status", json!({}))["terms"][0][1], "idle");
}

#[test]
fn events_arrive_in_order_after_snapshot() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let _power = client.call("power.set_mode", json!({"mode": "off"}));
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(
        client.event(events),
        json!({"type": "snapshot", "terms": []})
    );
    let id = daemon.run(&mut client, "read -r line");
    assert_eq!(client.event(events), json!({"type": "created", "id": id}));
    let _reported = client.call("status.report", json!({"id": id, "body": "state=working"}));
    assert_eq!(
        client.event(events),
        json!({"type": "status", "id": id, "status": "working", "seq": 1})
    );
    let _killed = client.call("kill", json!({"id": id}));
    assert_eq!(client.event(events)["status"], Value::Null);
    let exited = client.event(events);
    assert_eq!(exited["type"], "exited");
    assert_eq!(exited["id"], id);
    assert_eq!(exited["exit_signal"], 15);
    let _stop = client.call("daemon.stop", json!({}));
    daemon.wait();
}

#[test]
fn slow_subscriber_gets_missed_and_snapshot() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(client.event(events)["terms"][0]["id"], id);
    for i in 0..6500 {
        let body = if i % 2 == 0 {
            "state=working"
        } else {
            "state=blocked"
        };
        let _reported = client.call("status.report", json!({"id": id, "body": body}));
    }
    client.credit(events, WINDOW);
    while client.event(events)["type"] != "missed" {}
    let snapshot = client.event(events);
    assert_eq!(snapshot["type"], "snapshot");
    assert_eq!(snapshot["terms"][0]["id"], id);
    let _reported = client.call("status.report", json!({"id": id, "body": "state=done"}));
    loop {
        let event = client.event(events);
        if event["status"] == "done" {
            assert_eq!(event["seq"], 6501);
            break;
        }
    }
}

#[test]
fn viewer_count_sent_to_holder() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        r#"stty -echo -icanon min 1 time 0; echo ready
        while read -r ask; do
            printf '\033[6n'
            reply=$(dd bs=1 count=6 2>/dev/null)
            if [ "$reply" = "$(printf '\033[1;1R')" ]; then
                echo HOLDER; : > holder-replied
            elif [ "$reply" = viewer ]; then echo CLIENT; fi
        done"#,
    );
    let first = client.attach(&id);
    let second = client.attach(&id);
    let _output = client.output(first, b"ready");
    client.send(first, Kind::Close, Vec::new());
    client.send(second, Kind::Data, b"ask\n".to_vec());
    let _output = client.output(second, b"\x1b[6n");
    client.send(second, Kind::Data, b"viewer".to_vec());
    let _output = client.output(second, b"CLIENT");
    client.send(second, Kind::Close, Vec::new());
    let _sent = client.call("send", json!({"id": id, "bytes_b64": "YXNrCg=="}));
    let deadline = Instant::now() + TIMEOUT;
    while !daemon.home.join("holder-replied").exists() {
        assert!(
            Instant::now() < deadline,
            "detached query did not receive a holder reply"
        );
        thread::sleep(Duration::from_millis(10));
    }
    let third = client.attach(&id);
    let _output = client.output(third, b"HOLDER");
}

#[test]
fn protocol_mismatch_rejected() {
    let mut daemon = Daemon::new();
    let mut client = daemon.connect();
    let error = client.hello(PROTOCOL + 1).unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32000, "protocol_mismatch")
    );
    assert!(client.read().is_none());
    assert_eq!(daemon.client().call("ls", json!({})), json!({"terms": []}));
}

#[test]
fn daemon_info_and_stop_work_before_hello() {
    let mut daemon = Daemon::new();
    let mut incompatible = daemon.connect();
    assert!(incompatible.hello(PROTOCOL + 1).is_err());
    assert!(incompatible.read().is_none());

    let mut client = daemon.connect();
    assert_eq!(
        client.call("daemon.info", json!({})),
        json!({
            "protocol": PROTOCOL,
            "build_id": "rpc-test",
            "pid": daemon.child.as_ref().unwrap().id(),
            "generation": 1,
            "holders": []
        })
    );
    assert_eq!(client.call("daemon.stop", json!({})), json!({}));
    daemon.wait();
}

#[test]
fn other_methods_still_require_hello() {
    let mut daemon = Daemon::new();
    let mut client = daemon.connect();
    let error = client.request("ls", json!({})).unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32000, "hello_required")
    );
    assert_eq!(client.call("daemon.info", json!({}))["protocol"], PROTOCOL);
    let error = client.request("daemon.memory", json!({})).unwrap_err();
    assert_eq!(
        (error.code, error.message.as_str()),
        (-32000, "hello_required")
    );
    let _hello = client.hello(PROTOCOL).unwrap();
    assert_eq!(client.call("ls", json!({})), json!({"terms": []}));
}

#[test]
fn lagged_viewer_is_closed_others_unaffected() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let fast_id = daemon.run(
        &mut client,
        "stty -echo; read -r line; printf '<%s>' \"$line\"",
    );
    let fast = client.attach(&fast_id);
    let slow_id = daemon.run(
        &mut client,
        "stty -echo; read -r line; dd if=/dev/zero bs=8192 count=700 2>/dev/null; read -r line",
    );
    let slow = client.attach(&slow_id);
    client.send(slow, Kind::Data, b"go\n".to_vec());
    let mut received = 0;
    loop {
        let frame = client.channel(slow);
        if frame.kind == Kind::Close {
            assert_eq!(
                serde_json::from_slice::<Value>(&frame.payload).unwrap(),
                json!({"reason": "lagged"})
            );
            break;
        }
        assert_eq!(frame.kind, Kind::Data);
        received += frame.payload.len();
        assert!(received <= WINDOW);
    }
    assert_eq!(received, WINDOW);
    client.send(fast, Kind::Data, b"alive\n".to_vec());
    let _output = client.output(fast, b"<alive>");
    assert_eq!(
        client.call("daemon.info", json!({}))["build_id"],
        "rpc-test"
    );
    let replay = client.call("attach", json!({"id": slow_id, "cols": 80, "rows": 24}));
    assert_eq!(replay["lost"], true);
    assert!(replay["tail_start"].as_u64().unwrap() > 0);
}

#[test]
fn opted_in_viewer_recovers_on_the_same_channel() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let flood_bytes = MAX_PENDING + 2 * WINDOW;
    let id = daemon.run(
        &mut client,
        &format!(
            "stty -echo; read -r line; head -c {flood_bytes} /dev/zero; printf '\\nRECOVERY-MARKER\\n'; : > flood-ready; read -r line; printf 'LIVE-MARKER\\n'"
        ),
    );
    let channel = channel_id(&client.call(
        "attach",
        json!({"id": id, "cols": 80, "rows": 24, "recover": true}),
    ));
    client.send(channel, Kind::Data, b"go\n".to_vec());
    let deadline = Instant::now() + 2 * TIMEOUT;
    let ready = daemon.home.join("flood-ready");
    while !ready.is_file() {
        assert!(
            Instant::now() < deadline,
            "terminal did not finish flooding"
        );
        thread::sleep(Duration::from_millis(20));
    }
    loop {
        let result = client.call(
            "term.read",
            json!({"id": id, "cursor": flood_bytes - 16, "limit": 4}),
        );
        if result.to_string().contains("RECOVERY-MARKER") {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "daemon did not receive the flood"
        );
        thread::sleep(Duration::from_millis(20));
    }
    let mut received = 0;
    let frame = loop {
        let frame = client.channel(channel);
        if frame.kind != Kind::Data {
            break frame;
        }
        received += frame.payload.len();
        if received >= WINDOW - RECOVERY_BYTES {
            client.credit(channel, received);
            received = 0;
        }
    };
    assert_eq!(frame.kind, Kind::Recovery, "recovery closed the attachment");
    assert_eq!(frame.payload.len(), RECOVERY_BYTES);

    client.send(channel, Kind::Data, b"resume\n".to_vec());
    let output = client.output(channel, b"LIVE-MARKER");
    drop(client.call("daemon.stop", json!({})));
    daemon.wait();
    assert!(output.windows(15).any(|bytes| bytes == b"RECOVERY-MARKER"));
}

#[test]
fn terminal_archive_survives_holder_and_core_exit_until_removal() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "printf 'ARCHIVED-OUTPUT\\n'");
    let exit = client.call("term.wait", json!({"id": id, "for": "exit"}));
    assert_eq!(exit["satisfied"], true);
    let deadline = Instant::now() + TIMEOUT;
    while !client.call("daemon.info", json!({}))["holders"]
        .as_array()
        .unwrap()
        .is_empty()
    {
        assert!(Instant::now() < deadline, "holder did not retire");
        thread::sleep(Duration::from_millis(20));
    }
    drop(client.call("daemon.stop", json!({})));
    daemon.wait();
    daemon.start("rpc-test");
    let mut client = daemon.client();
    let restored = client.call("term.read", json!({"id": id, "cursor": 0}));
    drop(client.call("rm", json!({"id": id})));
    drop(client.call("daemon.stop", json!({})));
    daemon.wait();

    assert_eq!(restored["lines"], json!(["ARCHIVED-OUTPUT"]));
    let archive = daemon.home.join("terminal-output");
    assert!(
        !archive
            .join(format!("{}-{id}.log", daemon.session))
            .exists()
    );
}

#[test]
fn archive_recovers_output_after_a_running_holder_is_terminated() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        "stty -echo; printf 'BEFORE-HOLDER-EXIT\\n'; exec /bin/cat",
    );
    let channel = client.attach(&id);
    let _ready = client.output(channel, b"BEFORE-HOLDER-EXIT");
    let reported = client.call("daemon.info", json!({}))["holders"][0]["pid"]
        .as_u64()
        .unwrap()
        .to_string();
    drop(client.call("daemon.stop", json!({})));
    daemon.wait();
    terminate_fixture_holder(&daemon, &reported);

    daemon.start("rpc-test");
    let mut client = daemon.client();
    let restored = client.call("term.read", json!({"id": id, "cursor": 0}));
    drop(client.call("rm", json!({"id": id})));
    drop(client.call("daemon.stop", json!({})));
    daemon.wait();
    assert_eq!(restored["lines"], json!(["BEFORE-HOLDER-EXIT"]));
}

fn terminate_fixture_holder(daemon: &Daemon, pid: &str) {
    let process = Command::new("/bin/ps")
        .args(["-ww", "-p", pid, "-o", "user=", "-o", "command="])
        .output()
        .unwrap();
    let full = String::from_utf8(process.stdout).unwrap();
    let (owner, command) = full.trim().split_once(char::is_whitespace).unwrap();
    let user = Command::new("/usr/bin/id").arg("-un").output().unwrap();
    assert_eq!(owner, String::from_utf8(user.stdout).unwrap().trim());
    let prefix = format!("{} hold --socket ", env!("CARGO_BIN_EXE_krill-daemon"));
    let socket = Path::new(command.trim_start().strip_prefix(&prefix).unwrap());
    assert_eq!(socket.parent(), Some(daemon.paths.holders_dir.as_path()));
    drop(UnixStream::connect(socket).unwrap());
    assert!(
        Command::new("/bin/kill")
            .args(["-TERM", pid])
            .status()
            .unwrap()
            .success()
    );

    let deadline = Instant::now() + TIMEOUT;
    while UnixStream::connect(socket).is_ok() {
        assert!(
            Instant::now() < deadline,
            "holder socket remained live after SIGTERM"
        );
        thread::sleep(Duration::from_millis(20));
    }
}

#[test]
fn confirmed_input_reports_partial_write_and_closed_terminal() {
    use base64::{Engine, engine::general_purpose::STANDARD};

    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(&mut client, "stty raw -echo; printf READY; sleep 10");
    let channel = client.attach(&id);
    let _ready = client.output(channel, b"READY");
    let input = vec![b'x'; 128 * 1024];
    let method = krill_protocol::api::SEND_CONFIRMED;
    let params = json!({"id": id, "bytes_b64": STANDARD.encode(&input)});
    let error = client.request(method, params).unwrap_err();
    let written = error.data.unwrap()["written"].as_u64().unwrap();
    assert_eq!(error.message, "terminal_input_write_failed");
    assert!((1..input.len() as u64).contains(&written));

    drop(client.call("kill", json!({"id": id, "signal": 15})));
    let exit = client.call("term.wait", json!({"id": id, "for": "exit"}));
    assert_eq!(exit["satisfied"], true);
    let closed = client
        .request(method, json!({"id": id, "bytes_b64": "Aw=="}))
        .unwrap_err();
    assert_eq!(closed.message, "terminal_input_closed");
    drop(client.call("daemon.stop", json!({})));
    daemon.wait();
}

#[test]
fn sigterm_shuts_down_and_terminals_survive() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let events = channel_id(&client.call("events.subscribe", json!({})));
    assert_eq!(client.event(events)["type"], "snapshot");
    let id = daemon.run(
        &mut client,
        "stty -echo; printf '\\033]7501;state=working\\007'; echo ready; read -r line; printf '<%s>' \"$line\"",
    );
    assert_eq!(client.event(events)["type"], "created");
    assert_eq!(client.event(events)["status"], "working");
    let channel = client.attach(&id);
    let _output = client.output(channel, b"ready");
    let _reported = client.call("status.report", json!({"id": id, "body": "state=done"}));
    let first = client.call("daemon.info", json!({}));
    assert_eq!(first["pid"], daemon.child.as_ref().unwrap().id());
    daemon.sigterm();
    daemon.wait();
    assert!(!daemon.paths.core_sock.exists());
    daemon.start("replacement");
    let mut client = daemon.client();
    let info = client.call("daemon.info", json!({}));
    assert_eq!(
        info["generation"].as_u64().unwrap(),
        first["generation"].as_u64().unwrap() + 1
    );
    assert_eq!(info["holders"][0]["pid"], first["holders"][0]["pid"]);
    assert_eq!(info["holders"][0]["build_id"], "rpc-test");
    assert_eq!(info["holders"][0]["terms"], 1);
    assert_eq!(
        client.call("status", json!({"id": id})),
        json!({"terms": [[id, "done", 2]]})
    );
    let channel = client.attach(&id);
    client.send(channel, Kind::Data, b"adopted\n".to_vec());
    let _output = client.output(channel, b"<adopted>");
}

#[test]
fn sigterm_interrupts_lock_wait_without_unlinking_socket() {
    let mut daemon = Daemon::stopped();
    fs::create_dir_all(&daemon.paths.root).unwrap();
    let lock = CoreLock::acquire(&daemon.paths.core_lock, Some(Duration::ZERO)).unwrap();
    drop(UnixListener::bind(&daemon.paths.core_sock).unwrap());
    daemon.start("waiting");
    let deadline = Instant::now() + TIMEOUT;
    while !daemon.paths.holders_dir.exists() {
        assert!(Instant::now() < deadline);
        thread::sleep(Duration::from_millis(10));
    }
    daemon.sigterm();
    daemon.wait();
    assert!(daemon.paths.core_sock.exists());
    drop(lock);
    daemon.start("replacement");
    let _client = daemon.client();
    daemon.signal("-INT");
    daemon.wait();
    assert!(!daemon.paths.core_sock.exists());
}

#[test]
fn daemon_stop_rpc() {
    let mut daemon = Daemon::new();
    let mut client = daemon.connect();
    let hello = client.hello(PROTOCOL).unwrap();
    assert_eq!(hello["build_id"], "rpc-test");
    for method in [
        "run",
        "ls",
        "send",
        "kill",
        "rm",
        "attach",
        "status",
        "ack",
        "status.report",
        "events.subscribe",
        "daemon.info",
        "daemon.stop",
    ] {
        assert!(
            hello["methods"]
                .as_array()
                .unwrap()
                .contains(&json!(method))
        );
    }
    assert_eq!(
        fs::metadata(&daemon.paths.core_sock)
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o600
    );
    assert_eq!(client.call("daemon.stop", json!({})), json!({}));
    daemon.wait();
    assert!(!daemon.paths.core_sock.exists());
}

#[test]
fn terminal_read_continues_from_raw_byte_cursor() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        "printf '\\033[31malpha\\033[0m\\nbeta\\npartial'",
    );
    let channel = client.attach(&id);
    let _output = client.output(channel, b"partial");
    let first = client.call("term.read", json!({"id": id, "cursor": 0, "limit": 1}));
    assert_eq!(first["source"], "stream");
    assert_eq!(first["lines"], json!(["alpha"]));
    assert_eq!(first["limited"], true);
    assert_eq!(first["truncated"], false);
    let second = client.call(
        "term.read",
        json!({"id": id, "cursor": first["next_cursor"]}),
    );
    assert_eq!(second["lines"], json!(["beta"]));
    assert_eq!(second["limited"], false);
    let third = client.call(
        "term.read",
        json!({"id": id, "cursor": second["next_cursor"]}),
    );
    assert_eq!(third["lines"], json!([]));
    assert_eq!(third["next_cursor"], second["next_cursor"]);
}

#[test]
fn daemon_stop_wakes_terminal_waiters() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let mut waiter = daemon.client();
    let id = daemon.run(&mut client, "read -r line");
    let _request_id = waiter.queue_request("term.wait", json!({"id": id, "for": "exit"}));
    let _stopped = client.call("daemon.stop", json!({}));
    let deadline = Instant::now() + Duration::from_secs(3);
    loop {
        if daemon.child.as_mut().unwrap().try_wait().unwrap().is_some() {
            break;
        }
        assert!(
            Instant::now() < deadline,
            "daemon stopped accepting connections but a worker did not exit"
        );
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn cursorless_read_returns_latest_lines() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        r"stty -echo; printf 'alpha\nbeta\ngamma\npartial'; read -r line; printf ' done\n'",
    );
    let channel = client.attach(&id);
    let _output = client.output(channel, b"partial");
    let latest = client.call("term.read", json!({"id": id, "limit": 2}));
    assert_eq!(latest["source"], "screen");
    assert_eq!(latest["lines"], json!(["gamma", "partial"]));
    assert_eq!(latest["limited"], true);
    assert_eq!(latest["next_cursor"], "alpha\r\nbeta\r\ngamma\r\n".len());

    let _sent = client.call("send", json!({"id": id, "bytes_b64": "Cg=="}));
    let _output = client.output(channel, b" done");
    let resumed = client.call(
        "term.read",
        json!({"id": id, "cursor": latest["next_cursor"]}),
    );
    assert_eq!(resumed["lines"], json!(["partial done"]));
    assert_eq!(resumed["source"], "stream");
    assert_eq!(resumed["limited"], false);
}

#[test]
fn cursorless_read_renders_positioned_alt_screen_without_newlines() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let id = daemon.run(
        &mut client,
        r"stty -echo; printf '\033[?1049h\033[?2026h\033[1;1HCodex\033[3;4Hready\033[?2026lEND'; read -r line",
    );
    let channel = client.attach(&id);
    let _output = client.output(channel, b"END");
    let page = client.call("term.read", json!({"id": id}));
    assert_eq!(page["source"], "screen");
    assert_eq!(page["lines"], json!(["Codex", "", "   readyEND"]));
    let stream = client.call("term.read", json!({"id": id, "cursor": 0}));
    assert_eq!(stream["source"], "stream");
    assert_eq!(stream["lines"], json!([]));
}

#[test]
fn run_environment_defaults_to_daemon_home_and_keeps_client_term() {
    assert_run_environment(
        json!([["TERM", "client-term"]]),
        "/daemon-home|client-term|unset|ENV_END",
    );
}

#[test]
fn run_environment_preserves_client_home() {
    assert_run_environment(
        json!([["TERM", "client-term"], ["HOME", "/client-home"]]),
        "/client-home|client-term|unset|ENV_END",
    );
}

fn assert_run_environment(env: Value, expected: &str) {
    let mut daemon = Daemon::stopped();
    daemon.start_configured("rpc-test", |command, _| {
        let _ = command
            .env("HOME", "/daemon-home")
            .env("TERM", "daemon-term")
            .env("KRILL_TEST_UNRELATED", "daemon-only");
    });
    let mut client = daemon.client();
    let mut params = daemon.run_params(
        r#"printf '%s|%s|%s|ENV_END\n' "$HOME" "$TERM" "${KRILL_TEST_UNRELATED-unset}""#,
    );
    *params.get_mut("env").unwrap() = env;
    let result = client.call("run", params);
    let id = result.get("id").unwrap();
    let channel = client.attach(id);
    let _output = client.output(channel, b"ENV_END");
    let read = client.call("term.read", json!({"id": id}));
    assert_eq!(read.get("lines").unwrap(), &json!([expected]));
}

#[test]
fn run_receipt_prevents_duplicate_terminals_across_connections_and_restart() {
    let mut daemon = Daemon::new();
    let mut first = daemon.client();
    let mut second = daemon.client();
    let mut params = daemon.run_params("exec /bin/cat");
    params["request_id"] = json!("test-run-once");
    let first_id = first.queue_request("run", params.clone());
    let second_id = second.queue_request("run", params.clone());
    let response_a: Response = serde_json::from_slice(&first.channel(0).payload).unwrap();
    let response_b: Response = serde_json::from_slice(&second.channel(0).payload).unwrap();
    assert_eq!((response_a.id, response_b.id), (first_id, second_id));
    let result = response_a.result.unwrap();
    assert_eq!(response_b.result.unwrap(), result);
    let _stop = first.call("daemon.stop", json!({}));
    daemon.wait();

    daemon.start("rpc-test");
    let mut client = daemon.client();
    assert_eq!(client.call("run", params.clone()), result);
    params["label"] = json!("different");
    let conflict = client.request("run", params).unwrap_err();
    assert_eq!(conflict.message, krill_protocol::errors::REQUEST_CONFLICT);
    let terms = client.call("ls", json!({}));
    assert_eq!(terms["terms"].as_array().unwrap().len(), 1);
}

#[test]
fn failed_receipt_completion_reports_unconfirmed_terminal() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let mut store = krill_core::store::Store::open(&daemon.paths.db()).unwrap();
    store
        .write(|tx| {
            tx.execute_batch(
                "CREATE TRIGGER reject_completion BEFORE UPDATE ON receipts
            BEGIN SELECT RAISE(FAIL, 'injected completion failure'); END;",
            )?;
            Ok(())
        })
        .unwrap();

    let mut params = daemon.run_params("exec /bin/cat");
    params["request_id"] = json!("completion-failure");
    params["reconcile_registration"] = json!(true);
    let error = client
        .request("term.run_idempotent", params.clone())
        .unwrap_err();
    assert_eq!(error.message, krill_protocol::errors::REQUEST_UNCONFIRMED);
    let terminals = client.call("ls", json!({}));
    let expected = terminals.pointer("/terms/0/id").unwrap();
    assert_eq!(
        error.data.as_ref().and_then(|data| data.get("terminal")),
        Some(expected)
    );
    let retry = client
        .request("term.run_idempotent", params.clone())
        .unwrap_err();
    assert_eq!(retry.message, krill_protocol::errors::REQUEST_UNCONFIRMED);
    assert_eq!(client.call("ls", json!({})), terminals);
    store
        .write(|tx| {
            tx.execute_batch("DROP TRIGGER reject_completion")?;
            Ok(())
        })
        .unwrap();
    assert_eq!(client.call("term.run_idempotent", params)["id"], *expected);
    assert_eq!(client.call("ls", json!({})), terminals);
}

#[test]
fn lost_spawn_ack_returns_replayable_unconfirmed_terminal() {
    let mut daemon = Daemon::stopped();
    fs::create_dir_all(&daemon.paths.holders_dir).unwrap();
    let path = daemon.paths.holders_dir.join("mock.sock");
    let listener = UnixListener::bind(&path).unwrap();
    let (spawned, await_spawn) = mpsc::channel();
    let (ack, await_ack) = mpsc::channel();
    let mock = thread::spawn(move || {
        let mut link = MockLink::accept(&listener);
        link.welcome(Vec::new());
        let id = link.next_spawn();
        spawned.send(id).unwrap();
        await_ack.recv_timeout(TIMEOUT).unwrap();
        link.started(id);
        while link.receive() != Msg::Goodbye {}
        fs::remove_file(path).unwrap();
    });
    daemon.start("rpc-test");
    let mut client = daemon.client();
    let mut params = daemon.run_params("exit 99");
    params["request_id"] = json!("lost-ack");
    let _request = client.queue_request("run", params.clone());
    let terminal = await_spawn.recv_timeout(TIMEOUT).unwrap();
    let response: Response = serde_json::from_slice(&client.channel(0).payload).unwrap();
    let error = response.result.unwrap_err();
    assert_eq!(error.message, krill_protocol::errors::REQUEST_UNCONFIRMED);
    assert_eq!(
        error.data.as_ref().and_then(|data| data.get("terminal")),
        Some(&json!(terminal))
    );
    ack.send(()).unwrap();
    assert_eq!(client.request("run", params.clone()).unwrap_err(), error);
    let deadline = Instant::now() + TIMEOUT;
    while client.call("ls", json!({})).pointer("/terms/0/state") != Some(&json!("running")) {
        assert!(
            Instant::now() < deadline,
            "late spawn acknowledgment was lost"
        );
        thread::sleep(Duration::from_millis(10));
    }
    assert_eq!(
        client
            .request("term.run_idempotent", params.clone())
            .unwrap_err(),
        error
    );
    params["reconcile_registration"] = json!(true);
    assert_eq!(client.call("term.run_idempotent", params)["id"], terminal);
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();
    mock.join().unwrap();
}
