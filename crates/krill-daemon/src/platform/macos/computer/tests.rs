use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::Barrier;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::computer::{ComputerCall, HelperRequest};
use serde_json::json;

use super::{Computer, link};

static NEXT: AtomicU32 = AtomicU32::new(0);

struct TestDirectory(PathBuf);

impl TestDirectory {
    fn new() -> Self {
        let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
        let directory = PathBuf::from(format!(
            "/tmp/krill-computer-{}-{sequence}",
            std::process::id()
        ));
        crate::platform::private_dir_new(&directory).expect("test session directory");
        Self(directory)
    }
}

impl Drop for TestDirectory {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn start_fake(socket: &Path, token_file: &Path, drop_request: bool, events: Sender<String>) {
    let permissions = fs::metadata(token_file).expect("token").permissions();
    assert_eq!(permissions.mode() & 0o777, 0o600);
    assert_eq!(
        fs::metadata(socket.parent().expect("computer directory"))
            .expect("directory")
            .permissions()
            .mode()
            & 0o777,
        0o700
    );
    let token = fs::read_to_string(token_file).expect("token");
    let listener = UnixListener::bind(socket).expect("socket");
    let _worker = thread::spawn(move || {
        let (stream, _) = listener.accept().expect("connection");
        serve_fake(&stream, &token, drop_request, &events);
    });
}

fn serve_fake(stream: &UnixStream, token: &str, drop_request: bool, events: &Sender<String>) {
    let reader = BufReader::new(stream);
    let mut writer = stream;
    for line in reader.lines() {
        let Ok(line) = line else { return };
        let request: HelperRequest = serde_json::from_str(&line).expect("helper request");
        assert_eq!(request.token, token);
        let method = request.call.method;
        events.send(method.clone()).expect("event");
        let result = if method == "handshake" {
            json!({"protocolVersion": 1})
        } else if drop_request {
            return;
        } else {
            json!({"echo": method})
        };
        let reply = json!({"id": request.id, "ok": true, "result": result});
        writeln!(writer, "{reply}").expect("helper response");
        if method == "terminate" {
            return;
        }
    }
}

fn list_apps() -> ComputerCall {
    ComputerCall {
        method: "listApps".into(),
        params: serde_json::Map::new(),
    }
}

#[test]
fn helper_exits_after_idle() {
    let directory = TestDirectory::new();
    let mut computer = Computer::new(&directory.0);
    computer.idle = Duration::from_millis(200);
    let (send, receive) = mpsc::channel();
    let launches = AtomicU32::new(0);
    let start = |socket: &Path, token: &Path| {
        let _count = launches.fetch_add(1, Ordering::Relaxed);
        start_fake(socket, token, false, send.clone());
        Ok(())
    };
    for _ in 0..2 {
        assert_eq!(
            computer.call_with(&list_apps(), start).expect("call"),
            json!({"echo": "listApps"})
        );
    }
    for method in ["handshake", "listApps", "listApps", "terminate"] {
        assert_eq!(
            receive
                .recv_timeout(Duration::from_secs(2))
                .expect("request"),
            method
        );
    }
    assert_eq!(launches.load(Ordering::Relaxed), 1);
    assert!(computer.state.lock().link.is_none());
    assert!(!computer.state.lock().watching);
}

#[test]
fn helper_restarts_once_after_disconnect() {
    let directory = TestDirectory::new();
    let computer = Computer::new(&directory.0);
    let (send, receive) = mpsc::channel();
    let launches = AtomicU32::new(0);
    let result = computer.call_with(&list_apps(), |socket, token| {
        let first = launches.fetch_add(1, Ordering::Relaxed) == 0;
        start_fake(socket, token, first, send.clone());
        Ok(())
    });
    assert_eq!(result.expect("replayed call"), json!({"echo": "listApps"}));
    for method in ["handshake", "listApps", "handshake", "listApps"] {
        assert_eq!(
            receive
                .recv_timeout(Duration::from_secs(2))
                .expect("request"),
            method
        );
    }
    assert_eq!(launches.load(Ordering::Relaxed), 2);
}

#[test]
fn helper_does_not_repeat_input_after_disconnect() {
    let directory = TestDirectory::new();
    let computer = Computer::new(&directory.0);
    let (send, receive) = mpsc::channel();
    let launches = AtomicU32::new(0);
    let result = computer.call_with(
        &ComputerCall {
            method: "typeText".into(),
            params: serde_json::Map::new(),
        },
        |socket, token| {
            let first = launches.fetch_add(1, Ordering::Relaxed) == 0;
            start_fake(socket, token, first, send.clone());
            Ok(())
        },
    );
    assert!(result.is_err());
    for method in ["handshake", "typeText", "handshake"] {
        assert_eq!(
            receive
                .recv_timeout(Duration::from_secs(2))
                .expect("request"),
            method
        );
    }
    assert!(receive.try_recv().is_err());
    assert_eq!(launches.load(Ordering::Relaxed), 2);
}

fn fake_permission_helper(directory: &TestDirectory, body: &str) -> PathBuf {
    let path = directory.0.join("permission-helper");
    fs::write(&path, format!("#!/bin/sh\n{body}\n")).expect("write fake helper");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o700)).expect("make executable");
    path
}

