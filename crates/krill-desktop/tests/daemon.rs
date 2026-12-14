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
use futures::channel::mpsc::UnboundedReceiver;
use krill_client::attach::Stream;
use krill_client::layout::{edit, new_layout_id, save};
use krill_client::watch::{Connector, Phase, WatchSnapshot};
use krill_client::{Client, ConnectOptions};
use krill_desktop::actions::{self, ActionKind, Finished, PaneRef, PendingAction};
use krill_desktop::clipboard::paste_bytes;
use krill_desktop::daemon;
use krill_desktop::feed::{self, FeedState};
use krill_desktop::grid::TermGrid;
use krill_desktop::grid::selection::{Point, Selection, Unit};
use krill_desktop::input;
use krill_desktop::machine::{self, Machine};
use krill_desktop::model;
use krill_desktop::terminal_view;
use krill_protocol::api::{self, Empty, KillParams, LsResult, TermState};
use krill_protocol::layout::{LAYOUT_GET, Layout, SplitDir};
use krill_protocol::paths::SessionPaths;

static NEXT: AtomicU32 = AtomicU32::new(0);
const TIMEOUT: Duration = Duration::from_secs(10);

struct Daemon {
    home: PathBuf,
    child: Child,
}

impl Daemon {
    /// Sends SIGTERM to this fixture's own child and waits for it to exit.
    fn stop(&mut self) {
        if matches!(self.child.try_wait(), Ok(Some(_))) {
            return;
        }
        drop(
            Command::new("/bin/kill")
                .args(["-TERM", &self.child.id().to_string()])
                .status(),
        );
        let deadline = Instant::now() + TIMEOUT;
        while matches!(self.child.try_wait(), Ok(None)) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn paths(&self) -> SessionPaths {
        SessionPaths::at(self.home.clone(), "default")
    }
}

impl Drop for Daemon {
    fn drop(&mut self) {
        self.stop();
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
    let paths = daemon.paths();
    wait_for(|| paths.core_sock.exists().then_some(()));
    let client = daemon::connect_at(paths, daemon_exe()).unwrap();
    (daemon, client)
}

/// Connects to the fixture's daemon without ever starting a new one.
fn connector(daemon: &Daemon) -> Connector {
    let mut options = ConnectOptions::new(daemon.paths(), daemon_exe());
    options.autostart = false;
    Box::new(move || Client::connect(&options))
}

/// Waits until a snapshot from `updates` satisfies `done`.
fn wait_for_snapshot(
    updates: &mut UnboundedReceiver<WatchSnapshot>,
    mut done: impl FnMut(&WatchSnapshot) -> bool,
) -> WatchSnapshot {
    wait_for(|| {
        let mut found = None;
        while let Ok(snapshot) = updates.try_recv() {
            if done(&snapshot) {
                found = Some(snapshot);
            }
        }
        found
    })
}

fn running(client: &Client, id: api::TermId) -> bool {
    let listed: LsResult = client.call(api::LS, &Empty {}).unwrap();
    listed
        .terms
        .iter()
        .any(|info| info.id == id && matches!(info.state, TermState::Starting | TermState::Running))
}

#[test]
fn spawn_then_list_shows_running_shell() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 80, 24).unwrap();
    let listed: LsResult = client.call(api::LS, &Empty {}).unwrap();
    let info = listed.terms.iter().find(|info| info.id == id).unwrap();
    assert!(running(&client, id));
    assert_eq!(model::terminal_title(info), format!("터미널 {id}"));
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
    wait_for(|| (!running(&client, id)).then_some(()));
}

#[test]
fn machine_receives_layout_set_by_other_client() {
    let (daemon, client) = isolated();
    let mut machine = Machine::start(connector(&daemon)).unwrap();
    let mut updates = machine.take_updates().unwrap();
    let live = wait_for_snapshot(&mut updates, |snapshot| {
        snapshot.phase == Phase::Live && snapshot.layout_json.is_some()
    });
    assert_eq!(
        machine::parse_layout(&live).map(|layout| layout.spaces.len()),
        Some(0)
    );
    let base: Layout = client.call(LAYOUT_GET, &Empty {}).unwrap();
    let add = edit::add_space("/tmp", "작업", new_layout_id().unwrap(), None);
    let saved = save::apply(&client, &base, &add).unwrap();
    assert_eq!(saved.spaces.len(), 1);
    let snapshot = wait_for_snapshot(&mut updates, |snapshot| {
        machine::parse_layout(snapshot).is_some_and(|layout| layout.spaces.len() == 1)
    });
    assert_eq!(snapshot.phase, Phase::Live);
    assert!(machine.client().is_some());
}

