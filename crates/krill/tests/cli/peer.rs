use std::fs::{self, File};
use std::io::{Read, Write};
use std::os::unix::net::{UnixListener, UnixStream};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_protocol::api::{
    self, AttachParams, AttachResult, DaemonInfoResult, DaemonMemoryResult, Event,
    EventsSubscribeResult, HolderInfo, HolderMemory, MemSample, ProcessMemory, StatusReportParams,
    UnversionedDaemonInfoResult, ViewerRole,
};
use krill_protocol::hello::{Hello, PROTOCOL};
use krill_protocol::rpc::{Request, Response, RpcError};
use krill_protocol::wire::{Frame, FrameReader, Kind, encode};
use nix::pty::openpty;
use rustix::io::ioctl_fionread;
use rustix::process::{Pid, Signal, kill_process};
use rustix::termios::{LocalModes, tcgetattr};
use serde::Serialize;

use super::fixture::{ChildGuard, Fixture, Lines, TIMEOUT, json, json_result, until};

#[test]
fn browser_fill_value_from_stdin_uses_terminal_env() {
    let f = Fixture::new();
    let listener = listen(&f);
    let (reader, mut writer) = std::io::pipe().unwrap();
    writer.write_all(b"--secret\r\n").unwrap();
    drop(writer);
    let mut cli = ChildGuard(
        f.cli()
            .env("KRILL_TERMINAL_ID", "7")
            .args(["browser", "fill", "#field", "--value-stdin", "--json"])
            .stdin(Stdio::from(reader))
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut peer = Peer::accept(&listener);
    let request = peer.request(krill_protocol::browser::BROWSER_EXEC);
    let params: krill_protocol::browser::BrowserExecParams =
        serde_json::from_value(request.params).unwrap();
    assert_eq!(params.terminal, 7);
    assert_eq!(params.commands, [["fill", "#field", "--", "--secret"]]);
    peer.reply(&Response {
        id: request.id,
        result: Ok(serde_json::json!({"results":[{}]})),
    });
    assert!(cli.wait().success());
    let stdout = read_pipe(cli.0.stdout.take().unwrap());
    let result: krill_protocol::browser::BrowserExecResult = json_result(&stdout);
    assert_eq!(result.results.len(), 1);
}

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
                data: None,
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
    assert_eq!(peer.attach_at(1, 50), None);
    peer.write(1, Kind::Data, b"before\n".to_vec());
    peer.close(1, "lagged");
    assert_eq!(peer.attach_at(2, 53), Some(57));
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
    let _first = peer.attach_at(1, 50);
    peer.write(1, Kind::Data, b"before\n".to_vec());
    peer.close(1, "lagged");
    let _second = peer.attach_at(2, 70);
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
    let request = peer.request(api::SEND_CONFIRMED);
    let params: api::SendParams = serde_json::from_value(request.params).unwrap();
    assert_eq!(params.id, 7);
    assert_eq!(
        STANDARD.decode(&params.bytes_b64).unwrap(),
        b"pending during close"
    );
    peer.success(request.id, &api::Empty {});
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
fn doctor_reports_protocol_mismatch() {
    let f = Fixture::new();
    let listener = listen(&f);
    let info = legacy_info(std::process::id());
    for (args, code) in [
        (&["doctor"][..], 1),
        (&["doctor", "--json"], 1),
        (&["doctor", "--memory"], 1),
        (&["daemon", "info"], 0),
    ] {
        let mut cli = piped_cli(&f, args);
        reject_hello(&listener);
        let mut peer = Peer::accept_socket(&listener);
        let id = peer.request(api::DAEMON_INFO).id;
        peer.success(id, &info);
        assert_eq!(cli.wait().code(), Some(code));
        let output = read_pipe(cli.0.stdout.take().unwrap());
        let stderr = read_pipe(cli.0.stderr.take().unwrap());
        let error = if args.contains(&"--json") {
            let response: serde_json::Value = json(&output);
            assert_eq!(response["ok"], false);
            assert!(stderr.is_empty(), "{stderr}");
            response["error"]["message"].as_str().unwrap().to_owned()
        } else {
            assert!(output.contains(&format!("protocol {}", info.protocol)));
            assert!(output.contains("빌드 old"));
            assert!(output.contains(&format!("PID {}", info.daemon.pid)));
            stderr
        };
        assert!(error.contains("데몬 버전이 CLI와 다릅니다"), "{error}");
        assert!(error.contains(&format!("데몬 protocol {}", info.protocol)));
        assert!(error.contains(&format!("CLI {PROTOCOL}")));
        assert!(error.contains("`krill daemon restart`"));
    }
}

#[test]
fn events_stops_on_protocol_mismatch() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(&f, &["events", "--json"]);
    let output = Lines::new(cli.0.stdout.take().unwrap());
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::EVENTS_SUBSCRIBE);
    peer.success(request.id, &EventsSubscribeResult { channel: 1 });
    peer.write(
        1,
        Kind::Data,
        b"{\"type\":\"snapshot\",\"terms\":[]}\n".to_vec(),
    );
    assert_eq!(
        json_result::<Event>(&output.next()),
        Event::Snapshot { terms: vec![] }
    );
    drop(peer);

    reject_hello(&listener);
    // JSON mode reports the failure on stdout in the error envelope.
    let error = json::<serde_json::Value>(&output.next());
    assert_eq!(error["ok"], false);
    let message = error["error"]["message"].as_str().unwrap_or_default();
    assert!(
        message.contains("데몬과 프로토콜 버전이 다릅니다"),
        "{error}"
    );
    assert_eq!(cli.wait().code(), Some(1));
}

