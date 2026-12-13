//! Runs bridge calls against a daemon in a private session.
#![cfg(unix)]
#![expect(
    clippy::unwrap_used,
    reason = "Test failures identify the failed operation"
)]

use std::fs;
use std::io::{self, Read, Write};
use std::net::{Shutdown, TcpListener};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, LazyLock, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use anyhow::Context;
use flutter_rust_bridge::for_generated::SimpleAsyncRuntime;
use krill_bridge::api::machines::{PairingErrorCode, add_machine, machines, remove_machine};
use krill_bridge::api::session::{Session, connect};
use krill_protocol::holder::{self, CoreHello, Msg};
use krill_protocol::remote::{MAX_OFFER_FAILURES, PairOffer};
use serde_json::{Value, json};

#[path = "bridge/typed_chat.rs"]
mod typed_chat;
#[path = "bridge/typed_doc.rs"]
mod typed_doc;
#[path = "bridge/typed_git.rs"]
mod typed_git;
#[path = "bridge/typed_inbox.rs"]
mod typed_inbox;

const TIMEOUT: Duration = Duration::from_secs(10);
static NEXT: AtomicUsize = AtomicUsize::new(0);
static RPC_RUNTIME: LazyLock<SimpleAsyncRuntime> = LazyLock::new(SimpleAsyncRuntime::default);

#[test]
fn local_connect_call_ls() {
    isolated("local_connect_call_ls", |home| {
        assert_eq!(machines(home.into()).unwrap().first().unwrap().id, "local");
        assert_eq!(rpc(&local(home), "ls", &json!({})), json!({"terms": []}));
    });
}

#[test]
fn attach_reports_replay_and_streams_output() {
    isolated("attach_reports_replay_and_streams_output", |home| {
        let session = local(home);
        let id = rpc(
            &session,
            "run",
            &json!({"argv": ["/bin/sh", "-c", "stty -echo; echo ready; read -r line; sh -c \"$line\"; read -r line"],
                "cwd": home, "cols": 80, "rows": 24, "env": []}),
        )["id"].as_u64().unwrap();
        let id = u32::try_from(id).unwrap();
        let initial = wait_for(|| {
            let screen = rpc(&session, "term.read", &json!({"id": id}));
            (screen["lines"] == json!(["ready"])).then_some(screen)
        });
        let terminal = session.attach(id, 80, 24, None).unwrap();
        assert_eq!(
            terminal.info().replay_bytes,
            initial["next_cursor"].as_u64().unwrap()
        );
        terminal.write(b"echo hi\r".to_vec()).unwrap();
        drop(wait_for(|| {
            let screen = rpc(&session, "term.read", &json!({"id": id}));
            (screen["lines"] == json!(["ready", "hi"])).then_some(screen)
        }));
        terminal.detach();
    });
}

#[test]
fn attach_uses_phone_role() {
    isolated("attach_uses_phone_role", |home| {
        let session = local(home);
        let created = rpc(
            &session,
            "run",
            &json!({"argv": ["/bin/sh"], "cwd": home, "cols": 80, "rows": 24, "env": []}),
        );
        let id = u32::try_from(created["id"].as_u64().unwrap()).unwrap();
        let terminal = session.attach_phone(id, 38, 28, None).unwrap();
        let terms = rpc(&session, "ls", &json!({}));
        assert_eq!(terms["terms"][0]["size"]["mode"], "phone_driving");
        terminal.detach();
    });
}

