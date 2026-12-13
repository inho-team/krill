//! Client integration tests against isolated daemons and real terminals.
#![cfg(unix)]
#![expect(clippy::unwrap_used, reason = "Tests fail at the operation that broke")]

#[path = "client/fixture.rs"]
mod fixture;
#[path = "client/layout.rs"]
mod layout;
#[path = "client/peer.rs"]
mod peer;
#[path = "client/watch.rs"]
mod watch;

use std::sync::Barrier;
use std::thread;
use std::time::Duration;

use krill_client::attach::{Stream, StreamEvent};
use krill_client::connect::{Client, ClientError};
use krill_client::events::Events;
use krill_protocol::api::{self, DaemonInfoResult, Empty, Event, LsResult};
use krill_protocol::hello::PROTOCOL;

use fixture::{Daemon, TIMEOUT, wait_for};

#[test]
fn autostart_starts_one_daemon_under_race() {
    let daemon = Daemon::stopped();
    let options = daemon.autostart_options();
    let barrier = Barrier::new(4);
    let infos = thread::scope(|scope| {
        let workers: Vec<_> = (0..4)
            .map(|_| {
                scope.spawn(|| {
                    let _ready = barrier.wait();
                    let client = Client::connect(&options).unwrap();
                    client
                        .call::<_, DaemonInfoResult>(api::DAEMON_INFO, &Empty {})
                        .unwrap()
                })
            })
            .collect();
        workers
            .into_iter()
            .map(|worker| worker.join().unwrap())
            .collect::<Vec<_>>()
    });
    let pid = infos.first().unwrap().pid;
    assert!(
        infos
            .iter()
            .all(|info| info.pid == pid && info.build_id == daemon.build_id)
    );
    assert_eq!(daemon.serve_pids(), [pid]);
    assert_eq!(daemon.launch_pids(), [pid]);
}

#[test]
fn call_returns_typed_result() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    assert_eq!(client.hello().unwrap().protocol, PROTOCOL);
    let info: DaemonInfoResult = client.call(api::DAEMON_INFO, &Empty {}).unwrap();
    assert_eq!(info.build_id, daemon.build_id);
    let list: LsResult = client.call(api::LS, &Empty {}).unwrap();
    assert_eq!(list.terms, []);
    let error = client.call::<_, Empty>("missing", &Empty {}).unwrap_err();
    assert!(matches!(error, ClientError::Rpc(error) if error.code == -32601));
}

#[test]
fn stream_reads_output_and_closes_on_exit() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let id = daemon.run(
        &client,
        "printf tail; read line; printf 'live:%s' \"$line\"",
    );
    let stream = Daemon::attach(&client, id);
    stream.resize(90, 31).unwrap();
    wait_for(|| {
        let list: LsResult = client.call(api::LS, &Empty {}).unwrap();
        (list.terms.first()?.cols == 90).then_some(())
    });
    let (bytes, reason) = thread::scope(|scope| {
        let output = scope.spawn(|| drain(&stream));
        stream.write_input(b"go\n").unwrap();
        output.join().unwrap()
    });
    let output = String::from_utf8(bytes).unwrap();
    assert!(output.contains("tail"), "{output:?}");
    assert!(output.contains("live:go"), "{output:?}");
    assert_eq!(reason.as_deref(), Some("eof"));
}

#[test]
fn stream_returns_credit_so_large_output_is_not_lagged() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let id = daemon.run(&client, "stty -echo; printf ready; i=0; while [ \"$i\" -lt 40 ]; do read line || exit; head -c 262144 /dev/zero; i=$((i+1)); done");
    let stream = Daemon::attach(&client, id);
    let mut ready = Vec::new();
    while ready.len() < b"ready".len() {
        ready.extend(output(&stream));
    }
    assert_eq!(ready, b"ready");
    for _ in 0..40 {
        stream.write_input(b"\n").unwrap();
        let mut count = 0;
        while count < 262_144 {
            let bytes = output(&stream);
            assert!(bytes.iter().all(|byte| *byte == 0));
            count += bytes.len();
        }
        assert_eq!(count, 262_144);
    }
    let (bytes, reason) = drain(&stream);
    assert_eq!(bytes, b"");
    assert_eq!(reason.as_deref(), Some("eof"));
}