#[test]
fn mismatched_daemon_restart_uses_unversioned_stop() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut old = ChildGuard(Command::new("/bin/sleep").arg("30").spawn().unwrap());
    let old_pid = old.0.id();
    let mut cli = piped_cli(&f, &["daemon", "restart"]);
    reject_hello(&listener);
    let mut peer = Peer::accept_socket(&listener);
    let id = peer.request(api::DAEMON_INFO).id;
    peer.success(id, &legacy_info(old_pid));
    let id = peer.request(api::DAEMON_STOP).id;
    drop(listener);
    fs::remove_file(&f.paths.core_sock).unwrap();
    peer.success(id, &api::Empty {});
    old.0.kill().unwrap();
    let _status = old.wait();

    assert!(
        cli.wait().success(),
        "{}",
        read_pipe(cli.0.stderr.take().unwrap())
    );
    let replacement = f.info();
    assert_ne!(replacement.pid, old_pid);
    assert!(read_pipe(cli.0.stdout.take().unwrap()).contains(&format!("PID {}", replacement.pid)));
}

#[test]
fn mismatched_daemon_stop_uses_unversioned_stop() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(&f, &["daemon", "stop"]);
    reject_hello(&listener);
    let mut peer = Peer::accept_socket(&listener);
    let id = peer.request(api::DAEMON_STOP).id;
    peer.success(id, &api::Empty {});
    assert!(cli.wait().success());
}

#[test]
fn doctor_memory_lists_core_and_holders() {
    let f = Fixture::new();
    let listener = listen(&f);
    let process = |pid, rss_kib, footprint_kib| ProcessMemory {
        pid,
        sample: MemSample {
            rss_kib,
            footprint_kib,
            pss_kib: None,
        },
    };
    let memory = DaemonMemoryResult {
        core: process(101, 20_000, Some(12_000)),
        holders: vec![
            HolderMemory {
                process: process(102, 30_000, Some(14_000)),
                build: "current".into(),
            },
            HolderMemory {
                process: process(103, 32_000, Some(16_000)),
                build: "old".into(),
            },
        ],
        total_footprint_kib: Some(42_000),
        total_pss_kib: None,
    };
    for args in [
        &["doctor", "--memory"][..],
        &["doctor", "--memory", "--json"],
    ] {
        let mut cli = piped_cli(&f, args);
        let mut peer = Peer::accept(&listener);
        let id = peer.request(api::DAEMON_MEMORY).id;
        peer.success(id, &memory);
        assert!(cli.wait().success());
        let output = read_pipe(cli.0.stdout.take().unwrap());
        if args.contains(&"--json") {
            assert_eq!(json_result::<DaemonMemoryResult>(&output), memory);
        } else {
            assert!(output.contains("Footprint (KiB)"));
            for row in [
                "core 101 20000 12000",
                "holder 102 30000 14000",
                "holder 103 32000 16000",
                "합계 - 82000 42000",
            ] {
                assert!(
                    output
                        .lines()
                        .any(|line| line.split_whitespace().eq(row.split_whitespace())),
                    "{output}"
                );
            }
            assert!(output.contains("43.00 MB / 150 MB"));
        }
    }
}

#[test]
fn doctor_memory_does_not_start_daemon() {
    let f = Fixture::new();
    let result = f.cli().args(["doctor", "--memory"]).output().unwrap();
    assert_eq!(result.status.code(), Some(1));
    assert!(!f.paths.core_sock.exists());
}

