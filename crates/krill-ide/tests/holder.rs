//! End-to-end tests for a holder and its local core connection.
#![cfg(unix)]

use std::fs;
use std::io::{self, Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::platform::Listener;
use krill_core::tail::TAIL_BYTES;
use krill_ide::holder::{HolderConfig, HolderError, HolderExit, run};
use krill_protocol::holder::{CoreHello, HolderWelcome, Msg, Reader, SpawnReq, VERSION, encode};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;

const TIMEOUT: Duration = Duration::from_secs(5);
const GRACE: Duration = Duration::from_millis(200);

struct Fixture {
    dir: PathBuf,
    socket: PathBuf,
    done: Receiver<Result<HolderExit, HolderError>>,
}

impl Fixture {
    #[expect(clippy::unwrap_used, reason = "fixture setup errors fail the test")]
    fn start() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let dir = std::env::temp_dir().join(format!("kh-{}-{id}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let socket = dir.join("hold.sock");
        let listener = Listener::bind(&socket).unwrap();
        assert_eq!(
            fs::metadata(&socket).unwrap().permissions().mode() & 0o777,
            0o600
        );
        let cfg = HolderConfig {
            build_id: "holder-test".into(),
            socket_path: socket.clone(),
            grace: GRACE,
            restart_core: None,
            archive: None,
        };
        let (send, done) = mpsc::channel();
        let _holder = thread::spawn(move || drop(send.send(run(listener, cfg))));
        Self { dir, socket, done }
    }

    fn core(&self) -> (Core, HolderWelcome) {
        Core::connect(&self.socket, 1)
    }

    #[track_caller]
    #[expect(
        clippy::unwrap_used,
        reason = "holder errors and timeouts fail the test"
    )]
    fn exited(&self, timeout: Duration) {
        assert_eq!(
            self.done.recv_timeout(timeout).unwrap().unwrap(),
            HolderExit::Empty
        );
        assert!(!self.socket.exists());
    }
}

impl Drop for Fixture {
    #[expect(clippy::unwrap_used, reason = "static cleanup messages always encode")]
    fn drop(&mut self) {
        if let Ok(stream) = UnixStream::connect(&self.socket) {
            let mut core = Core::new(stream);
            let _hello = core.stream.write_all(&encode(&hello(u64::MAX)).unwrap());
            for term in [1, 2, 3] {
                let _release = core
                    .stream
                    .write_all(&encode(&Msg::Release { term }).unwrap());
            }
            let _done = self.done.recv_timeout(TIMEOUT);
        }
        let _removed = fs::remove_dir_all(&self.dir);
    }
}

struct Core {
    stream: UnixStream,
    reader: Reader,
    cwd: PathBuf,
}

impl Core {
    #[expect(clippy::unwrap_used, reason = "fixture setup errors fail the test")]
    fn new(stream: UnixStream) -> Self {
        stream.set_write_timeout(Some(TIMEOUT)).unwrap();
        Self {
            stream,
            reader: Reader::new(),
            cwd: PathBuf::new(),
        }
    }

    #[expect(clippy::unwrap_used, reason = "socket setup errors fail the test")]
    fn connect(socket: &Path, generation: u64) -> (Self, HolderWelcome) {
        let mut core = Self::new(UnixStream::connect(socket).unwrap());
        core.cwd = socket.parent().unwrap().to_path_buf();
        core.send(&hello(generation));
        let welcome = core.welcome();
        (core, welcome)
    }

    #[expect(clippy::panic, reason = "handshake errors fail the test")]
    fn welcome(&mut self) -> HolderWelcome {
        let Msg::Welcome(welcome) = self.next() else {
            panic!("expected Welcome")
        };
        welcome
    }

    #[expect(clippy::unwrap_used, reason = "protocol or write errors fail the test")]
    fn send(&mut self, msg: &Msg) {
        self.stream.write_all(&encode(msg).unwrap()).unwrap();
    }

