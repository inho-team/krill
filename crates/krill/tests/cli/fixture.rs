use std::fs;
use std::io::{BufRead, BufReader};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::{self, Child, ChildStdout, Command, ExitStatus, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use krill_client::{Client, ConnectOptions};
use krill_daemon::lock::CoreLock;
use krill_protocol::api::{self, DaemonInfoResult, Empty, TermInfo};
use krill_protocol::paths::SessionPaths;
use serde::de::DeserializeOwned;

pub(super) const TIMEOUT: Duration = Duration::from_secs(8);
static NEXT: AtomicUsize = AtomicUsize::new(0);

pub(super) struct Fixture {
    pub(super) home: PathBuf,
    wrapper: PathBuf,
    daemon: PathBuf,
    session: String,
    pub(super) paths: SessionPaths,
}

impl Fixture {
    pub(super) fn new() -> Self {
        Self::with_session(None)
    }

    pub(super) fn with_session(session: Option<String>) -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kcli-{}-{n}", process::id()));
        fs::create_dir(&home).unwrap();
        let session = session.unwrap_or_else(|| format!("cli-{n}"));
        let paths = SessionPaths::at(home.clone(), &session);
        let wrapper = home.join("serve");
        fs::write(
            &wrapper,
            "#!/bin/sh\nexec \"$KRILL_TEST_REAL_DAEMON\" \"$@\" --build-id \"$KRILL_TEST_BUILD_ID\"\n",
        )
        .unwrap();
        fs::set_permissions(&wrapper, fs::Permissions::from_mode(0o700)).unwrap();
        let daemon = PathBuf::from(env!("CARGO_BIN_EXE_krill")).with_file_name("krill-daemon");
        Self {
            home,
            wrapper,
            daemon,
            session,
            paths,
        }
    }

    pub(super) fn cli(&self) -> Command {
        let mut command = Command::new(env!("CARGO_BIN_EXE_krill"));
        let _ = command
            .env("HOME", &self.home)
            .env("KRILL_HOME", &self.home)
            .env("KRILL_SESSION", &self.session)
            .env("KRILL_DAEMON_EXE", &self.wrapper)
            .env("KRILL_TEST_REAL_DAEMON", &self.daemon)
            .env("KRILL_TEST_BUILD_ID", "cli-test")
            .stdin(Stdio::null());
        command
    }

    pub(super) fn ok(&self, args: &[&str]) -> String {
        text(self.cli().args(args).output().unwrap())
    }

    pub(super) fn run(&self, script: &str) -> String {
        assert!(
            self.daemon.is_file(),
            "Build krill-daemon with cargo build -p krill-daemon before testing the CLI"
        );
        self.ok(&[
            "run",
            "--label",
            "시험 터미널",
            "--",
            "/bin/sh",
            "-c",
            script,
        ])
        .trim()
        .into()
    }

    pub(super) fn attach(&self, id: &str) -> ChildGuard {
        ChildGuard(
            self.cli()
                .args(["attach", id, "--no-raw"])
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .spawn()
                .unwrap(),
        )
    }

    pub(super) fn term(&self) -> TermInfo {
        json_result::<api::LsResult>(&self.ok(&["ls", "--json"]))
            .terms
            .pop()
            .unwrap()
    }

    pub(super) fn info(&self) -> DaemonInfoResult {
        let client = self.client().unwrap();
        client.call(api::DAEMON_INFO, &Empty {}).unwrap()
    }

    pub(super) fn client(&self) -> Result<Client, krill_client::ClientError> {
        let mut options = ConnectOptions::new(self.paths.clone(), self.daemon.clone());
        options.autostart = false;
        options.connect_timeout = Duration::from_millis(250);
        Client::connect(&options)
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        if let Ok(client) = self.client() {
            kill_terminals(&client);
            wait_cleanup(|| {
                self.paths
                    .holders_dir
                    .read_dir()
                    .is_ok_and(|mut entries| entries.next().is_some())
            });
            drop(client.call_with_timeout::<_, Empty>(api::DAEMON_STOP, &Empty {}, TIMEOUT));
        }
        // The daemon removes its socket before the final state flush.
        let _lock = if self.paths.core_lock.is_file() {
            let Ok(lock) = CoreLock::acquire(&self.paths.core_lock, Some(TIMEOUT)) else {
                return;
            };
            Some(lock)
        } else {
            None
        };
        drop(fs::remove_dir_all(&self.home));
    }
}

fn kill_terminals(client: &Client) {
    let Ok(terms) = client.call_with_timeout::<_, api::LsResult>(api::LS, &Empty {}, TIMEOUT)
    else {
        return;
    };
    for term in terms.terms {
        let params = api::KillParams {
            id: term.id,
            signal: Some(9),
        };
        drop(client.call_with_timeout::<_, Empty>(api::KILL, &params, TIMEOUT));
    }
}

fn wait_cleanup(mut active: impl FnMut() -> bool) {
    let deadline = Instant::now() + TIMEOUT;
    while active() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(10));
    }
}

pub(super) struct ChildGuard(pub(super) Child);

impl ChildGuard {
    pub(super) fn wait(&mut self) -> ExitStatus {
        let mut status = None;
        until(|| {
            status = self.0.try_wait().unwrap();
            status.is_some()
        });
        status.unwrap()
    }
}

impl Drop for ChildGuard {
    fn drop(&mut self) {
        drop(self.0.kill());
        drop(self.0.wait());
    }
}

pub(super) fn text(result: Output) -> String {
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    String::from_utf8(result.stdout).unwrap()
}

pub(super) fn json<T: DeserializeOwned>(value: &str) -> T {
    serde_json::from_str(value).unwrap()
}

pub(super) fn until(mut ready: impl FnMut() -> bool) {
    let started = Instant::now();
    while !ready() {
        assert!(started.elapsed() < TIMEOUT, "condition timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

pub(super) struct Lines(Receiver<String>);

impl Lines {
    pub(super) fn new(pipe: ChildStdout) -> Self {
        let (send, receive) = mpsc::channel();
        let _reader = thread::spawn(move || {
            drop(
                BufReader::new(pipe)
                    .lines()
                    .try_for_each(|line| send.send(line.unwrap())),
            );
        });
        Self(receive)
    }

    pub(super) fn next(&self) -> String {
        self.0.recv_timeout(TIMEOUT).unwrap()
    }

    pub(super) fn wait_for(&self, needle: &str) {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            let line = self
                .0
                .recv_timeout(deadline.saturating_duration_since(Instant::now()))
                .unwrap();
            if line.contains(needle) {
                return;
            }
        }
    }
}

pub(super) fn json_result<T: DeserializeOwned>(value: &str) -> T {
    let mut response: serde_json::Value = json(value);
    assert_eq!(response.get("ok"), Some(&serde_json::Value::Bool(true)));
    serde_json::from_value(response.get_mut("result").unwrap().take()).unwrap()
}
