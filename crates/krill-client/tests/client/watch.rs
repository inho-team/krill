//! Driver tests for `Watch` against an isolated daemon.

use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use krill_client::connect::{Client, ClientError};
use krill_client::watch::{Connector, Phase, Watch, WatchOptions, WatchUpdate};
use krill_protocol::api::{self, DaemonInfoResult, Empty};

use super::fixture::{self, Daemon};

const WAIT: Duration = Duration::from_secs(10);

#[derive(Clone, Default)]
struct Recorder(Arc<Mutex<Vec<WatchUpdate>>>);

impl Recorder {
    fn listener(&self) -> krill_client::watch::Listener {
        let updates = Arc::clone(&self.0);
        Box::new(move |update| updates.lock().unwrap().push(update))
    }

    fn len(&self) -> usize {
        self.0.lock().unwrap().len()
    }

    fn phases(&self) -> Vec<Phase> {
        let mut phases: Vec<Phase> = Vec::new();
        for update in self.0.lock().unwrap().iter() {
            if let WatchUpdate::State(snapshot) = update
                && phases.last() != Some(&snapshot.phase)
            {
                phases.push(snapshot.phase);
            }
        }
        phases
    }

    fn wait_for(&self, within: Duration, check: impl Fn(&[WatchUpdate]) -> bool) {
        let deadline = Instant::now() + within;
        while !check(&self.0.lock().unwrap()) {
            assert!(Instant::now() < deadline, "watch update timed out");
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn wait_for_phase(&self, phase: Phase, within: Duration) {
        self.wait_for(within, |updates| {
            updates
                .iter()
                .any(|u| matches!(u, WatchUpdate::State(s) if s.phase == phase))
        });
    }
}

fn options(retry_delay: Duration) -> WatchOptions {
    WatchOptions {
        retry_delay,
        rpc_timeout: Duration::from_secs(5),
    }
}

fn connector(daemon: &Daemon) -> Connector {
    let options = daemon.options();
    Box::new(move || Client::connect(&options))
}

/// Fails the first `failures` calls, then connects; counts every call.
fn flaky(daemon: &Daemon, failures: usize, calls: &Arc<AtomicUsize>) -> Connector {
    let options = daemon.options();
    let calls = Arc::clone(calls);
    Box::new(move || {
        if calls.fetch_add(1, Ordering::SeqCst) < failures {
            Err(ClientError::Unavailable)
        } else {
            Client::connect(&options)
        }
    })
}

#[test]
fn watch_goes_live_with_snapshot_and_layout() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for(WAIT, |updates| {
        updates.iter().any(|u| {
            matches!(u, WatchUpdate::State(s) if s.phase == Phase::Live && s.layout_json.is_some())
        })
    });
    assert!(watch.client().is_some());
    assert!(
        recorder
            .0
            .lock()
            .unwrap()
            .iter()
            .any(|u| matches!(u, WatchUpdate::Event(line) if line.contains("snapshot")))
    );
}

#[test]
fn watch_retries_after_connect_failure() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let _watch = Watch::start(
        flaky(&daemon, 1, &calls),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    assert_eq!(recorder.phases(), [Phase::Reconnecting, Phase::Live]);
    assert_eq!(calls.load(Ordering::SeqCst), 2);
}

#[test]
fn watch_reconnect_skips_the_delay() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let watch = Watch::start(
        flaky(&daemon, 1, &calls),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    watch.reconnect();
    recorder.wait_for_phase(Phase::Live, Duration::from_secs(2));
}

#[test]
fn watch_refresh_returns_after_ls() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let client = watch.client().unwrap();
    let id = daemon.run(&client, "sleep 30");
    assert_eq!(watch.refresh(id), Ok(()));
    let snapshot = last_state(&recorder);
    assert!(snapshot.terms.iter().any(|t| t.info.id == id));
    assert_eq!(watch.refresh(id + 1000), Ok(()));
}

#[test]
fn watch_refresh_is_unavailable_before_live() {
    let recorder = Recorder::default();
    let watch = Watch::start(
        Box::new(|| Err(ClientError::Unavailable)),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    assert_eq!(watch.refresh(1), Err("rpc:-32004:unavailable".to_owned()));
    assert!(watch.client().is_none());
}

#[test]
fn watch_close_joins_threads_while_waiting() {
    let recorder = Recorder::default();
    let calls = Arc::new(AtomicUsize::new(0));
    let counted = Arc::clone(&calls);
    let watch = Watch::start(
        Box::new(move || {
            let _ = counted.fetch_add(1, Ordering::SeqCst);
            Err(ClientError::Unavailable)
        }),
        recorder.listener(),
        options(Duration::from_mins(1)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    let started = Instant::now();
    watch.close();
    assert!(started.elapsed() < Duration::from_secs(1));
    let seen = recorder.len();
    thread::sleep(Duration::from_millis(200));
    assert_eq!(recorder.len(), seen);
    assert_eq!(calls.load(Ordering::SeqCst), 1);
}

#[test]
fn watch_close_closes_live_client() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let client = watch.client().unwrap();
    let started = Instant::now();
    watch.close();
    assert!(started.elapsed() < Duration::from_secs(1));
    assert!(watch.client().is_none());
    assert!(
        client
            .call_with_timeout::<_, DaemonInfoResult>(api::DAEMON_INFO, &Empty {}, WAIT)
            .is_err()
    );
}

#[test]
fn watch_survives_daemon_stop() {
    let daemon = Daemon::started();
    let recorder = Recorder::default();
    let watch = Watch::start(
        connector(&daemon),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let pid = fixture::wait_for(|| daemon.serve_pids().first().copied());
    fixture::stop(pid);
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    assert!(watch.client().is_none());
    assert_eq!(watch.refresh(1), Err("rpc:-32004:unavailable".to_owned()));
}

#[test]
fn watch_reconnect_emits_reconnected_before_state() {
    let first = Daemon::started();
    let target = Arc::new(Mutex::new(first.options()));
    let shared = Arc::clone(&target);
    let recorder = Recorder::default();
    let _watch = Watch::start(
        Box::new(move || Client::connect(&shared.lock().unwrap())),
        recorder.listener(),
        options(Duration::from_millis(50)),
    )
    .unwrap();
    recorder.wait_for_phase(Phase::Live, WAIT);
    let pid = fixture::wait_for(|| first.serve_pids().first().copied());
    fixture::stop(pid);
    recorder.wait_for_phase(Phase::Reconnecting, WAIT);
    let second = Daemon::started();
    *target.lock().unwrap() = second.options();
    recorder.wait_for(WAIT, |updates| {
        updates
            .iter()
            .any(|u| matches!(u, WatchUpdate::Reconnected))
    });
    let updates = recorder.0.lock().unwrap().clone();
    let at = updates
        .iter()
        .position(|u| matches!(u, WatchUpdate::Reconnected))
        .unwrap();
    assert!(matches!(&updates[at - 1], WatchUpdate::Event(line) if line.contains("snapshot")));
    assert!(matches!(
        &updates[at + 1],
        WatchUpdate::State(s) if s.phase == Phase::Live && s.generation == 2
    ));
    assert!(!updates[..at].iter().any(
        |u| matches!(u, WatchUpdate::State(s) if s.generation == 2 && s.phase == Phase::Live)
    ));
}

fn last_state(recorder: &Recorder) -> krill_client::watch::WatchSnapshot {
    recorder
        .0
        .lock()
        .unwrap()
        .iter()
        .rev()
        .find_map(|u| match u {
            WatchUpdate::State(s) => Some(s.clone()),
            _ => None,
        })
        .unwrap()
}