    fn receive(&mut self, deadline: Instant) -> io::Result<Option<Msg>> {
        let mut buf = [0; 8192];
        loop {
            if let Some(msg) = self
                .reader
                .next()
                .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?
            {
                return Ok(Some(msg));
            }
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                return Err(io::ErrorKind::TimedOut.into());
            }
            // Darwin can reject timeout changes after the peer closes, even with data pending.
            let timeout = Timespec::try_from(remaining).map_err(io::Error::other)?;
            let mut fds = [PollFd::new(&self.stream, PollFlags::IN)];
            match poll(&mut fds, Some(&timeout)) {
                Ok(0) => return Err(io::ErrorKind::TimedOut.into()),
                Ok(_) => {}
                Err(Errno::INTR) => continue,
                Err(error) => return Err(error.into()),
            }
            let count = self.stream.read(&mut buf)?;
            if count == 0 {
                return Ok(None);
            }
            self.reader.push(buf.get(..count).unwrap_or_default());
        }
    }

    #[expect(
        clippy::unwrap_used,
        reason = "missing or invalid output fails the test"
    )]
    fn next(&mut self) -> Msg {
        self.receive(Instant::now() + TIMEOUT).unwrap().unwrap()
    }

    #[expect(
        clippy::unwrap_used,
        reason = "missing or invalid output fails the test"
    )]
    fn until(&mut self, found: impl Fn(&Msg) -> bool) -> Msg {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let msg = self.receive(deadline).unwrap().unwrap();
            if found(&msg) {
                return msg;
            }
        }
    }

    fn spawn(&mut self, term: u32, program: &str) {
        self.send(&Msg::Spawn(SpawnReq {
            term,
            argv: vec!["/bin/bash".into(), "-c".into(), program.into()],
            cwd: self.cwd.clone(),
            env: vec![("PATH".into(), "/usr/bin:/bin".into())],
            cols: 80,
            rows: 24,
        }));
    }

    #[expect(clippy::panic, reason = "unexpected spawn results fail the test")]
    fn spawned(&mut self, expected: u32) -> u32 {
        match self.until(|msg| matches!(msg, Msg::Spawned { .. } | Msg::SpawnFailed { .. })) {
            Msg::Spawned { term, pid } if term == expected => pid,
            msg => panic!("unexpected spawn result: {msg:?}"),
        }
    }

    #[expect(
        clippy::unwrap_used,
        reason = "missing or invalid output fails the test"
    )]
    fn output_until_exit(&mut self, term: u32, code: i32) -> Vec<u8> {
        let mut output = Vec::new();
        let deadline = Instant::now() + TIMEOUT;
        loop {
            match self.receive(deadline).unwrap().unwrap() {
                Msg::Output {
                    term: source,
                    bytes,
                    ..
                } if source == term => output.extend(bytes),
                Msg::Exited {
                    term: source,
                    code: actual,
                    signal,
                } if source == term => {
                    assert_eq!((actual, signal), (Some(code), None));
                    return output;
                }
                _ => {}
            }
        }
    }

    fn release(&mut self, term: u32) {
        self.send(&Msg::Release { term });
    }
}

fn hello(generation: u64) -> Msg {
    Msg::Hello(CoreHello {
        version: VERSION,
        build_id: "core-test".into(),
        generation,
    })
}

#[test]
fn receive_drains_frames_after_peer_closes() {
    let (core, mut holder) = UnixStream::pair().unwrap();
    let mut core = Core::new(core);
    holder.write_all(&encode(&Msg::Goodbye).unwrap()).unwrap();
    drop(holder);

    assert_eq!(core.next(), Msg::Goodbye);
    assert!(core.receive(Instant::now() + TIMEOUT).unwrap().is_none());
}

#[test]
fn spawn_output_and_exit_flow() {
    let fixture = Fixture::start();
    let (mut core, welcome) = fixture.core();
    assert_eq!(welcome.build_id, "holder-test");
    assert_eq!(welcome.terms, []);
    core.spawn(
        1,
        "IFS= read -r -t 3 line && printf 'child:%s' \"$line\"; exit 7",
    );
    let pid = core.spawned(1);
    core.send(&Msg::Input {
        term: 1,
        bytes: b"hello\n".to_vec(),
    });
    assert!(core.output_until_exit(1, 7).ends_with(b"child:hello"));
    let (mut adopted, welcome) = fixture.core();
    assert_eq!(welcome.terms[0].pid, pid);
    assert!(welcome.terms[0].exited);
    adopted.release(1);
    assert_eq!(
        adopted.until(|msg| matches!(msg, Msg::Goodbye)),
        Msg::Goodbye
    );
    fixture.exited(TIMEOUT);
}