#[test]
fn doctor_memory_compares_pss_to_decimal_budget() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(&f, &["doctor", "--memory"]);
    let mut peer = Peer::accept(&listener);
    let id = peer.request(api::DAEMON_MEMORY).id;
    peer.success(
        id,
        &DaemonMemoryResult {
            core: ProcessMemory {
                pid: 101,
                sample: MemSample {
                    rss_kib: 160_000,
                    footprint_kib: None,
                    pss_kib: Some(147_000),
                },
            },
            holders: Vec::new(),
            total_footprint_kib: None,
            total_pss_kib: Some(147_000),
        },
    );
    assert!(cli.wait().success());
    let output = read_pipe(cli.0.stdout.take().unwrap());
    assert!(output.contains("PSS (KiB)"));
    assert!(output.contains("150.52 MB / 150 MB · 기준 초과"));
}

fn piped_cli(f: &Fixture, args: &[&str]) -> ChildGuard {
    ChildGuard(
        f.cli()
            .args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap(),
    )
}

fn legacy_info(pid: u32) -> UnversionedDaemonInfoResult {
    UnversionedDaemonInfoResult {
        protocol: PROTOCOL + 1,
        daemon: DaemonInfoResult {
            build_id: "old".into(),
            pid,
            generation: 20,
            holders: Vec::new(),
        },
    }
}

fn reject_hello(listener: &UnixListener) {
    let mut peer = Peer::accept_socket(listener);
    let id = peer.request(api::HELLO).id;
    peer.reply(&Response {
        id,
        result: Err(RpcError {
            code: -32000,
            data: None,
            message: "protocol_mismatch".into(),
        }),
    });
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
    let returned: DaemonInfoResult = json_result(&read_pipe(cli.0.stdout.take().unwrap()));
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

    let output = read_pipe(cli.0.stdout.take().unwrap());
    let response: serde_json::Value = json(&output);
    assert_eq!(response["ok"], false);
    assert_eq!(cli.wait().code(), Some(1));
    assert!(read_pipe(cli.0.stderr.take().unwrap()).is_empty());
    let errors = response["error"]["message"].as_str().unwrap();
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
        let mut peer = Self::accept_socket(listener);
        let hello = peer.request(api::HELLO);
        peer.success(
            hello.id,
            &Hello {
                protocol: PROTOCOL,
                build_id: "peer".into(),
                methods: Vec::new(),
            },
        );
        peer
    }

    fn accept_socket(listener: &UnixListener) -> Self {
        let mut stream = None;
        until(|| {
            stream = listener.accept().ok().map(|(stream, _)| stream);
            stream.is_some()
        });
        let socket = stream.unwrap();
        socket.set_nonblocking(false).unwrap();
        socket.set_read_timeout(Some(TIMEOUT)).unwrap();
        socket.set_write_timeout(Some(TIMEOUT)).unwrap();
        Self {
            socket,
            frames: FrameReader::new(),
        }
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
        let _resume = self.attach_at(channel, 0);
    }

    /// Answers an attach whose stream carries only live output from `tail_start`,
    /// returning the resume offset the CLI requested.
    fn attach_at(&mut self, channel: u32, tail_start: u64) -> Option<u64> {
        let request = self.request(api::ATTACH);
        let params: AttachParams = serde_json::from_value(request.params).unwrap();
        assert_eq!(
            (params.id, params.cols, params.rows, params.role),
            (7, 80, 24, ViewerRole::Desktop)
        );
        self.success(
            request.id,
            &AttachResult {
                channel,
                tail_start,
                lost: false,
                replay_bytes: 0,
                live_start: tail_start,
            },
        );
        params.resume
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

#[test]
fn json_rpc_failure_preserves_code_and_next() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(&f, &["ls", "--json"]);
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::LS);
    let next = "다시 시도하세요";
    peer.reply(&Response {
        id: request.id,
        result: Err(RpcError::with_next(
            -32009,
            krill_protocol::errors::TIMEOUT,
            next,
        )),
    });
    assert_eq!(cli.wait().code(), Some(1));
    let response: serde_json::Value = json(&read_pipe(cli.0.stdout.take().unwrap()));
    assert_eq!(response["ok"], false);
    assert_eq!(response["error"]["code"], krill_protocol::errors::TIMEOUT);
    assert_eq!(response["error"]["next"], next);
    assert!(read_pipe(cli.0.stderr.take().unwrap()).is_empty());
}