#[test]
fn event_subscription_close_unblocks_next_and_keeps_session() {
    isolated(
        "event_subscription_close_unblocks_next_and_keeps_session",
        |home| {
            let session = local(home);
            let runtime = Arc::new(SimpleAsyncRuntime::default());
            for _ in 0..24 {
                let sub = Arc::new(session.events().unwrap());
                assert_eq!(
                    serde_json::from_str::<Value>(&runtime.0.block_on(sub.next()).unwrap())
                        .unwrap()["type"],
                    "snapshot"
                );
                let pending = Arc::clone(&sub);
                let read_runtime = Arc::clone(&runtime);
                let (send, receive) = mpsc::channel();
                let reader = thread::spawn(move || {
                    let closed = read_runtime.0.block_on(pending.next()).is_err();
                    let _sent = send.send(closed);
                });
                assert!(receive.recv_timeout(Duration::from_millis(20)).is_err());
                sub.close();
                assert!(receive.recv_timeout(TIMEOUT).unwrap());
                reader.join().unwrap();
            }
            assert_eq!(rpc(&session, "ls", &json!({})), json!({"terms": []}));
        },
    );
}

#[test]
fn pair_and_connect_remote() {
    isolated("pair_and_connect_remote", |home| {
        let machine =
            add_machine(home.into(), offer(home), "server".into(), "desktop".into()).unwrap();
        let remote = connect(home.into(), machine.id.clone(), None).unwrap();
        assert_eq!(rpc(&remote, "ls", &json!({})), json!({"terms": []}));
        let key = Path::new(home).join("keys").join(machine.id);
        assert_eq!(
            fs::metadata(key).unwrap().permissions().mode() & 0o777,
            0o600
        );
    });
}

#[test]
fn reconnect_learns_last_working_address_from_legacy_registry() {
    isolated(
        "reconnect_learns_last_working_address_from_legacy_registry",
        |home| {
            let machine =
                add_machine(home.into(), offer(home), "server".into(), "phone".into()).unwrap();
            let silent = TcpListener::bind("127.0.0.1:0").unwrap();
            silent.set_nonblocking(true).unwrap();
            let registry = Path::new(home).join("machines.json");
            let mut stored: Value = serde_json::from_slice(&fs::read(&registry).unwrap()).unwrap();
            drop(stored[0].as_object_mut().unwrap().remove("last_address"));
            stored[0]["addresses"] = json!([
                silent.local_addr().unwrap().to_string(),
                machine.addresses[0],
            ]);
            fs::write(registry, serde_json::to_vec(&stored).unwrap()).unwrap();

            drop(connect(home.into(), machine.id.clone(), None).unwrap());
            drop(silent.accept().unwrap());
            drop(connect(home.into(), machine.id, None).unwrap());
            assert_eq!(
                silent.accept().unwrap_err().kind(),
                io::ErrorKind::WouldBlock
            );
        },
    );
}

#[test]
fn paired_device_reports_recovery_when_local_storage_fails() {
    isolated(
        "paired_device_reports_recovery_when_local_storage_fails",
        |home| {
            let uri = offer(home);
            fs::write(Path::new(home).join("keys"), b"not a directory").unwrap();
            let error =
                add_machine(home.into(), uri, "server".into(), "desktop".into()).unwrap_err();
            assert_eq!(error.code, PairingErrorCode::RegisteredLocalStoreFailed);
            let devices = rpc(&local(home), "remote.devices", &json!({}));
            assert_eq!(devices["devices"].as_array().unwrap().len(), 1);
            assert_eq!(machines(home.into()).unwrap().len(), 1);
        },
    );
}

#[test]
fn rejected_pairing_returns_daemon_error_code() {
    isolated("rejected_pairing_returns_daemon_error_code", |home| {
        let uri = offer(home);
        let pair = |uri: &str, name: &str| {
            add_machine(home.into(), uri.into(), "server".into(), name.into())
        };
        assert_eq!(
            pair(&uri, "invalid\nname").unwrap_err().code,
            PairingErrorCode::InvalidDeviceName
        );
        drop(pair(&uri, "phone").unwrap());
        assert_eq!(
            pair(&uri, "phone").unwrap_err().code,
            PairingErrorCode::Used
        );

        let mut unknown = PairOffer::parse(&uri).unwrap();
        unknown.secret[0] ^= 1;
        let unknown = unknown.to_uri();
        for _ in 0..MAX_OFFER_FAILURES {
            assert_eq!(
                pair(&unknown, "phone").unwrap_err().code,
                PairingErrorCode::UnknownOffer
            );
        }
        assert_eq!(
            pair(&unknown, "phone").unwrap_err().code,
            PairingErrorCode::RateLimited
        );
    });
}

