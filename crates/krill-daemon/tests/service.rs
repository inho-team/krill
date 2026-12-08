//! Service configuration and isolated measurement tests.
#![cfg(any(target_os = "macos", target_os = "linux"))]

use std::fs::{self, DirBuilder};
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::process::{self, Child, Command};
use std::thread;
use std::time::{Duration, Instant};

use krill_daemon::{memory, service};
use krill_protocol::api::{
    self, DaemonInfoResult, DaemonMemoryResult, Empty, KillParams, RunParams, RunResult,
};
use krill_protocol::paths::SessionPaths;

#[path = "../src/memory/measure_client.rs"]
mod measure_client;
mod platform {
    pub(crate) use std::os::unix::net::UnixStream as Stream;
}

use measure_client::{Client, TIMEOUT};

#[test]
fn plist_has_fixed_label_and_aqua() {
    let plist = service::launchd::plist(Path::new("/a & b/krill-daemon"), Path::new("/home/test"));
    for entry in [
        "<key>Label</key><string>dev.krill.daemon</string>",
        "<key>LimitLoadToSessionType</key><string>Aqua</string>",
        "<key>ProcessType</key><string>Interactive</string>",
        "<key>RunAtLoad</key><true/>",
        "<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>",
        "<key>AbandonProcessGroup</key><true/>",
        "<string>/a &amp; b/krill-daemon</string><string>serve</string>",
        "<key>KRILL_MANAGED</key><string>1</string>",
        "<string>/home/test/.krill/logs/daemon.log</string>",
    ] {
        assert!(plist.contains(entry), "{entry}");
    }
}

#[test]
fn unit_uses_killmode_process() {
    let unit = service::systemd::unit(Path::new("/a % $ b/krill-daemon"));
    assert!(unit.contains("KillMode=process\n"));
    assert!(unit.contains("ExecStart=\":/a %% $ b/krill-daemon\" serve\n"));
    assert!(unit.contains("Restart=on-failure\n"));
    assert!(unit.contains("Environment=KRILL_MANAGED=1\n"));
}

#[test]
fn service_install_dry_run_prints_commands() {
    let home = std::env::temp_dir().join(format!("krill-service-{}", process::id()));
    for (action, macos, linux) in [
        (
            "install",
            "launchctl bootstrap gui/",
            "systemctl --user daemon-reload",
        ),
        (
            "uninstall",
            "launchctl bootout gui/",
            "systemctl --user disable --now krill.service",
        ),
        (
            "status",
            "launchctl print gui/",
            "systemctl --user status krill.service",
        ),
    ] {
        let output = Command::new(env!("CARGO_BIN_EXE_krill-daemon"))
            .args(["service", action])
            .env("KRILL_SERVICE_DRY_RUN", "1")
            .env("HOME", &home)
            .output()
            .unwrap();
        assert!(output.status.success(), "{:?}", output.stderr);
        let stdout = String::from_utf8(output.stdout).unwrap();
        let command = if cfg!(target_os = "macos") {
            macos
        } else {
            linux
        };
        assert!(stdout.contains(command), "{stdout}");
        if action == "install" && cfg!(target_os = "linux") {
            assert!(stdout.contains("systemctl --user enable --now krill.service"));
        }
    }
    assert!(!home.exists());
}

#[test]
fn memory_sample_self_is_positive() {
    let sample = memory::sample(process::id()).unwrap();
    assert!(sample.rss_kib > 0);
    assert!(sample.footprint_kib.or(sample.pss_kib).unwrap() > 0);
}