#[test]
fn terminal_send_reports_the_written_prefix() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(
        &f,
        &["terminal", "send", "--terminal", "7", "paste", "--json"],
    );
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::SEND_CONFIRMED);
    peer.reply(&Response {
        id: request.id,
        result: Err(RpcError {
            code: -32008,
            message: krill_protocol::errors::TERMINAL_INPUT_WRITE_FAILED.into(),
            data: Some(serde_json::json!({"written": 2})),
        }),
    });
    assert_eq!(cli.wait().code(), Some(1));
    let response: serde_json::Value = json(&read_pipe(cli.0.stdout.take().unwrap()));
    assert_eq!(
        response["error"]["code"],
        krill_protocol::errors::TERMINAL_INPUT_WRITE_FAILED
    );
    assert!(
        response["error"]["message"]
            .as_str()
            .unwrap()
            .contains("2바이트")
    );
}

#[test]
fn terminal_subcommands_and_flat_aliases_send_same_rpc() {
    let f = Fixture::new();
    let listener = listen(&f);
    for (method, flat, grouped) in [
        (api::LS, &["ls"][..], &["terminal", "list"][..]),
        (
            api::RUN,
            &["run", "--", "sh"],
            &["terminal", "create", "--", "sh"],
        ),
        (
            api::SEND_CONFIRMED,
            &["send", "7", "hello", "--enter"],
            &["terminal", "send", "--terminal", "7", "hello", "--enter"],
        ),
        (
            api::KILL,
            &["kill", "7", "--signal", "TERM"],
            &["terminal", "close", "--terminal", "7", "--signal", "TERM"],
        ),
        (
            api::RM,
            &["rm", "7"],
            &["terminal", "rm", "--terminal", "7"],
        ),
        (
            api::ATTACH,
            &["attach", "7", "--no-raw"],
            &["terminal", "attach", "--terminal", "7", "--no-raw"],
        ),
        (
            api::STATUS,
            &["status", "7"],
            &["terminal", "status", "--terminal", "7"],
        ),
        (api::EVENTS_SUBSCRIBE, &["events"], &["terminal", "events"]),
    ] {
        assert_eq!(
            parsed_terminal_call(&f, &listener, method, flat),
            parsed_terminal_call(&f, &listener, method, grouped),
            "{method}"
        );
    }
}

fn parsed_terminal_call(
    f: &Fixture,
    listener: &UnixListener,
    method: &str,
    args: &[&str],
) -> serde_json::Value {
    let mut cli = piped_cli(f, args);
    let mut peer = Peer::accept(listener);
    let request = peer.request(method);
    peer.reply(&Response {
        id: request.id,
        result: Err(RpcError {
            code: -32003,
            message: "test_error".into(),
            data: None,
        }),
    });
    assert_eq!(cli.wait().code(), Some(1));
    request.params
}

#[test]
fn agent_launch_reuses_request_id_on_reconnect() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(
        &f,
        &[
            "agent", "launch", "--agent", "claude", "--prompt", "hello", "--json",
        ],
    );
    let mut first = Peer::accept(&listener);
    let initial = first.request(api::TERM_RUN_IDEMPOTENT);
    let params: api::RunParams = serde_json::from_value(initial.params.clone()).unwrap();
    assert!(uuid::Uuid::parse_str(params.request_id.as_deref().unwrap()).is_ok());
    assert_eq!(params.argv.last().map(String::as_str), Some("hello"));
    drop(first);

    let mut second = Peer::accept(&listener);
    let retry = second.request(api::TERM_RUN_IDEMPOTENT);
    assert_eq!(retry.params, initial.params);
    second.success(retry.id, &api::RunResult { id: 42 });
    assert!(cli.wait().success());
    let result: api::RunResult = json_result(&read_pipe(cli.0.stdout.take().unwrap()));
    assert_eq!(result.id, 42);
}

#[test]
fn agent_launch_rejects_daemon_without_receipts() {
    let f = Fixture::new();
    let listener = listen(&f);
    let mut cli = piped_cli(&f, &["agent", "launch", "--agent", "claude", "--json"]);
    let mut peer = Peer::accept(&listener);
    let request = peer.request(api::TERM_RUN_IDEMPOTENT);
    peer.reply(&Response {
        id: request.id,
        result: Err(RpcError {
            code: -32601,
            message: "method_not_found".into(),
            data: None,
        }),
    });
    assert_eq!(cli.wait().code(), Some(1));
    let response: serde_json::Value = json(&read_pipe(cli.0.stdout.take().unwrap()));
    assert_eq!(
        response["error"]["code"],
        krill_protocol::errors::PROTOCOL_MISMATCH
    );
    assert_eq!(response["error"]["next"], "krill daemon restart");
}
