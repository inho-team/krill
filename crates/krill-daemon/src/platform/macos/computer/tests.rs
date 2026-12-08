use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::Duration;

use krill_protocol::computer::{ComputerCall, HelperRequest};
use serde_json::json;

use super::Computer;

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