#[test]
fn daemon_memory_rpc_lists_core_and_holders() {
    let (mut daemon, mut client) = Daemon::start();
    let term: RunResult = client
        .call(
            api::RUN,
            RunParams {
                request_id: None,
                argv: vec![
                    "/bin/bash".into(),
                    "--noprofile".into(),
                    "--norc".into(),
                    "-c".into(),
                    r#"while [ -d "$PWD" ]; do read -rt 1 line; done"#.into(),
                ],
                cwd: daemon.home.clone(),
                env: vec![("BASH_ENV".into(), "/dev/null".into())],
                label: None,
                agent: None,
                cols: 80,
                rows: 24,
            },
        )
        .unwrap();
    let info: DaemonInfoResult = client.call(api::DAEMON_INFO, Empty {}).unwrap();
    let snapshot: DaemonMemoryResult = client.call(api::DAEMON_MEMORY, Empty {}).unwrap();
    daemon.stop(&mut client, term.id);
    assert_eq!(snapshot.core.pid, info.pid);
    assert!(snapshot.core.sample.rss_kib > 0);
    let [holder] = snapshot.holders.as_slice() else {
        panic!("expected one holder")
    };
    let [holder_info] = info.holders.as_slice() else {
        panic!("expected one holder")
    };
    assert_eq!(holder.process.pid, holder_info.pid);
    assert_eq!(holder.build, "memory-test");
    assert!(holder.process.sample.rss_kib > 0);
    let (total, other, core, holder) = if cfg!(target_os = "macos") {
        (
            snapshot.total_footprint_kib,
            snapshot.total_pss_kib,
            snapshot.core.sample.footprint_kib,
            holder.process.sample.footprint_kib,
        )
    } else {
        (
            snapshot.total_pss_kib,
            snapshot.total_footprint_kib,
            snapshot.core.sample.pss_kib,
            holder.process.sample.pss_kib,
        )
    };
    assert_eq!(other, None);
    assert_eq!(total, Some(core.unwrap() + holder.unwrap()));
    assert!(total.unwrap() > 0);
}

struct Daemon {
    home: PathBuf,
    paths: SessionPaths,
    child: Option<Child>,
}

#[expect(
    clippy::unwrap_used,
    reason = "Fixture setup and cleanup fail at the operation that broke"
)]
impl Daemon {
    fn start() -> (Self, Client) {
        let home = PathBuf::from(format!("/tmp/krill-memory-test-{}", process::id()));
        DirBuilder::new().mode(0o700).create(&home).unwrap();
        let paths = SessionPaths::at(home.clone(), "rpc");
        let mut daemon = Self {
            home,
            paths,
            child: None,
        };
        daemon.child = Some(
            Command::new(env!("CARGO_BIN_EXE_krill-daemon"))
                .args(["serve", "--build-id", "memory-test"])
                .env("KRILL_HOME", &daemon.home)
                .env("KRILL_SESSION", "rpc")
                .spawn()
                .unwrap(),
        );
        let deadline = Instant::now() + TIMEOUT;
        loop {
            if let Ok(mut client) = Client::connect(&daemon.paths.core_sock) {
                client.hello().unwrap();
                return (daemon, client);
            }
            assert!(Instant::now() < deadline, "test daemon never listened");
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn stop(&mut self, client: &mut Client, id: api::TermId) {
        let _: Empty = client
            .call(api::KILL, KillParams { id, signal: None })
            .unwrap();
        let deadline = Instant::now() + TIMEOUT;
        while fs::read_dir(&self.paths.holders_dir)
            .unwrap()
            .next()
            .is_some()
        {
            assert!(Instant::now() < deadline, "test holder never exited");
            thread::sleep(Duration::from_millis(10));
        }
        let _: Empty = client.call(api::DAEMON_STOP, Empty {}).unwrap();
        let child = self.child.as_mut().unwrap();
        let deadline = Instant::now() + TIMEOUT;
        loop {
            if let Some(status) = child.try_wait().unwrap() {
                self.child = None;
                assert!(status.success());
                return;
            }
            assert!(Instant::now() < deadline, "test daemon never exited");
            thread::sleep(Duration::from_millis(10));
        }
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.home));
        if let Some(mut child) = self.child.take() {
            drop(child.kill());
            drop(child.wait());
        }
    }
}

#[test]
fn measure_runs_end_to_end() {
    let output = Command::new(env!("CARGO_BIN_EXE_krill-daemon"))
        .args(["measure", "--quick"])
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{:?}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).unwrap();
    for label in [
        "2 terminals",
        "idle",
        "tail full",
        "core",
        "holder",
        "150 MB",
        "PASS",
    ] {
        assert!(stdout.contains(label), "{stdout}");
    }
}