#[test]
fn machine_reports_reconnecting_after_daemon_stops() {
    let (mut daemon, client) = isolated();
    let mut machine = Machine::start(connector(&daemon)).unwrap();
    let mut updates = machine.take_updates().unwrap();
    let live = wait_for_snapshot(&mut updates, |snapshot| snapshot.phase == Phase::Live);
    drop(client);
    daemon.stop();
    let lost = wait_for_snapshot(&mut updates, |snapshot| {
        snapshot.phase == Phase::Reconnecting
    });
    assert_eq!(lost.generation, live.generation);
    assert!(machine.client().is_none());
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
fn dropped_attachment_detaches_idle_terminal() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 40, 6).unwrap();
    let attachment = terminal_view::attach(&client, id).unwrap();
    let feed = attachment.feed().clone();
    drop(attachment);
    // The idle shell prints nothing, so only the detach can end the reader.
    wait_for(|| matches!(*feed.state.lock().unwrap(), FeedState::Ended(_)).then_some(()));
    assert!(running(&client, id));
    let _: Empty = client
        .call(
            api::KILL,
            &KillParams {
                id,
                signal: Some(9),
            },
        )
        .unwrap();
    wait_for(|| (!running(&client, id)).then_some(()));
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

fn running_ids(client: &Client) -> Vec<api::TermId> {
    let listed: LsResult = client.call(api::LS, &Empty {}).unwrap();
    listed
        .terms
        .iter()
        .filter(|info| matches!(info.state, TermState::Starting | TermState::Running))
        .map(|info| info.id)
        .collect()
}

fn opened(client: &Client, pending: &mut PendingAction, base: &Layout) -> (api::TermId, Layout) {
    match actions::run(client, pending, base, false).unwrap() {
        Finished::Opened { term, layout, .. } => Some((term, layout)),
        Finished::Closed { .. } => None,
    }
    .unwrap()
}

fn closed(client: &Client, pending: &mut PendingAction, base: &Layout) -> Layout {
    match actions::run(client, pending, base, false).unwrap() {
        Finished::Closed { layout, .. } => Some(layout),
        Finished::Opened { .. } => None,
    }
    .unwrap()
}

#[test]
fn new_tab_split_close_leaves_no_terminals() {
    let (_daemon, client) = isolated();
    let base: Layout = client.call(LAYOUT_GET, &Empty {}).unwrap();
    let space = new_layout_id().unwrap();
    let layout = save::apply(&client, &base, &actions::new_space("/tmp", space.clone())).unwrap();
    assert_eq!(layout.spaces[0].name, "tmp");

    let tab = new_layout_id().unwrap();
    let mut new_tab = PendingAction::new(ActionKind::NewTab {
        space,
        tab: tab.clone(),
        cwd: "/tmp".into(),
    })
    .unwrap();
    let (first, layout) = opened(&client, &mut new_tab, &layout);
    let root = layout.spaces[0].tabs[0].root.clone();
    assert_eq!(edit::panes(&root), vec![(vec![], Some(first))]);

    let mut split = PendingAction::new(ActionKind::Split {
        tab: tab.clone(),
        pane: PaneRef {
            path: Vec::new(),
            term: Some(first),
            root,
        },
        dir: SplitDir::Row,
        cwd: "/tmp".into(),
    })
    .unwrap();
    let (second, layout) = opened(&client, &mut split, &layout);
    let root = layout.spaces[0].tabs[0].root.clone();
    assert_eq!(
        edit::panes(&root),
        vec![(vec![0], Some(first)), (vec![1], Some(second))]
    );

    let mut close_pane = PendingAction::new(ActionKind::Close {
        tab: tab.clone(),
        pane: Some(PaneRef {
            path: vec![1],
            term: Some(second),
            root,
        }),
    })
    .unwrap();
    let layout = closed(&client, &mut close_pane, &layout);
    assert_eq!(
        edit::panes(&layout.spaces[0].tabs[0].root),
        vec![(vec![], Some(first))]
    );

    let mut close_tab = PendingAction::new(ActionKind::Close { tab, pane: None }).unwrap();
    let layout = closed(&client, &mut close_tab, &layout);
    assert_eq!(layout.spaces[0].tabs, []);

    let deadline = Instant::now() + TIMEOUT;
    let mut left = running_ids(&client);
    while !left.is_empty() && Instant::now() < deadline {
        thread::sleep(Duration::from_millis(50));
        left = running_ids(&client);
    }
    // A shell that ignored the close must still not outlive the test daemon.
    for &id in &left {
        let _: Empty = client
            .call(
                api::KILL,
                &KillParams {
                    id,
                    signal: Some(9),
                },
            )
            .unwrap();
    }
    assert!(left.is_empty(), "terminals still running: {left:?}");
}