const STUBBORN_JOB: &str =
    r#"trap "" HUP TERM; IFS= read -r -t 4 line && echo "$$" > foreground; exec /bin/sleep 12"#;

#[expect(clippy::panic, reason = "missing foreground job fails the test")]
fn foreground_job(core: &mut Core, command: &str) -> (u32, u32) {
    core.spawn(1, &format!("set -m\n{command} &\nfg"));
    let shell = core.spawned(1);
    core.send(&Msg::Input {
        term: 1,
        bytes: b"start\n".to_vec(),
    });
    let deadline = Instant::now() + TIMEOUT;
    let job = loop {
        if let Ok(file) = fs::read_to_string(core.cwd.join("foreground"))
            && let Ok(pid) = file.trim().parse::<u32>()
        {
            break pid;
        }
        assert!(
            Instant::now() < deadline,
            "foreground job did not read from the PTY"
        );
        thread::sleep(Duration::from_millis(10));
    };
    let Some(group) = running_group(job) else {
        panic!("foreground job stopped before terminal shutdown");
    };
    assert_ne!(shell, group);
    (job, group)
}

#[expect(clippy::unwrap_used, reason = "invalid process status fails the test")]
fn running_group(pid: u32) -> Option<u32> {
    let output = Command::new("ps")
        .args(["-o", "pgid=,stat=", "-p", &pid.to_string()])
        .output()
        .unwrap();
    let status = String::from_utf8(output.stdout).unwrap();
    let mut fields = status.split_whitespace();
    let group = fields.next()?.parse().ok()?;
    (!fields.next()?.starts_with('Z')).then_some(group)
}

fn assert_foreground_job_stopped(job: (u32, u32)) {
    let deadline = Instant::now() + Duration::from_secs(2);
    while running_group(job.0) == Some(job.1) {
        assert!(
            Instant::now() < deadline,
            "foreground process group survived terminal shutdown"
        );
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn release_terminates_foreground_process_group() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    let job = foreground_job(&mut core, &format!("/bin/bash -c '{STUBBORN_JOB}'"));
    core.release(1);
    fixture.exited(TIMEOUT);
    assert_foreground_job_stopped(job);
}

#[test]
fn terminate_signal_stops_foreground_process_group() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    let job = foreground_job(&mut core, &format!("/bin/bash -c '{STUBBORN_JOB}'"));
    core.send(&Msg::Signal {
        term: 1,
        signal: 15,
    });
    assert_foreground_job_stopped(job);
    let _exit = core.until(|msg| matches!(msg, Msg::Exited { term: 1, .. }));
    core.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
#[cfg(any(target_os = "linux", target_os = "macos"))]
fn release_stops_foreground_pipeline_after_group_leader_exits() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    let job = foreground_job(
        &mut core,
        r#"/bin/sleep 12 | /bin/bash -c 'trap "" HUP TERM; IFS= read -r -t 4 line </dev/tty && echo "$$" > foreground; exec /bin/sleep 12'"#,
    );
    assert_ne!(job.0, job.1);
    core.release(1);
    fixture.exited(TIMEOUT);
    assert_foreground_job_stopped(job);
}