#[test]
fn slow_pairing_leaves_registry_available() {
    isolated("slow_pairing_leaves_registry_available", |home| {
        let machine =
            add_machine(home.into(), offer(home), "server".into(), "phone".into()).unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let mut slow_offer = PairOffer::parse(&offer(home)).unwrap();
        slow_offer.addresses = vec![listener.local_addr().unwrap().to_string()];

        thread::scope(|scope| {
            let pair = scope.spawn(|| {
                add_machine(
                    home.into(),
                    slow_offer.to_uri(),
                    "slow".into(),
                    "phone".into(),
                )
            });
            let (connection, _) = wait_for(|| listener.accept().ok());
            let (send, receive) = mpsc::channel();
            let _remove = scope.spawn(move || {
                let _sent = send.send(remove_machine(home.into(), machine.id));
            });
            let removed = receive.recv_timeout(Duration::from_secs(2));
            drop(connection);
            assert!(pair.join().unwrap().is_err());
            removed.unwrap().unwrap();
            assert_eq!(machines(home.into()).unwrap().len(), 1);
        });
    });
}

#[test]
fn remove_machine_deletes_key() {
    isolated("remove_machine_deletes_key", |home| {
        let machine =
            add_machine(home.into(), offer(home), "server".into(), "desktop".into()).unwrap();
        let key = Path::new(home).join("keys").join(&machine.id);
        assert!(key.is_file());
        remove_machine(home.into(), machine.id).unwrap();
        assert!(!key.exists());
        assert_eq!(machines(home.into()).unwrap().len(), 1);
    });
}

#[test]
fn repairing_same_daemon_replaces_registry_entry_and_deletes_key() {
    isolated(
        "repairing_same_daemon_replaces_registry_entry_and_deletes_key",
        |home| {
            let previous =
                add_machine(home.into(), offer(home), "before".into(), "phone".into()).unwrap();
            let previous_key = Path::new(home).join("keys").join(&previous.id);
            assert!(previous_key.is_file());

            let replacement =
                add_machine(home.into(), offer(home), "after".into(), "phone".into()).unwrap();
            let entries = machines(home.into()).unwrap();
            assert_eq!(entries.len(), 2);
            assert_eq!(entries[1].id, replacement.id);
            assert_eq!(entries[1].name, "after");
            assert!(!previous_key.exists());
            let session = connect(home.into(), replacement.id, None).unwrap();
            assert_eq!(rpc(&session, "ls", &json!({})), json!({"terms": []}));
        },
    );
}

#[test]
fn rpc_error_string_format() {
    isolated("rpc_error_string_format", |home| {
        let error = RPC_RUNTIME
            .0
            .block_on(local(home).call("made.up".into(), "{}".into()))
            .unwrap_err();
        assert!(error.to_string().starts_with("rpc:-32601:"));
    });
}

fn offer(home: &str) -> String {
    let session = local(home);
    drop(rpc(
        &session,
        "remote.enable",
        &json!({"listen": "127.0.0.1:0"}),
    ));
    rpc(&session, "remote.pairOffer", &json!({}))
        .get("uri")
        .unwrap()
        .as_str()
        .unwrap()
        .into()
}

fn rpc(session: &Session, method: &str, params: &Value) -> Value {
    let response = RPC_RUNTIME
        .0
        .block_on(session.call(method.into(), params.to_string()))
        .unwrap();
    serde_json::from_str(&response).unwrap()
}

fn local(home: &str) -> Session {
    connect(
        home.into(),
        "local".into(),
        Some(daemon_exe().to_string_lossy().into_owned()),
    )
    .unwrap()
}

