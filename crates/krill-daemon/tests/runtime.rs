//! Daemon runtime integration tests with isolated holder processes.
#![cfg(unix)]
#![expect(
    clippy::unwrap_used,
    reason = "Integration tests fail at the operation that broke"
)]

use std::fs::{self, Permissions};
use std::io::{Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::{self, Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use krill_core::status::AgentState;
use krill_daemon::lock::CoreLock;
use krill_daemon::paths;
use krill_daemon::runtime::{RunRequest, Runtime, RuntimeEvent, TermId, TermState};
use krill_protocol::holder::{CoreHello, HeldTerm, HolderWelcome, Msg, Reader, VERSION, encode};
use krill_protocol::paths::SessionPaths;

#[path = "runtime/orchestration.rs"]
mod orchestration;

const TIMEOUT: Duration = Duration::from_secs(5);
static NEXT: AtomicUsize = AtomicUsize::new(0);

#[test]
fn spawn_sets_terminal_id_even_when_inherited() {
    let f = Fixture::new();
    let runtime = f.start("test");
    let mut request = f.request("printf '%s' \"$KRILL_TERMINAL_ID\"; exec /bin/cat");
    request
        .env
        .push(("KRILL_TERMINAL_ID".into(), "stale".into()));
    let id = runtime.spawn(request).unwrap();
    let expected = id.0.to_string();
    until(|| runtime.subscribe_output(id).unwrap().tail.bytes == expected.as_bytes());
}

struct Fixture {
    paths: SessionPaths,
    home: PathBuf,
}

impl Fixture {
    fn new() -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kd-{}-{n}", process::id()));
        fs::create_dir(&home).unwrap();
        let paths = SessionPaths::at(home.clone(), &format!("test-{n}"));
        paths::ensure(&paths).unwrap();
        Self { paths, home }
    }

    fn start(&self, build: &str) -> Runtime {
        Runtime::start_with_holder(
            self.paths.clone(),
            build.into(),
            PathBuf::from(env!("CARGO_BIN_EXE_krill-daemon")),
        )
        .unwrap()
    }

    fn request(&self, script: &str) -> RunRequest {
        RunRequest {
            argv: ["/bin/sh", "-c", script].map(str::to_owned).to_vec(),
            cwd: self.home.clone(),
            env: Vec::new(),
            label: Some("test terminal".into()),
            agent: None,
            cols: 80,
            rows: 24,
        }
    }

    fn socket(&self, name: &str) -> PathBuf {
        self.paths.holders_dir.join(format!("{name}.sock"))
    }

    fn state(&self) -> serde_json::Value {
        serde_json::from_slice(&fs::read(&self.paths.state_file).unwrap()).unwrap()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        if let Ok(entries) = fs::read_dir(&self.paths.holders_dir) {
            for entry in entries.flatten() {
                clean_holder(&entry.path());
            }
        }
        drop(fs::remove_dir_all(&self.home));
    }
}

fn clean_holder(path: &Path) {
    // Only our private socket inventory supplies cleanup targets.
    let Ok(mut stream) = UnixStream::connect(path) else {
        return;
    };
    stream.set_read_timeout(Some(TIMEOUT)).unwrap();
    let hello = Msg::Hello(CoreHello {
        version: VERSION,
        build_id: "cleanup".into(),
        generation: u64::MAX,
    });
    if stream.write_all(&encode(&hello).unwrap()).is_ok()
        && let Some(Msg::Welcome(welcome)) = receive(&mut stream, &mut Reader::new())
    {
        for term in welcome.terms {
            drop(stream.write_all(&encode(&Msg::Release { term: term.term }).unwrap()));
        }
        drop(stream.write_all(&encode(&Msg::Goodbye).unwrap()));
        let deadline = Instant::now() + TIMEOUT;
        while path.exists() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
    }
}

fn receive(stream: &mut UnixStream, reader: &mut Reader) -> Option<Msg> {
    let mut bytes = [0; 4096];
    loop {
        if let Some(msg) = reader.next().unwrap() {
            return Some(msg);
        }
        let count = stream.read(&mut bytes).ok()?;
        if count == 0 {
            return None;
        }
        reader.push(bytes.get(..count)?);
    }
}

fn send(stream: &mut UnixStream, msg: &Msg) {
    stream.write_all(&encode(msg).unwrap()).unwrap();
}

fn welcome(stream: &mut UnixStream, terms: Vec<HeldTerm>) {
    send(
        stream,
        &Msg::Welcome(HolderWelcome {
            version: VERSION,
            build_id: "test".into(),
            pid: process::id(),
            draining: false,
            input_receipts: false,
            terms,
        }),
    );
}

fn accept(listener: &UnixListener) -> (UnixStream, Reader) {
    let (mut stream, _) = listener.accept().unwrap();
    stream.set_read_timeout(Some(TIMEOUT)).unwrap();
    let mut reader = Reader::new();
    assert!(matches!(
        receive(&mut stream, &mut reader),
        Some(Msg::Hello(_))
    ));
    (stream, reader)
}

fn until(mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + TIMEOUT;
    while !condition() {
        assert!(Instant::now() < deadline, "condition timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

fn pid_exists(pid: u32) -> bool {
    Command::new("/bin/kill")
        .args(["-0", &pid.to_string()])
        .stderr(Stdio::null())
        .status()
        .unwrap()
        .success()
}

#[test]
fn second_core_waits_for_lock() {
    let fixture = Fixture::new();
    let first = fixture.start("test");
    assert!(CoreLock::acquire(&fixture.paths.core_lock, Some(Duration::ZERO)).is_err());
    let (started, result) = mpsc::channel();
    let worker = thread::spawn(move || {
        let second = fixture.start("test");
        started.send(()).unwrap();
        second.shutdown();
    });
    assert!(result.recv_timeout(Duration::from_millis(100)).is_err());
    first.shutdown();
    result.recv_timeout(TIMEOUT).unwrap();
    worker.join().unwrap();
}

#[test]
fn core_crash_adopts_terminals_same_pid() {
    let fixture = Fixture::new();
    let first = fixture.start("test");
    let id = first
        .spawn(
            fixture.request("stty -echo; printf before; read -r line; printf after; exec sleep 30"),
        )
        .unwrap();
    let before = first.list().pop().unwrap();
    until(|| first.subscribe_output(id).unwrap().tail.bytes == b"before");
    first.abort();

    let restarted = fixture.start("test");
    let adopted = restarted.list().pop().unwrap();
    assert_eq!(
        (adopted.id, adopted.pid, adopted.holder_pid),
        (id, before.pid, before.holder_pid)
    );
    let output = restarted.subscribe_output(id).unwrap();
    assert_eq!(output.tail.bytes, b"before");
    restarted.input(id, b"go\n").unwrap();
    let chunk = output.live.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(
        (chunk.start, chunk.bytes.as_slice()),
        (6, b"after".as_slice())
    );
    restarted.release(id).unwrap();
    restarted.shutdown();
}

#[test]
fn planned_restart_keeps_terminals() {
    let fixture = Fixture::new();
    let first = fixture.start("test");
    let id = first.spawn(fixture.request("exec sleep 30")).unwrap();
    let before = first.list().pop().unwrap();
    first.shutdown();
    let second = fixture.start("test");
    assert_eq!(second.list(), [before]);
    second.release(id).unwrap();
    second.shutdown();
}

#[test]
fn upgrade_rolls_new_terms_to_new_holder_and_old_drains() {
    let fixture = Fixture::new();
    let first = fixture.start("old");
    let old = first.spawn(fixture.request("exec sleep 30")).unwrap();
    let old_pid = first.holders().pop().unwrap().pid;
    let old_socket = fs::read_dir(&fixture.paths.holders_dir)
        .unwrap()
        .next()
        .unwrap()
        .unwrap()
        .path();
    first.shutdown();
    let second = fixture.start("new");
    assert!(
        second
            .holders()
            .iter()
            .any(|h| h.pid == old_pid && h.draining)
    );
    let new = second.spawn(fixture.request("exec sleep 30")).unwrap();
    assert!(
        second
            .list()
            .iter()
            .any(|term| term.id == new && term.holder_build == "new" && term.holder_pid != old_pid)
    );
    second.release(old).unwrap();
    until(|| !old_socket.exists() && !pid_exists(old_pid));
    second.release(new).unwrap();
    second.shutdown();
}

fn connect_real_holder(path: &Path) -> (UnixStream, Reader) {
    let mut stream = UnixStream::connect(path).unwrap();
    stream.set_read_timeout(Some(TIMEOUT)).unwrap();
    send(
        &mut stream,
        &Msg::Hello(CoreHello {
            version: VERSION,
            build_id: "test".into(),
            generation: 1,
        }),
    );
    (stream, Reader::new())
}

struct HolderProcess(Child);

impl Drop for HolderProcess {
    fn drop(&mut self) {
        if self.0.try_wait().unwrap().is_none() {
            drop(self.0.kill());
            drop(self.0.wait());
        }
    }
}

#[test]
fn run_after_holder_empty_exit_uses_new_holder() {
    let fixture = Fixture::new();
    let runtime = fixture.start("test");
    let events = runtime.subscribe_events();
    for expected in 1..=50 {
        let id = runtime.spawn(fixture.request("exit 0")).unwrap();
        assert_eq!(id, TermId(expected));
        assert_eq!(
            events.recv_timeout(TIMEOUT).unwrap(),
            RuntimeEvent::Created(id)
        );
        assert!(matches!(
            events.recv_timeout(TIMEOUT).unwrap(),
            RuntimeEvent::Exited(term, exit) if term == id && exit.code == Some(0)
        ));
        runtime.release(id).unwrap();
    }
    runtime.shutdown();
}

#[test]
fn sent_spawn_is_retried_when_retiring_holder_removes_socket() {
    let fixture = Fixture::new();
    let socket = fixture.socket("retiring");
    let listener = UnixListener::bind(&socket).unwrap();
    let holder = thread::spawn(move || {
        let (mut stream, mut reader) = accept(&listener);
        welcome(&mut stream, Vec::new());
        let Some(Msg::Spawn(request)) = receive(&mut stream, &mut reader) else {
            panic!("missing spawn");
        };
        assert_eq!(request.term, 1);
        send(&mut stream, &Msg::Goodbye);
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let events = runtime.subscribe_events();
    let id = runtime.spawn(fixture.request("exit 0")).unwrap();
    assert_eq!(id, TermId(1));
    assert_eq!(
        events.recv_timeout(TIMEOUT).unwrap(),
        RuntimeEvent::Created(id)
    );
    assert_ne!(runtime.list().pop().unwrap().holder_pid, process::id());
    assert_eq!(runtime.list().len(), 1);
    holder.join().unwrap();
    runtime.shutdown();
}

#[test]
fn spawn_ack_lost_does_not_duplicate() {
    let fixture = Fixture::new();
    let real_socket = fixture.home.join("real.sock");
    let mut holder = HolderProcess(
        Command::new(env!("CARGO_BIN_EXE_krill-daemon"))
            .args(["hold", "--socket"])
            .arg(&real_socket)
            .env("KRILL_HOME", &fixture.home)
            .env("KRILL_SESSION", fixture.paths.root.file_name().unwrap())
            .env("KRILL_HOLDER_BUILD_ID", "test")
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let holder_pid = holder.0.id();
    until(|| real_socket.exists());
    let proxy_socket = fixture.socket("proxy");
    let listener = UnixListener::bind(&proxy_socket).unwrap();
    let proxy = thread::spawn(move || {
        let (mut first, mut core_reader) = accept(&listener);
        let (mut real, mut holder_reader) = connect_real_holder(&real_socket);
        send(&mut first, &receive(&mut real, &mut holder_reader).unwrap());
        let request = receive(&mut first, &mut core_reader).unwrap();
        assert!(matches!(request, Msg::Spawn(_)));
        send(&mut real, &request);
        let Some(Msg::Spawned { term, pid }) = receive(&mut real, &mut holder_reader) else {
            panic!("real holder did not start the terminal");
        };
        drop(first);
        drop(real);

        let (mut second, mut core_reader) = accept(&listener);
        let (mut real, mut holder_reader) = connect_real_holder(&real_socket);
        let greeting = receive(&mut real, &mut holder_reader).unwrap();
        assert!(matches!(&greeting, Msg::Welcome(w) if w.terms.len() == 1));
        send(&mut second, &greeting);
        let tail = receive(&mut real, &mut holder_reader).unwrap();
        assert!(matches!(tail, Msg::Tail { .. }));
        send(&mut second, &tail);
        assert_eq!(
            receive(&mut second, &mut core_reader),
            Some(Msg::Release { term })
        );
        send(&mut real, &Msg::Release { term });
        // The retiring holder may emit Goodbye as soon as Release empties it.
        assert_eq!(receive(&mut second, &mut core_reader), Some(Msg::Goodbye));
        fs::remove_file(proxy_socket).unwrap();
        (TermId(term), pid)
    });
    let runtime = fixture.start("test");
    let events = runtime.subscribe_events();
    let id = runtime.spawn(fixture.request("exec sleep 30")).unwrap();
    let terms = runtime.list();
    assert_eq!(terms.len(), 1);
    let term = terms.first().unwrap();
    assert_eq!(term.holder_pid, holder_pid);
    assert_eq!(
        events.recv_timeout(TIMEOUT).unwrap(),
        RuntimeEvent::Created(id)
    );
    assert!(events.try_recv().is_err());
    runtime.release(id).unwrap();
    runtime.shutdown();
    assert_eq!(proxy.join().unwrap(), (id, term.pid));
    until(|| holder.0.try_wait().unwrap().is_some());
}

#[test]
fn exited_record_survives_restart() {
    let fixture = Fixture::new();
    let first = fixture.start("test");
    let id = first.spawn(fixture.request("exit 7")).unwrap();
    until(|| {
        first
            .list()
            .first()
            .is_some_and(|t| matches!(t.state, TermState::Exited(exit) if exit.code == Some(7)))
    });
    let saved = first.list();
    first.shutdown();
    let second = fixture.start("test");
    assert_eq!(second.list(), saved);
    assert_eq!(second.list().pop().unwrap().id, id);
    second.shutdown();
}

#[test]
fn status_survives_core_restart_after_tail_overflow() {
    let fixture = Fixture::new();
    let first = fixture.start("test");
    let id = first.spawn(fixture.request(
        "printf '\\033]7501;state='; sleep 0.05; printf 'done\\007'; dd if=/dev/zero bs=1048576 count=2 2>/dev/null; printf overflow_end; exec sleep 30",
    )).unwrap();
    until(|| {
        first
            .subscribe_output(id)
            .unwrap()
            .tail
            .bytes
            .ends_with(b"overflow_end")
    });
    first.abort();
    let second = fixture.start("test");
    let term = second.list().pop().unwrap();
    let output = second.subscribe_output(id).unwrap();
    assert_eq!(term.status, Some(AgentState::Done));
    assert!(output.tail.start > 0);
    assert!(output.tail.bytes.ends_with(b"overflow_end"));
    second.ack(id, term.status_seq);
    second.shutdown();

    let third = fixture.start("test");
    let acknowledged = third.list().pop().unwrap();
    assert_eq!(acknowledged.status, Some(AgentState::Idle));
    assert_eq!(acknowledged.status_seq, term.status_seq);
    third.release(id).unwrap();
    third.shutdown();
}

#[test]
fn holder_exiting_spawn_retries_on_new_holder() {
    let fixture = Fixture::new();
    let socket = fixture.socket("mock");
    let listener = UnixListener::bind(&socket).unwrap();
    let mock = thread::spawn(move || {
        let (mut stream, mut reader) = accept(&listener);
        welcome(&mut stream, Vec::new());
        let Some(Msg::Spawn(req)) = receive(&mut stream, &mut reader) else {
            panic!("missing spawn")
        };
        send(
            &mut stream,
            &Msg::SpawnFailed {
                term: req.term,
                error: "holder_exiting".into(),
            },
        );
        send(&mut stream, &Msg::Goodbye);
        fs::remove_file(socket).unwrap();
        TermId(req.term)
    });
    let runtime = fixture.start("test");
    let id = runtime.spawn(fixture.request("exec sleep 30")).unwrap();
    assert_eq!(id, mock.join().unwrap());
    assert_ne!(runtime.list().pop().unwrap().holder_pid, process::id());
    runtime.release(id).unwrap();
    runtime.shutdown();
}

#[test]
fn duplicate_exited_is_idempotent() {
    let fixture = Fixture::new();
    let socket = fixture.socket("mock");
    let listener = UnixListener::bind(&socket).unwrap();
    let mock = thread::spawn(move || {
        let (mut stream, mut reader) = accept(&listener);
        welcome(&mut stream, Vec::new());
        let Some(Msg::Spawn(req)) = receive(&mut stream, &mut reader) else {
            panic!("missing spawn")
        };
        send(
            &mut stream,
            &Msg::Spawned {
                term: req.term,
                pid: 4321,
            },
        );
        let exited = Msg::Exited {
            term: req.term,
            code: Some(9),
            signal: None,
        };
        send(&mut stream, &exited);
        send(&mut stream, &exited);
        send(&mut stream, &Msg::Goodbye);
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let events = runtime.subscribe_events();
    let id = runtime.spawn(fixture.request("exit 99")).unwrap();
    mock.join().unwrap();
    until(|| runtime.holders().is_empty());
    assert_eq!(
        events.try_iter().collect::<Vec<_>>(),
        [
            RuntimeEvent::Created(id),
            RuntimeEvent::Exited(
                id,
                krill_core::platform::ExitInfo {
                    code: Some(9),
                    signal: None
                }
            ),
        ]
    );
    runtime.shutdown();
}

#[test]
fn generation_increments_per_start() {
    let fixture = Fixture::new();
    let one = fixture.start("test");
    assert_eq!(fixture.state().get("generation").unwrap(), 1);
    one.abort();
    let two = fixture.start("test");
    assert_eq!(fixture.state().get("generation").unwrap(), 2);
    two.shutdown();
}

#[test]
fn stale_holder_socket_is_removed() {
    let fixture = Fixture::new();
    let stale = fixture.socket("stale");
    drop(UnixListener::bind(&stale).unwrap());
    let file_only = fixture.socket("file");
    fs::write(&file_only, []).unwrap();
    fs::set_permissions(&fixture.paths.root, Permissions::from_mode(0o755)).unwrap();
    let runtime = fixture.start("test");
    assert!(!stale.exists());
    assert!(!file_only.exists());
    assert_eq!(
        fs::metadata(&fixture.paths.root)
            .unwrap()
            .permissions()
            .mode()
            & 0o777,
        0o700
    );
    runtime.shutdown();
}

#[test]
fn output_subscription_has_no_gap_or_overlap() {
    let fixture = Fixture::new();
    let runtime = fixture.start("test");
    let id = runtime.spawn(fixture.request(
        "i=0; while [ \"$i\" -lt 200 ]; do printf '%03d' \"$i\"; i=$((i+1)); if [ $((i%10)) = 0 ]; then sleep 0.01; fi; done",
    )).unwrap();
    until(|| runtime.subscribe_output(id).unwrap().tail.bytes.len() >= 30);
    let output = runtime.subscribe_output(id).unwrap();
    assert_eq!(output.tail.start, 0);
    let mut bytes = output.tail.bytes;
    while bytes.len() < 600 {
        let chunk = output.live.recv_timeout(TIMEOUT).unwrap();
        assert_eq!(chunk.start, bytes.len() as u64);
        bytes.extend(chunk.bytes);
    }
    assert_eq!(bytes.len(), 600);
    for (n, chunk) in bytes.as_chunks::<3>().0.iter().enumerate() {
        assert_eq!(chunk, format!("{n:03}").as_bytes());
    }
    runtime.shutdown();
}

#[test]
fn spawn_still_pending_when_ack_connection_closes() {
    let fixture = Fixture::new();
    let socket = fixture.socket("pending");
    let listener = UnixListener::bind(&socket).unwrap();
    let mock = thread::spawn(move || {
        let (mut first, mut reader) = accept(&listener);
        welcome(&mut first, Vec::new());
        let Some(Msg::Spawn(initial)) = receive(&mut first, &mut reader) else {
            panic!("missing initial spawn");
        };
        drop(first);

        let (mut second, mut reader) = accept(&listener);
        welcome(&mut second, Vec::new());
        send(
            &mut second,
            &Msg::Spawned {
                term: initial.term,
                pid: 4321,
            },
        );
        assert_eq!(receive(&mut second, &mut reader), Some(Msg::Goodbye));
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    assert_eq!(
        runtime.spawn(fixture.request("exit 99")).unwrap(),
        TermId(1)
    );
    assert_eq!(runtime.list().pop().unwrap().pid, 4321);
    assert_eq!(runtime.holders().len(), 1);
    runtime.shutdown();
    mock.join().unwrap();
}

#[test]
fn removed_exited_record_is_not_recreated_from_holder_replay() {
    let fixture = Fixture::new();
    let socket = fixture.socket("removed");
    let listener = UnixListener::bind(&socket).unwrap();
    let (release_received, released) = mpsc::channel();
    let mock = thread::spawn(move || {
        let (mut first, mut reader) = accept(&listener);
        welcome(&mut first, Vec::new());
        let Some(Msg::Spawn(req)) = receive(&mut first, &mut reader) else {
            panic!("missing spawn");
        };
        let term = req.term;
        send(&mut first, &Msg::Spawned { term, pid: 4321 });
        let exit = Msg::Exited {
            term,
            code: Some(7),
            signal: None,
        };
        send(&mut first, &exit);
        assert_eq!(
            receive(&mut first, &mut reader),
            Some(Msg::Release { term })
        );
        release_received.send(()).unwrap();
        assert_eq!(receive(&mut first, &mut reader), Some(Msg::Goodbye));
        drop(first);

        // Simulate losing the Release after it left the core.
        let (mut second, mut reader) = accept(&listener);
        welcome(
            &mut second,
            vec![HeldTerm {
                term,
                pid: 4321,
                cols: req.cols,
                rows: req.rows,
                offset: 0,
                exited: true,
            }],
        );
        send(&mut second, &exit);
        send(
            &mut second,
            &Msg::Tail {
                term,
                offset: 0,
                bytes: Vec::new(),
            },
        );
        assert_eq!(
            receive(&mut second, &mut reader),
            Some(Msg::Release { term })
        );
        assert_eq!(receive(&mut second, &mut reader), Some(Msg::Goodbye));
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let id = runtime.spawn(fixture.request("exit 99")).unwrap();
    until(|| {
        runtime
            .list()
            .iter()
            .any(|term| matches!(term.state, TermState::Exited(_)))
    });
    released.recv_timeout(TIMEOUT).unwrap();
    runtime.remove_exited(id).unwrap();
    runtime.shutdown();

    let restarted = fixture.start("test");
    assert_eq!(restarted.list(), []);
    restarted.shutdown();
    mock.join().unwrap();
}

#[test]
fn holder_killed_marks_terms_exited_and_ends_subscriptions() {
    let fixture = Fixture::new();
    let runtime = fixture.start("test");
    let events = runtime.subscribe_events();
    let id = runtime.spawn(fixture.request("exec sleep 30")).unwrap();
    let term = runtime.list().pop().unwrap();
    let output = runtime.subscribe_output(id).unwrap();
    assert_eq!(
        events.recv_timeout(TIMEOUT).unwrap(),
        RuntimeEvent::Created(id)
    );
    assert!(
        Command::new("/bin/kill")
            .args(["-KILL", &term.holder_pid.to_string()])
            .status()
            .unwrap()
            .success()
    );
    if pid_exists(term.pid) {
        drop(
            Command::new("/bin/kill")
                .args(["-KILL", &term.pid.to_string()])
                .stderr(Stdio::null())
                .status(),
        );
    }
    let unknown = krill_core::platform::ExitInfo {
        code: None,
        signal: None,
    };
    assert_eq!(
        events.recv_timeout(Duration::from_secs(12)).unwrap(),
        RuntimeEvent::Exited(id, unknown)
    );
    assert_eq!(
        runtime.list().pop().unwrap().state,
        TermState::Exited(unknown)
    );
    assert_eq!(
        output.live.recv_timeout(TIMEOUT),
        Err(mpsc::RecvTimeoutError::Disconnected)
    );
    runtime.shutdown();
}

#[test]
fn holder_reconnects_after_transient_disconnect() {
    let fixture = Fixture::new();
    let socket = fixture.socket("transient");
    let listener = UnixListener::bind(&socket).unwrap();
    let (cut, disconnect) = mpsc::channel();
    let mock = thread::spawn(move || {
        let (mut first, mut reader) = accept(&listener);
        welcome(&mut first, Vec::new());
        let Some(Msg::Spawn(req)) = receive(&mut first, &mut reader) else {
            panic!("missing spawn");
        };
        let term = req.term;
        send(&mut first, &Msg::Spawned { term, pid: 4321 });
        send(
            &mut first,
            &Msg::Output {
                term,
                offset: 0,
                bytes: b"first".to_vec(),
            },
        );
        send(
            &mut first,
            &Msg::Status {
                term,
                report: b"state=done".to_vec(),
            },
        );
        disconnect.recv_timeout(TIMEOUT).unwrap();
        drop(first);
        drop(listener);

        // Leave a refused endpoint through the first two reconnect probes.
        thread::sleep(Duration::from_millis(750));
        assert!(socket.exists());
        fs::remove_file(&socket).unwrap();
        let listener = UnixListener::bind(&socket).unwrap();
        let (mut second, mut reader) = accept(&listener);
        welcome(
            &mut second,
            vec![HeldTerm {
                term,
                pid: 4321,
                cols: 80,
                rows: 24,
                offset: 0,
                exited: false,
            }],
        );
        send(
            &mut second,
            &Msg::Tail {
                term,
                offset: 0,
                bytes: b"firstsecond".to_vec(),
            },
        );
        assert_eq!(receive(&mut second, &mut reader), Some(Msg::Goodbye));
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let id = runtime.spawn(fixture.request("exit 99")).unwrap();
    until(|| runtime.subscribe_output(id).unwrap().tail.bytes == b"first");
    until(|| runtime.list().first().unwrap().status == Some(AgentState::Done));
    let output = runtime.subscribe_output(id).unwrap();
    cut.send(()).unwrap();
    let chunk = output.live.recv_timeout(TIMEOUT).unwrap();
    assert_eq!(
        (chunk.start, chunk.bytes.as_slice()),
        (5, b"second".as_slice())
    );
    let restored = runtime.list().pop().unwrap();
    assert_eq!(restored.state, TermState::Running);
    assert_eq!(restored.status, None);
    runtime.shutdown();
    mock.join().unwrap();
}

#[test]
fn late_spawn_failed_resolves_starting_record() {
    let fixture = Fixture::new();
    let socket = fixture.socket("late");
    let listener = UnixListener::bind(&socket).unwrap();
    let (late, resume) = mpsc::channel();
    let mock = thread::spawn(move || {
        let (mut stream, mut reader) = accept(&listener);
        welcome(&mut stream, Vec::new());
        let Some(Msg::Spawn(req)) = receive(&mut stream, &mut reader) else {
            panic!("missing spawn");
        };
        resume.recv_timeout(Duration::from_secs(7)).unwrap();
        send(
            &mut stream,
            &Msg::SpawnFailed {
                term: req.term,
                error: "late failure".into(),
            },
        );
        assert_eq!(receive(&mut stream, &mut reader), Some(Msg::Goodbye));
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let result = runtime.spawn(fixture.request("exit 99"));
    assert!(matches!(
        result,
        Err(krill_daemon::runtime::RuntimeError::SpawnUnconfirmed(
            TermId(1)
        ))
    ));
    assert_eq!(runtime.list().pop().unwrap().state, TermState::Starting);
    late.send(()).unwrap();
    until(|| {
        runtime
            .list()
            .first()
            .is_some_and(|term| matches!(term.state, TermState::Exited(_)))
    });
    runtime.shutdown();
    mock.join().unwrap();
}

fn save_starting(fixture: &Fixture, socket: &Path) {
    let snapshot = serde_json::json!({
        "generation": 1, "next_id": 2, "terminals": { "1": {
            "label": null, "argv": ["/bin/true"], "cwd": fixture.home, "created_ms": 0,
            "cols": 80, "rows": 24, "pid": 0, "holder_pid": 123, "holder_build": "test",
            "holder_socket": socket, "exited": null, "report": null
        }}
    });
    fs::write(
        &fixture.paths.state_file,
        serde_json::to_vec(&snapshot).unwrap(),
    )
    .unwrap();
}

#[test]
fn starting_record_missing_from_welcome_is_closed() {
    let fixture = Fixture::new();
    let socket = fixture.socket("missing");
    save_starting(&fixture, &socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let mock = thread::spawn(move || {
        let (mut stream, mut reader) = accept(&listener);
        welcome(&mut stream, Vec::new());
        assert_eq!(receive(&mut stream, &mut reader), Some(Msg::Goodbye));
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let terminal = runtime.list().pop().unwrap();
    assert!(matches!(terminal.state, TermState::Exited(_)));
    assert_eq!(terminal.cwd.as_ref(), Some(&fixture.home));
    assert_eq!(terminal.worktree, None);
    runtime.shutdown();
    mock.join().unwrap();
}

#[test]
fn incompatible_holder_is_skipped_not_fatal() {
    let fixture = Fixture::new();
    let socket = fixture.socket("incompatible");
    save_starting(&fixture, &socket);
    let listener = UnixListener::bind(&socket).unwrap();
    let mock = thread::spawn(move || {
        let (mut stream, _reader) = accept(&listener);
        send(
            &mut stream,
            &Msg::Welcome(HolderWelcome {
                version: VERSION + 1,
                build_id: "test".into(),
                pid: 123,
                draining: false,
                input_receipts: false,
                terms: Vec::new(),
            }),
        );
    });
    let runtime = fixture.start("test");
    assert_eq!(runtime.holders(), []);
    assert!(fixture.socket("incompatible").exists());
    assert_eq!(runtime.list().pop().unwrap().state, TermState::Unreachable);
    mock.join().unwrap();
    runtime.shutdown();
}

#[test]
fn exited_is_released_while_state_storage_is_unavailable() {
    let fixture = Fixture::new();
    let socket = fixture.socket("save-error");
    let listener = UnixListener::bind(&socket).unwrap();
    let (unavailable, exit) = mpsc::channel();
    let (release, released) = mpsc::channel();
    let mock = thread::spawn(move || {
        let (mut stream, mut reader) = accept(&listener);
        welcome(&mut stream, Vec::new());
        let Some(Msg::Spawn(req)) = receive(&mut stream, &mut reader) else {
            panic!("missing spawn");
        };
        let term = req.term;
        send(&mut stream, &Msg::Spawned { term, pid: 4321 });
        exit.recv_timeout(TIMEOUT).unwrap();
        send(
            &mut stream,
            &Msg::Exited {
                term,
                code: Some(7),
                signal: None,
            },
        );
        assert_eq!(
            receive(&mut stream, &mut reader),
            Some(Msg::Release { term })
        );
        send(
            &mut stream,
            &Msg::Exited {
                term: 99,
                code: None,
                signal: None,
            },
        );
        assert_eq!(
            receive(&mut stream, &mut reader),
            Some(Msg::Release { term: 99 })
        );
        release.send(()).unwrap();
        assert_eq!(receive(&mut stream, &mut reader), Some(Msg::Goodbye));
        fs::remove_file(socket).unwrap();
    });
    let runtime = fixture.start("test");
    let id = runtime.spawn(fixture.request("exit 99")).unwrap();
    let obstruction = fixture.paths.state_file.with_extension("tmp");
    until(|| match fs::create_dir(&obstruction) {
        Ok(()) => true,
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => false,
        Err(error) => panic!("cannot obstruct state save: {error}"),
    });
    unavailable.send(()).unwrap();
    released.recv_timeout(TIMEOUT).unwrap();
    assert!(runtime.list().iter().any(|term| term.id == id
        && matches!(term.state, TermState::Exited(exit) if exit.code == Some(7))));
    thread::sleep(Duration::from_millis(250));
    fs::remove_dir(obstruction).unwrap();
    until(|| {
        fixture
            .state()
            .pointer("/terminals/1/exited/code")
            .and_then(serde_json::Value::as_i64)
            == Some(7)
    });
    runtime.shutdown();
    mock.join().unwrap();
}

#[test]
fn only_human_input_updates_activity_time() {
    let f = Fixture::new();
    let runtime = f.start("test");
    let id = runtime.spawn(f.request("exec /bin/cat")).unwrap();
    assert_eq!(runtime.last_human_input(id), None);
    runtime.input_human(id, b"human\\n").unwrap();
    let recorded = runtime.last_human_input(id);
    assert!(recorded.is_some());
    runtime.input(id, b"internal\\n").unwrap();
    runtime.input_human(id, b"").unwrap();
    assert_eq!(runtime.last_human_input(id), recorded);
}
