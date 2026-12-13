//! Desktop daemon calls against a daemon in a private session.
#![cfg(unix)]
#![expect(
    clippy::unwrap_used,
    reason = "Test failures identify the failed operation"
)]

use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use futures::StreamExt;
use krill_client::Client;
use krill_client::attach::Stream;
use krill_desktop::daemon::{self, TermEntry};
use krill_desktop::feed::{self, FeedState};
use krill_desktop::grid::TermGrid;
use krill_desktop::input;
use krill_protocol::api::{self, Empty, KillParams};
use krill_protocol::paths::SessionPaths;

static NEXT: AtomicU32 = AtomicU32::new(0);
const TIMEOUT: Duration = Duration::from_secs(10);

struct Daemon {
    home: PathBuf,
    child: Child,
}

impl Drop for Daemon {
    fn drop(&mut self) {
        drop(
            Command::new("/bin/kill")
                .args(["-TERM", &self.child.id().to_string()])
                .status(),
        );
        let deadline = Instant::now() + TIMEOUT;
        while matches!(self.child.try_wait(), Ok(None)) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        drop(fs::remove_dir_all(&self.home));
    }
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

fn wait_for<T>(mut probe: impl FnMut() -> Option<T>) -> T {
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if let Some(value) = probe() {
            return value;
        }
        assert!(Instant::now() < deadline, "timed out");
        thread::sleep(Duration::from_millis(20));
    }
}

fn isolated() -> (Daemon, Client) {
    let n = NEXT.fetch_add(1, Ordering::Relaxed);
    let home = PathBuf::from(format!("/tmp/kdk-{}-{n}", std::process::id()));
    fs::create_dir(&home).unwrap();
    let child = Command::new(daemon_exe())
        .arg("serve")
        .env("KRILL_HOME", &home)
        .env("KRILL_SESSION", "default")
        .stdout(Stdio::null())
        .spawn()
        .unwrap();
    let daemon = Daemon { home, child };
    let paths = SessionPaths::at(daemon.home.clone(), "default");
    wait_for(|| paths.core_sock.exists().then_some(()));
    let client = daemon::connect_at(paths, daemon_exe()).unwrap();
    (daemon, client)
}

#[test]
fn spawn_then_list_shows_running_shell() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 80, 24).unwrap();
    let listed: Vec<TermEntry> = daemon::terminals(&client).unwrap();
    let entry = listed.iter().find(|entry| entry.id == id).unwrap();
    assert!(entry.running);
    assert_eq!(entry.title, format!("터미널 {id}"));
    // An interactive shell ignores the default SIGTERM once it has started,
    // so only SIGKILL ends it regardless of how far startup got.
    let _: Empty = client
        .call(
            api::KILL,
            &KillParams {
                id,
                signal: Some(9),
            },
        )
        .unwrap();
    wait_for(|| {
        let listed = daemon::terminals(&client).unwrap();
        (!listed.iter().any(|entry| entry.id == id && entry.running)).then_some(())
    });
}

#[test]
fn attach_feed_renders_echo() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 40, 6).unwrap();
    let stream = Arc::new(Stream::open(&client, id, 40, 6).unwrap());
    let grid = Arc::new(Mutex::new(TermGrid::new(6, 40)));
    let (notify, mut changes) = futures::channel::mpsc::unbounded();
    let feed = feed::start(Arc::clone(&stream), Arc::clone(&grid), notify).unwrap();
    stream.write_input(b"printf 'krill-%s\\n' ok\r").unwrap();
    let shown = |grid: &TermGrid| {
        grid.lines().iter().any(|line| {
            line.iter()
                .map(|run| run.text.as_str())
                .collect::<String>()
                .contains("krill-ok")
        })
    };
    wait_for(|| shown(&grid.lock().unwrap()).then_some(()));
    assert!(futures::executor::block_on(changes.next()).is_some());
    stream.write_input(b"exit\r").unwrap();
    wait_for(|| matches!(*feed.state.lock().unwrap(), FeedState::Ended(_)).then_some(()));
}

#[test]
fn writer_delivers_input_off_the_caller_thread() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 40, 6).unwrap();
    let stream = Arc::new(Stream::open(&client, id, 40, 6).unwrap());
    let grid = Arc::new(Mutex::new(TermGrid::new(6, 40)));
    let (notify, _changes) = futures::channel::mpsc::unbounded();
    let feed = feed::start(Arc::clone(&stream), Arc::clone(&grid), notify.clone()).unwrap();
    let writer = input::start(Arc::clone(&stream), notify).unwrap();
    writer.send(b"printf 'w-%s\\n' ok\r".to_vec()).unwrap();
    wait_for(|| {
        let grid = grid.lock().unwrap();
        grid.lines()
            .iter()
            .any(|line| {
                line.iter()
                    .map(|run| run.text.as_str())
                    .collect::<String>()
                    .contains("w-ok")
            })
            .then_some(())
    });
    assert_eq!(writer.error(), None);
    writer.send(b"exit\r".to_vec()).unwrap();
    // Waiting for the shell to end keeps its holder from outliving the test daemon.
    wait_for(|| matches!(*feed.state.lock().unwrap(), FeedState::Ended(_)).then_some(()));
}