#[test]
fn two_streams_on_one_client() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let one = daemon.run(&client, "read line; printf 'first:%s' \"$line\"");
    let two = daemon.run(&client, "read line; printf 'second:%s' \"$line\"");
    let first = Daemon::attach(&client, one);
    let second = Daemon::attach(&client, two);
    let discarded = Daemon::attach(&client, one);
    thread::scope(|scope| {
        let output = scope.spawn(|| discarded.read().unwrap());
        discarded.detach().unwrap();
        assert_eq!(output.join().unwrap(), StreamEvent::Closed { reason: None });
    });
    thread::scope(|scope| {
        let call = scope.spawn(|| client.call::<_, LsResult>(api::LS, &Empty {}).unwrap());
        first.write_input(b"one\n").unwrap();
        second.write_input(b"two\n").unwrap();
        assert!(
            String::from_utf8(drain(&second).0)
                .unwrap()
                .contains("second:two")
        );
        assert!(
            String::from_utf8(drain(&first).0)
                .unwrap()
                .contains("first:one")
        );
        assert_eq!(call.join().unwrap().terms.len(), 2);
    });
}

#[test]
fn events_subscription_yields_snapshot_then_changes() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let mut events = Events::subscribe(&client).unwrap();
    assert!(matches!(events.next().unwrap(), Event::Snapshot { terms } if terms.is_empty()));
    let id = daemon.run(&client, "read line");
    assert_eq!(events.next().unwrap(), Event::Created { id });
    let stream = Daemon::attach(&client, id);
    stream.write_input(b"\n").unwrap();
    assert_eq!(
        events.next().unwrap(),
        Event::Exited {
            id,
            exit_code: Some(0),
            exit_signal: None
        }
    );
}

#[test]
fn daemon_stop_surfaces_daemon_exited() {
    let daemon = Daemon::started();
    let client = daemon.connect();
    let mut events = Events::subscribe(&client).unwrap();
    let _snapshot = events.next().unwrap();
    let _: Empty = client.call(api::DAEMON_STOP, &Empty {}).unwrap();
    assert!(matches!(events.next(), Err(ClientError::DaemonExited)));
    assert!(matches!(
        client.call_with_timeout::<_, DaemonInfoResult>(
            api::DAEMON_INFO,
            &Empty {},
            Duration::from_secs(1)
        ),
        Err(ClientError::DaemonExited)
    ));
}

#[test]
fn unversioned_stop_stops_daemon() {
    let mut daemon = Daemon::started();
    let options = daemon.options();
    let client = Client::connect_unversioned(&options).unwrap();
    assert!(client.hello().is_none());
    let info = client.daemon_info_unversioned(TIMEOUT).unwrap();
    assert_eq!(info.protocol, PROTOCOL);
    assert_eq!(info.daemon.build_id, daemon.build_id);
    client.daemon_stop_unversioned(TIMEOUT).unwrap();
    daemon.wait_for_exit();
    assert!(!options.paths.core_sock.exists());
}

#[test]
fn unversioned_connect_does_not_autostart() {
    let daemon = Daemon::stopped();
    let options = daemon.autostart_options();
    assert!(matches!(
        Client::connect_unversioned(&options),
        Err(ClientError::Io(error)) if error.kind() == std::io::ErrorKind::NotFound
    ));
    assert_eq!(daemon.launch_pids(), Vec::<u32>::new());
    assert!(!options.paths.root.exists());
}

fn drain(stream: &Stream) -> (Vec<u8>, Option<String>) {
    let mut output = Vec::new();
    loop {
        match stream.read().unwrap() {
            StreamEvent::Output(bytes) => output.extend(bytes),
            StreamEvent::Closed { reason } => return (output, reason),
        }
    }
}

#[expect(clippy::panic, reason = "A premature close must fail the output test")]
fn output(stream: &Stream) -> Vec<u8> {
    match stream.read().unwrap() {
        StreamEvent::Output(bytes) => bytes,
        StreamEvent::Closed { reason } => panic!("closed early: {reason:?}"),
    }
}