const GRANTED: &str =
    r#"{"accessibility":"granted","screenshots":"granted","sessionLocked":false}"#;
const LOCKED: &str =
    r#"{"accessibility":"not-granted","screenshots":"granted","sessionLocked":true}"#;

#[test]
fn permission_status_shares_concurrent_locked_checks() {
    let directory = TestDirectory::new();
    let helper = fake_permission_helper(
        &directory,
        &format!("echo run >> \"$0.runs\"\n/bin/sleep 1\nprintf '%s' '{LOCKED}'"),
    );
    let computer = Computer::new(&directory.0);
    let workers = Barrier::new(4);
    thread::scope(|scope| {
        for _ in 0..4 {
            let _worker = scope.spawn(|| {
                let _ready = workers.wait();
                let value = computer
                    .permissions_with(|| link::probe_permissions(&helper, Duration::from_secs(5)))
                    .expect("permission response");
                assert_eq!(
                    value,
                    serde_json::from_str::<serde_json::Value>(LOCKED).unwrap()
                );
            });
        }
    });
    assert_eq!(
        fs::read_to_string(helper.with_extension("runs")).unwrap(),
        "run\n"
    );
}

#[test]
fn permission_status_reuses_recent_grant() {
    let directory = TestDirectory::new();
    let helper = fake_permission_helper(
        &directory,
        &format!("echo run >> \"$0.runs\"\nprintf '%s' '{GRANTED}'"),
    );
    let computer = Computer::new(&directory.0);
    let probe = || link::probe_permissions(&helper, Duration::from_secs(5));
    let first = computer.permissions_with(probe).expect("granted");
    assert_eq!(
        computer.permissions_with(probe).expect("cached grant"),
        first
    );
    assert_eq!(
        fs::read_to_string(helper.with_extension("runs")).unwrap(),
        "run\n"
    );
}

#[test]
fn permission_status_rechecks_after_unlock_with_minimum_run_interval() {
    let directory = TestDirectory::new();
    let helper = fake_permission_helper(
        &directory,
        &format!(
            "if [ -f \"$0.unlocked\" ]; then printf '%s' '{GRANTED}'; else printf '%s' '{LOCKED}'; fi"
        ),
    );
    let computer = Computer::new(&directory.0);
    let probe = || link::probe_permissions(&helper, Duration::from_secs(5));
    let start = Instant::now();
    assert_eq!(
        computer.permissions_with(probe).expect("locked")["sessionLocked"],
        true
    );
    fs::write(helper.with_extension("unlocked"), "").expect("unlock fake session");
    let second = computer.permissions_with(probe).expect("unlocked");
    assert_eq!(second["accessibility"], "granted");
    assert!(
        start.elapsed() >= Duration::from_secs(5),
        "the helper ran twice within five seconds"
    );
}

#[test]
fn permission_status_times_out_and_reaps_helper() {
    let directory = TestDirectory::new();
    let helper = fake_permission_helper(&directory, "echo \"$$\" > \"$0.pid\"\nexec /bin/sleep 10");
    let computer = Computer::new(&directory.0);
    let error = computer
        .permissions_with(|| link::probe_permissions(&helper, Duration::from_secs(5)))
        .expect_err("slow permission check should time out");
    assert_eq!(error.message, krill_protocol::errors::COMPUTER_ERROR);
    assert!(
        error.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains("timed out")
    );
    let pid = fs::read_to_string(helper.with_extension("pid")).unwrap();
    let status = Command::new("/bin/ps")
        .args(["-p", pid.trim(), "-o", "pid="])
        .output()
        .expect("check the test child");
    assert!(status.stdout.is_empty(), "permission helper was not reaped");
}

#[test]
fn permission_status_rejects_oversized_output() {
    let directory = TestDirectory::new();
    let helper = fake_permission_helper(&directory, &format!("printf '%5000s' '{GRANTED}'"));
    let computer = Computer::new(&directory.0);
    let error = computer
        .permissions_with(|| link::probe_permissions(&helper, Duration::from_secs(5)))
        .expect_err("oversized permission response");
    assert!(
        error.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains("size limit")
    );
}