#[test]
fn hangup_allows_foreground_job_to_exit_gracefully() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    let job = foreground_job(
        &mut core,
        r#"/bin/bash -c 'trap "echo done > hung-up; exit" HUP; IFS= read -r -t 4 line && echo "$$" > foreground; IFS= read -r -t 12 line'"#,
    );
    core.send(&Msg::Signal { term: 1, signal: 1 });
    assert_foreground_job_stopped(job);
    assert!(fixture.dir.join("hung-up").is_file());
    let _exit = core.until(|msg| matches!(msg, Msg::Exited { term: 1, .. }));
    core.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn tail_replayed_on_reconnect() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(
        1,
        "printf before; read -r -t 4 line; printf 'after:%s' \"$line\"",
    );
    let pid = core.spawned(1);
    assert_eq!(
        core.next(),
        Msg::Output {
            term: 1,
            offset: 0,
            bytes: b"before".to_vec()
        }
    );
    core.send(&Msg::Goodbye);
    assert!(core.receive(Instant::now() + TIMEOUT).unwrap().is_none());
    let (mut adopted, welcome) = fixture.core();
    assert_eq!((welcome.terms[0].pid, welcome.terms[0].offset), (pid, 0));
    assert_eq!(
        adopted.next(),
        Msg::Tail {
            term: 1,
            offset: 0,
            bytes: b"before".to_vec()
        }
    );
    adopted.send(&Msg::Input {
        term: 1,
        bytes: b"test\n".to_vec(),
    });
    assert!(adopted.output_until_exit(1, 0).ends_with(b"after:test"));
    adopted.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn status_kept_outside_tail() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "printf '\\033]7501;state='; sleep 0.05; printf 'done\\007'; dd if=/dev/zero bs=1048576 count=2 2>/dev/null");
    let _pid = core.spawned(1);
    let report = Msg::Status {
        term: 1,
        report: b"state=done".to_vec(),
    };
    assert_eq!(core.until(|msg| matches!(msg, Msg::Status { .. })), report);
    let _output = core.output_until_exit(1, 0);
    drop(core);
    let (mut adopted, welcome) = fixture.core();
    assert_eq!(adopted.next(), report);
    assert_eq!(welcome.terms[0].offset, TAIL_BYTES as u64 + 18);
    assert_eq!(
        adopted.next(),
        Msg::Exited {
            term: 1,
            code: Some(0),
            signal: None
        }
    );
    assert!(
        matches!(adopted.next(), Msg::Tail { term: 1, offset, bytes }
        if offset == welcome.terms[0].offset && bytes.len() == TAIL_BYTES && bytes.iter().all(|byte| *byte == 0))
    );
    adopted.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn child_status_does_not_replace_root_status_for_resend() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(
        1,
        "printf '\\033]7501;state=working\\007\\033]7501;id=a:state=done\\007'",
    );
    let _pid = core.spawned(1);
    let root = Msg::Status {
        term: 1,
        report: b"state=working".to_vec(),
    };
    assert_eq!(core.until(|msg| matches!(msg, Msg::Status { .. })), root);
    assert_eq!(
        core.until(|msg| matches!(msg, Msg::Status { .. })),
        Msg::Status {
            term: 1,
            report: b"id=a:state=done".to_vec(),
        }
    );
    let _output = core.output_until_exit(1, 0);
    core.send(&Msg::Goodbye);
    assert!(core.receive(Instant::now() + TIMEOUT).unwrap().is_none());
    let (mut adopted, _) = fixture.core();
    assert_eq!(adopted.next(), root);
    adopted.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn root_clear_removes_status_for_resend() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(
        1,
        "printf '\\033]7501;state=working\\007\\033]7501;state=clear\\007'",
    );
    let _pid = core.spawned(1);
    for report in [b"state=working".as_slice(), b"state=clear"] {
        assert_eq!(
            core.until(|msg| matches!(msg, Msg::Status { .. })),
            Msg::Status {
                term: 1,
                report: report.to_vec(),
            }
        );
    }
    let _output = core.output_until_exit(1, 0);
    core.send(&Msg::Goodbye);
    assert!(core.receive(Instant::now() + TIMEOUT).unwrap().is_none());
    let (mut adopted, _) = fixture.core();
    assert!(matches!(adopted.next(), Msg::Exited { term: 1, .. }));
    assert!(matches!(adopted.next(), Msg::Tail { term: 1, .. }));
    adopted.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn empty_holder_exits_only_without_pending_spawn() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "read -r -t 3 line");
    let _pid = core.spawned(1);
    core.send(&Msg::Input {
        term: 1,
        bytes: b"quit\n".to_vec(),
    });
    core.spawn(2, "read -r -t 4 line");
    core.release(1);
    let _pid = core.spawned(2);
    assert!(fixture.done.try_recv().is_err());
    core.release(2);
    assert_eq!(core.until(|msg| matches!(msg, Msg::Goodbye)), Msg::Goodbye);
    fixture.exited(Duration::from_secs(1));

    let untouched = Fixture::start();
    assert!(untouched.done.recv_timeout(GRACE / 2).is_err());
    untouched.exited(Duration::from_secs(1));
}