/// Kills its shell when dropped, even when the test panics first, because a
/// holder outlives the daemon that started it.
struct Shell<'a> {
    client: &'a Client,
    id: api::TermId,
}

impl Drop for Shell<'_> {
    fn drop(&mut self) {
        let killed: Result<Empty, _> = self.client.call(
            api::KILL,
            &KillParams {
                id: self.id,
                signal: Some(9),
            },
        );
        if killed.is_err() {
            return;
        }
        let deadline = Instant::now() + TIMEOUT;
        while running(self.client, self.id) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
    }
}

fn screen_text(grid: &TermGrid) -> Vec<String> {
    grid.lines()
        .iter()
        .map(|line| line.iter().map(|run| run.text.as_str()).collect())
        .collect()
}

/// Reads every history and screen line through a selection.
fn all_text(grid: &mut TermGrid) -> String {
    let (rows, cols) = grid.size();
    let end = grid.history_len() + usize::from(rows) - 1;
    let selection = Selection {
        anchor: Point { line: 0, col: 0 },
        head: Point {
            line: end,
            col: cols - 1,
        },
        unit: Unit::Cell,
    };
    grid.selection_text(&selection)
}

#[test]
fn reattach_rebuilds_scrollback_from_replay() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 80, 24).unwrap();
    let shell = Shell {
        client: &client,
        id,
    };
    let stream = Arc::new(Stream::open(&client, id, 80, 24).unwrap());
    let grid = Arc::new(Mutex::new(TermGrid::new(24, 80)));
    let (notify, _changes) = futures::channel::mpsc::unbounded();
    let feed = feed::start(Arc::clone(&stream), Arc::clone(&grid), notify).unwrap();
    stream.write_input(b"seq 1 3000; echo seq-done\r").unwrap();
    wait_for(|| {
        let grid = grid.lock().unwrap();
        screen_text(&grid)
            .iter()
            .any(|line| line.trim_end() == "seq-done")
            .then_some(())
    });
    drop(stream.detach());
    wait_for(|| matches!(*feed.state.lock().unwrap(), FeedState::Ended(_)).then_some(()));
    drop(stream);

    let again = terminal_view::attach(&client, id).unwrap();
    let grid = Arc::clone(&again.feed().grid);
    wait_for(|| {
        let grid = grid.lock().unwrap();
        (grid.history_len() >= 2900
            && screen_text(&grid)
                .iter()
                .any(|line| line.trim_end() == "seq-done"))
        .then_some(())
    });
    let text = all_text(&mut grid.lock().unwrap());
    let lines: Vec<&str> = text.lines().map(str::trim_end).collect();
    assert!(lines.contains(&"1"), "line 1 missing from history");
    assert!(lines.contains(&"3000"), "line 3000 missing from history");
    drop(again);
    drop(shell);
    assert!(!running(&client, id));
}

#[test]
fn bracketed_paste_reaches_program_as_one_block() {
    let (_daemon, client) = isolated();
    let id = daemon::spawn(&client, vec!["/bin/sh".into()], 40, 6).unwrap();
    let shell = Shell {
        client: &client,
        id,
    };
    let stream = Arc::new(Stream::open(&client, id, 40, 6).unwrap());
    let grid = Arc::new(Mutex::new(TermGrid::new(6, 40)));
    let (notify, _changes) = futures::channel::mpsc::unbounded();
    let _feed = feed::start(Arc::clone(&stream), Arc::clone(&grid), notify.clone()).unwrap();
    let writer = input::start(Arc::clone(&stream), notify).unwrap();
    writer
        .send(b"printf '\\033[?2004h'; cat -v\r".to_vec())
        .unwrap();
    wait_for(|| grid.lock().unwrap().bracketed_paste().then_some(()));
    writer.send(paste_bytes("a\nb", true)).unwrap();
    wait_for(|| {
        screen_text(&grid.lock().unwrap())
            .iter()
            .any(|line| line.contains("^[[200~a"))
            .then_some(())
    });
    drop(shell);
    assert!(!running(&client, id));
}
