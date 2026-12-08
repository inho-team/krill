use std::fs::{self, File};
use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::process::Stdio;
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::api::{
    self, AttachParams, AttachResult, DaemonInfoResult, HolderInfo, StatusReportParams,
};
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, FrameReader, Kind, encode};
use nix::pty::openpty;
use rustix::io::ioctl_fionread;
use rustix::process::{Pid, Signal, kill_process};
use rustix::termios::{LocalModes, tcgetattr};
use serde::Serialize;

use super::fixture::{ChildGuard, Fixture, Lines, TIMEOUT, json, until};

#[test]
fn hook_never_blocks_longer_than_2s_when_daemon_hangs() {
    let f = Fixture::new();
    let listener = listen(&f);
    let start = Instant::now();
    let mut cli = ChildGuard(
        f.cli()
            .env("KRILL_TERMINAL_ID", "7")
            .args(["hook", "PermissionRequest", "--agent", "codex"])
            .spawn()
            .unwrap(),
    );
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::STATUS_REPORT);
    let params: StatusReportParams = serde_json::from_value(request.params).unwrap();
    assert_eq!(params.id, 7);
    assert_eq!(params.body, "state=blocked:app=codex:kind=permission");
    while cli.0.try_wait().unwrap().is_none() {
        assert!(start.elapsed() < Duration::from_secs(2));
        thread::sleep(Duration::from_millis(5));
    }
    assert!(cli.wait().success());
    assert!(start.elapsed() < Duration::from_secs(2));
}

#[test]
fn attach_retries_after_lagged() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = f.attach("7");
    let output = Lines::new(cli.0.stdout.take().unwrap());
    let server = thread::spawn(move || {
        let mut peer = Peer::accept(&listener);
        let request = peer.request(api::ATTACH);
        peer.reply(&Response {
            id: request.id,
            result: Err(RpcError {
                code: -32004,
                message: "terminal_unavailable".into(),
            }),
        });
        let after_rejection = Instant::now();
        peer.attach(1);
        assert!(after_rejection.elapsed().as_millis() >= 900);
        peer.close(1, "lagged");
        peer.attach(2);
        peer.write(2, Kind::Data, b"reattached\n".to_vec());
        peer.close(2, "eof");
    });
    output.wait_for("reattached");
    assert!(cli.wait().success());
    server.join().unwrap();
}

#[test]
fn reattach_after_lagged_does_not_duplicate_output() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = f.attach("7");
    let mut peer = Peer::accept(&listener);
    peer.attach_at(1, 50);
    peer.write(1, Kind::Data, b"before\n".to_vec());
    peer.close(1, "lagged");
    peer.attach_at(2, 53);
    peer.write(2, Kind::Data, b"ore".to_vec());
    peer.write(2, Kind::Data, b"\nafter\n".to_vec());
    peer.close(2, "eof");
    assert!(cli.wait().success());
    assert_eq!(read_pipe(cli.0.stdout.take().unwrap()), "before\nafter\n");
}

#[test]
fn reattach_reports_missing_output() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = f.attach("7");
    let mut peer = Peer::accept(&listener);
    peer.attach_at(1, 50);
    peer.write(1, Kind::Data, b"before\n".to_vec());
    peer.close(1, "lagged");
    peer.attach_at(2, 70);
    peer.write(2, Kind::Data, b"after\n".to_vec());
    peer.close(2, "eof");
    assert!(cli.wait().success());
    let stderr = read_pipe(cli.0.stderr.take().unwrap());
    assert!(stderr.contains("13바이트"), "{stderr}");
    assert_eq!(read_pipe(cli.0.stdout.take().unwrap()), "before\nafter\n");
}