#[test]
fn draining_refuses_new_spawn() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "read -r -t 4 line");
    let _pid = core.spawned(1);
    core.send(&Msg::Drain);
    core.spawn(2, "exit 0");
    assert_eq!(
        core.next(),
        Msg::SpawnFailed {
            term: 2,
            error: "draining".into()
        }
    );
    let (mut adopted, welcome) = fixture.core();
    assert!(welcome.draining);
    assert_eq!(welcome.terms.len(), 1);
    adopted.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn query_without_viewer_gets_minimal_reply() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, r#"stty -icanon -echo; for query in 6n c 0c; do printf '\033['; sleep 0.05; printf '%s' "$query"; IFS= read -r -n 6 -t 2 reply || exit 1; printf 'reply:%s!' "$reply"; done"#);
    let _pid = core.spawned(1);
    let output = core.output_until_exit(1, 0);
    assert!(output.windows(13).any(|bytes| bytes == b"reply:\x1b[1;1R!"));
    assert_eq!(
        output
            .windows(13)
            .filter(|bytes| *bytes == b"reply:\x1b[?62c!")
            .count(),
        2
    );
    core.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn query_with_viewer_is_not_answered() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, r"read -r -t 3 start || exit 1; stty -icanon -echo; printf '\033[6n'; if IFS= read -r -n 6 -t 1 reply; then exit 2; fi; printf 'no reply'");
    let _pid = core.spawned(1);
    core.send(&Msg::Viewers { term: 1, count: 1 });
    core.send(&Msg::Input {
        term: 1,
        bytes: b"go\n".to_vec(),
    });
    assert!(core.output_until_exit(1, 0).ends_with(b"no reply"));
    core.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn slow_core_does_not_block_other_terminals() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "read -r -t 4 go || exit 1; dd if=/dev/zero bs=1048576 count=16 2>/dev/null; touch flood-done");
    let _pid = core.spawned(1);
    core.spawn(2, r#"read -r -t 4 go || exit 1; stty -icanon -echo; printf '\033[c'; IFS= read -r -n 6 -t 2 reply && printf '%s' "$reply" > reply"#);
    let _pid = core.spawned(2);
    core.send(&Msg::Input {
        term: 1,
        bytes: b"go\n".to_vec(),
    });
    thread::sleep(GRACE);
    core.send(&Msg::Input {
        term: 2,
        bytes: b"go\n".to_vec(),
    });
    let deadline = Instant::now() + TIMEOUT;
    while !fs::read(fixture.dir.join("reply")).is_ok_and(|bytes| bytes == b"\x1b[?62c") {
        assert!(Instant::now() < deadline, "second terminal stalled");
        thread::sleep(Duration::from_millis(10));
    }
    assert!(!fixture.dir.join("flood-done").exists());
    drop(core);
    let (mut adopted, _) = fixture.core();
    adopted.release(1);
    adopted.release(2);
    fixture.exited(TIMEOUT);
}

#[test]
fn stuck_reader_overflow_does_not_disconnect_core() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "stty raw -echo; printf stopped; exec sleep 10");
    let _pid = core.spawned(1);
    let _ready =
        core.until(|msg| matches!(msg, Msg::Output { term: 1, bytes, .. } if bytes == b"stopped"));
    core.spawn(2, "IFS= read -r -t 5 line; printf 'other:%s' \"$line\"");
    let _pid = core.spawned(2);
    for _ in 0..4 {
        core.send(&Msg::Input {
            term: 1,
            bytes: vec![b'x'; 8 << 20],
        });
    }
    core.send(&Msg::Input {
        term: 2,
        bytes: b"still here\n".to_vec(),
    });
    assert!(core.output_until_exit(2, 0).ends_with(b"other:still here"));
    core.release(1);
    core.release(2);
    assert_eq!(core.until(|msg| matches!(msg, Msg::Goodbye)), Msg::Goodbye);
    fixture.exited(TIMEOUT);
}

