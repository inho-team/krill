use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::{PermissionsExt, symlink};
use std::os::unix::net::UnixStream;
use std::path::{Path, PathBuf};
use std::process::{self, Child, Command, Stdio};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::thread;
use std::time::{Duration, Instant};

use krill_client::attach::Stream;
use krill_client::connect::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, RunParams, RunResult, TermId};
use krill_protocol::holder::{self, CoreHello, Msg};
use krill_protocol::paths::SessionPaths;

pub(super) const TIMEOUT: Duration = Duration::from_secs(5);
static NEXT: AtomicUsize = AtomicUsize::new(0);

pub(super) struct Daemon {
    home: PathBuf,
    session: String,
    pub(super) paths: SessionPaths,
    pub(super) build_id: String,
    child: Option<Child>,
}

impl Daemon {
    pub(super) fn stopped() -> Self {
        let n = NEXT.fetch_add(1, Ordering::Relaxed);
        let home = PathBuf::from(format!("/tmp/kclient-{}-{n}", process::id()));
        let session = format!("client-{n}");
        fs::create_dir(&home).unwrap();
        let paths = SessionPaths::at(home.clone(), &session);
        let build_id = format!("kclient-build-{}-{n}", process::id());
        Self {
            home,
            session,
            paths,
            build_id,
            child: None,
        }
    }

    pub(super) fn started() -> Self {
        let mut daemon = Self::stopped();
        daemon.child = Some(
            Command::new(daemon_binary())
                .args(["serve", "--build-id", &daemon.build_id])
                .env("KRILL_HOME", &daemon.home)
                .env("KRILL_SESSION", &daemon.session)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .spawn()
                .unwrap(),
        );
        drop(wait_for(|| {
            UnixStream::connect(&daemon.paths.core_sock).ok()
        }));
        daemon
    }

    pub(super) fn options(&self) -> ConnectOptions {
        ConnectOptions {
            paths: self.paths.clone(),
            daemon_exe: self.home.join("unused"),
            autostart: false,
            connect_timeout: TIMEOUT,
        }
    }

    pub(super) fn autostart_options(&self) -> ConnectOptions {
        let script = self.home.join("start");
        symlink(daemon_binary(), self.home.join("krill-daemon")).unwrap();
        fs::write(&script, format!(
            "#!/bin/sh\nprintf '%s\\n' \"$$\" >> \"$KRILL_HOME/launches\"\nexec \"$KRILL_HOME/krill-daemon\" \"$@\" --build-id {}\n",
            self.build_id
        )).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
        ConnectOptions {
            daemon_exe: script,
            autostart: true,
            ..self.options()
        }
    }

    pub(super) fn connect(&self) -> Client {
        Client::connect(&self.options()).unwrap()
    }

    pub(super) fn wait_for_exit(&mut self) {
        let child = self.child.as_mut().unwrap();
        assert!(wait_for(|| child.try_wait().unwrap()).success());
        self.child = None;
    }

    pub(super) fn run(&self, client: &Client, script: &str) -> TermId {
        let result: RunResult = client
            .call(
                api::RUN,
                &RunParams {
                    request_id: None,
                    argv: vec!["/bin/sh".into(), "-c".into(), script.into()],
                    cwd: self.home.clone(),
                    env: Vec::new(),
                    label: None,
                    agent: None,
                    cols: 80,
                    rows: 24,
                },
            )
            .unwrap();
        result.id
    }

    pub(super) fn attach(client: &Client, id: TermId) -> Stream {
        wait_for(|| {
            Stream::open(client, id, 80, 24)
                .map(Some)
                .or_else(|error| match error {
                    ClientError::Unavailable => Ok(None),
                    other => Err(other),
                })
                .unwrap()
        })
    }

    pub(super) fn launch_pids(&self) -> Vec<u32> {
        fs::read_to_string(self.home.join("launches"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| line.parse().ok())
            .collect()
    }

    pub(super) fn serve_pids(&self) -> Vec<u32> {
        let output = Command::new("ps")
            .args(["-ax", "-o", "pid=", "-o", "command="])
            .output()
            .unwrap();
        assert!(output.status.success());
        String::from_utf8_lossy(&output.stdout)
            .lines()
            .filter_map(|line| {
                let mut words = line.split_whitespace();
                let pid = words.next()?.parse().ok()?;
                line.trim_end()
                    .ends_with(&format!(" serve --build-id {}", self.build_id))
                    .then_some(pid)
            })
            .collect()
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        if let Some(mut child) = self.child.take() {
            stop(child.id());
            let deadline = Instant::now() + TIMEOUT;
            while matches!(child.try_wait(), Ok(None)) && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(10));
            }
            if matches!(child.try_wait(), Ok(None)) {
                drop(child.kill());
                drop(child.wait());
            }
        }
        if self.home.join("launches").exists() {
            let pids = self.serve_pids();
            for pid in self
                .launch_pids()
                .into_iter()
                .filter(|pid| pids.contains(pid))
            {
                stop(pid);
            }
            let deadline = Instant::now() + TIMEOUT;
            while self.paths.core_sock.exists() && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(10));
            }
        }
        if let Ok(holders) = fs::read_dir(&self.paths.holders_dir) {
            for holder in holders.flatten() {
                release_holder(&holder.path());
            }
        }
        drop(fs::remove_dir_all(&self.home));
    }
}

pub(super) fn wait_for<T>(mut check: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if let Some(value) = check() {
            return value;
        }
        assert!(Instant::now() < deadline, "fixture operation timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

pub(super) fn stop(pid: u32) {
    drop(
        Command::new("/bin/kill")
            .args(["-TERM", &pid.to_string()])
            .stderr(Stdio::null())
            .status(),
    );
}

fn release_holder(path: &Path) {
    let Ok(mut stream) = UnixStream::connect(path) else {
        return;
    };
    drop(stream.set_read_timeout(Some(TIMEOUT)));
    drop(stream.set_write_timeout(Some(TIMEOUT)));
    let hello = Msg::Hello(CoreHello {
        version: holder::VERSION,
        build_id: "cleanup".into(),
        generation: u64::MAX,
    });
    if stream.write_all(&holder::encode(&hello).unwrap()).is_err() {
        return;
    }
    let mut reader = holder::Reader::new();
    let mut buffer = [0; 4096];
    while let Ok(count) = stream.read(&mut buffer) {
        if count == 0 {
            return;
        }
        reader.push(buffer.get(..count).unwrap());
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

const DAEMON_FILE: &str = if cfg!(windows) {
    "krill-daemon.exe"
} else {
    "krill-daemon"
};

fn daemon_binary() -> &'static Path {
    static BIN: OnceLock<PathBuf> = OnceLock::new();
    BIN.get_or_init(|| {
        if let Some(path) = option_env!("CARGO_BIN_EXE_krill-daemon") {
            return PathBuf::from(path);
        }
        // Cargo exposes CARGO_BIN_EXE only to integration tests in the binary's package.
        // The test binary sits at a different depth under the profile directory
        // depending on Cargo's build-dir layout, so search upward for the daemon.
        let test = std::env::current_exe().unwrap();
        let daemon = test
            .ancestors()
            .skip(1)
            .map(|dir| dir.join(DAEMON_FILE))
            .find(|daemon| daemon.is_file());
        assert!(
            daemon.is_some(),
            "build the workspace binaries first (no {DAEMON_FILE} above {})",
            test.display()
        );
        daemon.unwrap()
    })
}