fn daemon_exe() -> PathBuf {
    // The test binary sits at a different depth under the profile directory
    // depending on Cargo's build-dir layout, so search upward for the daemon.
    let test = std::env::current_exe().unwrap();
    let daemon = test
        .ancestors()
        .skip(1)
        .map(|dir| dir.join("krill-daemon"))
        .find(|daemon| daemon.is_file());
    assert!(daemon.is_some(), "no krill-daemon above {}", test.display());
    daemon.unwrap()
}

fn isolated(name: &str, test: impl FnOnce(&str)) {
    if let Ok(home) = std::env::var("KRILL_BRIDGE_TEST_HOME") {
        test(&home);
        return;
    }
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let home = PathBuf::from(format!("/tmp/kbr-{}-{n}", std::process::id()));
    fs::create_dir(&home).unwrap();
    let mut daemon = Daemon { home, child: None };
    daemon.child = Some(
        Command::new(daemon_exe())
            .arg("serve")
            .env("KRILL_HOME", &daemon.home)
            .env("KRILL_SESSION", "default")
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let socket = daemon.home.join("sessions/default/core.sock");
    wait_for(|| socket.exists().then_some(()));
    let status = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", name, "--nocapture"])
        .env("KRILL_BRIDGE_TEST_HOME", &daemon.home)
        .env("KRILL_HOME", &daemon.home)
        .env("KRILL_SESSION", "default")
        .status()
        .unwrap();
    daemon.release_holders();
    assert!(status.success());
}

fn wait_for<T>(mut check: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if let Some(value) = check() {
            return value;
        }
        assert!(Instant::now() < deadline, "fixture timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

struct Daemon {
    home: PathBuf,
    child: Option<Child>,
}

impl Daemon {
    fn release_holders(&self) {
        let directory = self.home.join("sessions/default/holders");
        for entry in fs::read_dir(&directory).unwrap() {
            let path = entry.unwrap().path();
            release_holder(&path)
                .with_context(|| format!("release test holder at {}", path.display()))
                .unwrap();
            wait_for(|| (!path.exists()).then_some(()));
        }
    }
}

fn release_holder(path: &Path) -> anyhow::Result<()> {
    let mut stream = match UnixStream::connect(path) {
        Ok(stream) => stream,
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
            ) =>
        {
            return Ok(());
        }
        Err(error) => return Err(error.into()),
    };
    stream.set_read_timeout(Some(TIMEOUT))?;
    stream.set_write_timeout(Some(TIMEOUT))?;
    // Only take over holders in this fixture's private session.
    let hello = Msg::Hello(CoreHello {
        version: holder::VERSION,
        build_id: "bridge-test-cleanup".into(),
        generation: u64::MAX,
    });
    stream.write_all(&holder::encode(&hello)?)?;
    let mut reader = holder::Reader::new();
    let mut buf = [0; 4096];
    loop {
        let count = stream.read(&mut buf)?;
        if count == 0 {
            return Ok(());
        }
        reader.push(buf.get(..count).unwrap());
        if let Some(Msg::Welcome(welcome)) = reader.next()? {
            for term in welcome.terms {
                let release = Msg::Release { term: term.term };
                stream.write_all(&holder::encode(&release)?)?;
            }
            // Keep reading so replay can finish while the holder handles Release.
            stream.shutdown(Shutdown::Write)?;
            let _drained = io::copy(&mut stream, &mut io::sink())?;
            return Ok(());
        }
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        if let Some(child) = &mut self.child
            && matches!(child.try_wait(), Ok(None))
        {
            drop(
                Command::new("/bin/kill")
                    .args(["-TERM", &child.id().to_string()])
                    .status(),
            );
            let _exit = wait_for(|| child.try_wait().unwrap());
        }
        drop(fs::remove_dir_all(&self.home));
    }
}