#[test]
fn spawn_after_exit_decision_gets_spawn_failed() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "exit 0");
    let _pid = core.spawned(1);
    let _output = core.output_until_exit(1, 0);
    core.release(1);
    let deadline = Instant::now() + TIMEOUT;
    while fixture.socket.exists() && Instant::now() < deadline {
        thread::yield_now();
    }
    assert!(!fixture.socket.exists());
    core.spawn(2, "exit 0");
    assert_eq!(
        core.next(),
        Msg::SpawnFailed {
            term: 2,
            error: "holder_exiting".into()
        }
    );
    assert_eq!(core.next(), Msg::Goodbye);
    fixture.exited(TIMEOUT);
}

#[test]
fn exit_info_resent_after_reconnect() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "exit 7");
    let _pid = core.spawned(1);
    let _output = core.output_until_exit(1, 7);
    core.spawn(2, "kill -TERM $$");
    let _pid = core.spawned(2);
    let signaled = Msg::Exited {
        term: 2,
        code: None,
        signal: Some(15),
    };
    assert_eq!(
        core.until(|msg| matches!(msg, Msg::Exited { term: 2, .. })),
        signaled
    );
    let (mut adopted, welcome) = fixture.core();
    assert!(welcome.terms.iter().all(|term| term.exited));
    assert_eq!(
        adopted.next(),
        Msg::Exited {
            term: 1,
            code: Some(7),
            signal: None
        }
    );
    assert_eq!(adopted.next(), signaled);
    adopted.release(1);
    adopted.release(2);
    fixture.exited(TIMEOUT);
}

#[test]
fn probe_connection_does_not_evict_pending_core() {
    let fixture = Fixture::start();
    let mut core = Core::new(UnixStream::connect(&fixture.socket).unwrap());
    let mut probe = Core::new(UnixStream::connect(&fixture.socket).unwrap());
    probe.send(&Msg::Drain);
    let _rejected = probe.receive(Instant::now() + TIMEOUT).unwrap();
    drop(probe);

    core.send(&hello(1));
    assert_eq!(core.welcome().terms, []);
    fixture.exited(TIMEOUT);
}

#[test]
fn older_generation_hello_is_refused() {
    let fixture = Fixture::start();
    let (mut core, _) = fixture.core();
    core.spawn(1, "IFS= read -r -t 5 line; printf '%s' \"$line\"");
    let pid = core.spawned(1);
    let mut stale = Core::new(UnixStream::connect(&fixture.socket).unwrap());
    stale.send(&hello(0));
    assert_eq!(stale.next(), Msg::Goodbye);
    assert!(stale.receive(Instant::now() + TIMEOUT).unwrap().is_none());
    core.send(&Msg::Spawn(SpawnReq {
        term: 1,
        argv: Vec::new(),
        cwd: fixture.dir.clone(),
        env: Vec::new(),
        cols: 80,
        rows: 24,
    }));
    assert_eq!(core.spawned(1), pid);
    core.release(1);
    fixture.exited(TIMEOUT);
}

#[test]
fn lower_generation_refused_after_core_disconnect() {
    let fixture = Fixture::start();
    let (mut core, _) = Core::connect(&fixture.socket, 5);
    core.spawn(1, "exit 0");
    let pid = core.spawned(1);
    let _output = core.output_until_exit(1, 0);
    core.send(&Msg::Goodbye);
    assert!(core.receive(Instant::now() + TIMEOUT).unwrap().is_none());

    let mut stale = Core::new(UnixStream::connect(&fixture.socket).unwrap());
    stale.send(&hello(4));
    assert_eq!(stale.next(), Msg::Goodbye);
    assert!(stale.receive(Instant::now() + TIMEOUT).unwrap().is_none());

    let (mut same, welcome) = Core::connect(&fixture.socket, 5);
    assert_eq!(welcome.terms[0].pid, pid);
    let _tail = same.until(|msg| matches!(msg, Msg::Tail { term: 1, .. }));
    same.send(&Msg::Goodbye);
    assert!(same.receive(Instant::now() + TIMEOUT).unwrap().is_none());

    let (mut newer, welcome) = Core::connect(&fixture.socket, 6);
    assert_eq!(welcome.terms[0].pid, pid);
    newer.release(1);
    fixture.exited(TIMEOUT);
}