#[test]
fn attach_retains_input_rejected_by_closed_channel() {
    let f = Fixture::new();
    let listener = listen(&f);
    let (input, mut writer) = std::io::pipe().unwrap();
    let mut cli = ChildGuard(
        f.cli()
            .args(["attach", "7", "--no-raw"])
            .stdin(input.try_clone().unwrap())
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut peer = Peer::accept(&listener);
    peer.attach(1);
    // Keep the output worker blocked while the transport receives the close.
    let payload = vec![b'x'; 240 * 1024];
    peer.write(1, Kind::Data, payload);
    let credit = peer.frame_on(1, Kind::Credit);
    assert_eq!(credit.len(), 4);
    peer.close(1, "lagged");
    thread::sleep(Duration::from_millis(50));
    writer.write_all(b"pending during close").unwrap();
    until(|| ioctl_fionread(&input).unwrap() == 0);

    let drain = cli.0.stdout.take().unwrap();
    let output = thread::spawn(move || read_pipe(drain));
    peer.attach(2);
    assert_eq!(peer.frame_on(2, Kind::Data), b"pending during close");
    peer.close(2, "eof");
    assert!(cli.wait().success());
    assert_eq!(output.join().unwrap().len(), 240 * 1024);
}

#[test]
fn sigterm_during_reattach_restores_raw_mode() {
    let f = Fixture::new();
    let listener = listen(&f);
    let pty = openpty(None, None).unwrap();
    let _master = pty.master;
    let slave = File::from(pty.slave);
    let mut cli = ChildGuard(
        f.cli()
            .args(["attach", "7"])
            .stdin(slave.try_clone().unwrap())
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    let mut peer = Peer::accept(&listener);
    peer.attach(1);
    peer.close(1, "lagged");
    let _waiting = peer.request(api::ATTACH);
    assert!(
        !tcgetattr(&slave)
            .unwrap()
            .local_modes
            .contains(LocalModes::ICANON)
    );
    let pid = Pid::from_raw(i32::try_from(cli.0.id()).unwrap()).unwrap();
    let start = Instant::now();
    kill_process(pid, Signal::TERM).unwrap();
    assert!(cli.wait().success());
    assert!(start.elapsed() < Duration::from_secs(2));
    assert!(
        tcgetattr(&slave)
            .unwrap()
            .local_modes
            .contains(LocalModes::ICANON)
    );
}

#[test]
fn attach_times_out_when_daemon_does_not_reply() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = f.attach("7");
    let mut peer = Peer::accept(&listener);
    let _waiting = peer.request(api::ATTACH);
    let start = Instant::now();
    assert_eq!(cli.wait().code(), Some(1));
    assert!(start.elapsed() >= Duration::from_secs(4));
    assert!(start.elapsed() < Duration::from_secs(7));
    assert!(read_pipe(cli.0.stderr.take().unwrap()).contains("응답 대기 시간이 초과"));
}

#[test]
fn incompatible_daemon_is_reported() {
    let f = Fixture::new();
    let listener = listen(&f);
    let _lock = krill_daemon::lock::CoreLock::acquire(&f.paths.core_lock, Some(TIMEOUT)).unwrap();
    for args in [&["doctor"][..], &["daemon", "stop"], &["daemon", "restart"]] {
        let mut cli = ChildGuard(f.cli().args(args).stderr(Stdio::piped()).spawn().unwrap());
        let _peer = Peer::accept_protocol(&listener, PROTOCOL + 1);
        assert_eq!(cli.wait().code(), Some(1));
        let error = read_pipe(cli.0.stderr.take().unwrap());
        assert!(error.contains("데몬 버전이 CLI와 다릅니다"), "{error}");
        assert!(error.contains(&format!("데몬 프로토콜 {}", PROTOCOL + 1)));
        assert!(error.contains(&format!("CLI {PROTOCOL}")));
        assert!(error.contains("데몬 프로세스 종료"));
    }
}

#[test]
fn doctor_ignores_empty_holder_that_exits() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = ChildGuard(
        f.cli()
            .arg("doctor")
            .arg("--json")
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut peer = Peer::accept(&listener);
    let id = peer.request(api::DAEMON_INFO).id;
    let mut info = daemon_info(2);
    info.holders.push(HolderInfo {
        pid: 101,
        build_id: info.build_id.clone(),
        draining: false,
        terms: 0,
    });
    peer.success(id, &info);
    let start = Instant::now();
    let id = peer.request(api::DAEMON_INFO).id;
    assert!(start.elapsed().as_millis() >= 1900);
    info.holders.clear();
    peer.success(id, &info);
    assert!(cli.wait().success());
    let returned: DaemonInfoResult = json(&read_pipe(cli.0.stdout.take().unwrap()));
    assert!(returned.holders.is_empty());
}

#[test]
fn restart_accepts_new_generation_with_reused_pid() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = ChildGuard(
        f.cli()
            .args(["daemon", "restart"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut first = Peer::accept(&listener);
    let id = first.request(api::DAEMON_INFO).id;
    first.success(id, &daemon_info(2));
    let id = first.request(api::DAEMON_STOP).id;
    first.success(id, &api::Empty {});
    drop(first);
    let mut second = Peer::accept(&listener);
    let id = second.request(api::DAEMON_INFO).id;
    second.success(id, &daemon_info(3));
    assert!(cli.wait().success());
    assert!(read_pipe(cli.0.stdout.take().unwrap()).contains("세대 3"));
}

fn daemon_info(generation: u64) -> DaemonInfoResult {
    DaemonInfoResult {
        build_id: "current".into(),
        pid: std::process::id(),
        generation,
        holders: Vec::new(),
    }
}

fn read_pipe(mut pipe: impl Read) -> String {
    let mut result = String::new();
    let _count = pipe.read_to_string(&mut result).unwrap();
    result
}

#[test]
fn doctor_reports_idle_and_undrained_holders() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = ChildGuard(
        f.cli()
            .args(["doctor", "--json"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let info = DaemonInfoResult {
        build_id: "current".into(),
        pid: std::process::id(),
        generation: 2,
        holders: vec![
            HolderInfo {
                pid: 101,
                build_id: "current".into(),
                draining: false,
                terms: 0,
            },
            HolderInfo {
                pid: 102,
                build_id: "previous".into(),
                draining: false,
                terms: 1,
            },
        ],
    };
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::DAEMON_INFO);
    peer.success(request.id, &info);
    let request = peer.request(api::DAEMON_INFO);
    peer.success(request.id, &info);
    drop(peer);
    drop(listener);

    let returned: DaemonInfoResult = json(&Lines::new(cli.0.stdout.take().unwrap()).next());
    assert_eq!(returned, info);
    assert_eq!(cli.wait().code(), Some(1));
    let mut errors = String::new();
    let _count = cli
        .0
        .stderr
        .take()
        .unwrap()
        .read_to_string(&mut errors)
        .unwrap();
    assert!(errors.contains("PID 101"));
    assert!(errors.contains("PID 102"));
}

fn listen(f: &Fixture) -> UnixListener {
    fs::create_dir_all(&f.paths.root).unwrap();
    let listener = UnixListener::bind(&f.paths.core_sock).unwrap();
    listener.set_nonblocking(true).unwrap();
    listener
}

struct Peer {
    socket: UnixStream,
    frames: FrameReader,
}

impl Peer {
    fn accept(listener: &UnixListener) -> Self {
        Self::accept_protocol(listener, PROTOCOL)
    }

    fn accept_protocol(listener: &UnixListener, protocol: u32) -> Self {
        let mut stream = None;
        until(|| {
            stream = listener.accept().ok().map(|(stream, _)| stream);
            stream.is_some()
        });
        let socket = stream.unwrap();
        socket.set_nonblocking(false).unwrap();
        socket.set_read_timeout(Some(TIMEOUT)).unwrap();
        socket.set_write_timeout(Some(TIMEOUT)).unwrap();
        let mut peer = Self {
            socket,
            frames: FrameReader::new(),
        };
        let hello = peer.request(api::HELLO);
        peer.success(
            hello.id,
            &Hello {
                protocol,
                build_id: "peer".into(),
                methods: Vec::new(),
            },
        );
        peer
    }

    fn request(&mut self, method: &str) -> Request {
        let request: Request = serde_json::from_slice(&self.frame_on(0, Kind::Data)).unwrap();
        assert_eq!(request.method, method);
        request
    }

    fn frame_on(&mut self, channel: u32, kind: Kind) -> Vec<u8> {
        let mut buffer = [0; 4096];
        loop {
            match self.frames.next().unwrap() {
                Some(frame) if frame.channel == channel && frame.kind == kind => {
                    return frame.payload;
                }
                Some(_) => {}
                None => {
                    let count = self.socket.read(&mut buffer).unwrap();
                    assert_ne!(count, 0);
                    self.frames.push(buffer.get(..count).unwrap());
                }
            }
        }
    }

    fn attach(&mut self, channel: u32) {
        self.attach_at(channel, 0);
    }

    fn attach_at(&mut self, channel: u32, tail_start: u64) {
        let request = self.request(api::ATTACH);
        let params: AttachParams = serde_json::from_value(request.params).unwrap();
        assert_eq!(
            params,
            AttachParams {
                id: 7,
                cols: 80,
                rows: 24
            }
        );
        self.success(
            request.id,
            &AttachResult {
                channel,
                tail_start,
                lost: false,
            },
        );
    }

    fn close(&mut self, channel: u32, reason: &str) {
        let close = serde_json::json!({ "reason": reason });
        self.write(channel, Kind::Close, serde_json::to_vec(&close).unwrap());
    }

    fn success(&mut self, id: u64, result: &impl Serialize) {
        self.reply(&Response {
            id,
            result: Ok(serde_json::to_value(result).unwrap()),
        });
    }

    fn reply(&mut self, response: &Response) {
        self.write(0, Kind::Data, serde_json::to_vec(response).unwrap());
    }

    fn write(&mut self, channel: u32, kind: Kind, payload: Vec<u8>) {
        self.socket
            .write_all(
                &encode(&Frame {
                    channel,
                    kind,
                    payload,
                })
                .unwrap(),
            )
            .unwrap();
    }
}
