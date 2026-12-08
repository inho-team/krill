//! Integration tests for Unix pseudo-terminals and their child processes.
#![cfg(unix)]

use std::io::{BufRead, BufReader};
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::platform::{Child, ExitInfo, Pty, SpawnSpec};
use nix::sys::signal::Signal;

const TIMEOUT: Duration = Duration::from_secs(5);

fn shell(script: &str) -> SpawnSpec {
    SpawnSpec {
        argv: ["/bin/sh", "-c", script].map(str::to_owned).to_vec(),
        cwd: PathBuf::from("/"),
        env: Vec::new(),
        cols: 80,
        rows: 24,
    }
}

struct Running(Child);

impl Running {
    #[expect(clippy::unwrap_used, reason = "process errors fail the test")]
    fn wait(&self) -> ExitInfo {
        let deadline = Instant::now() + TIMEOUT;
        loop {
            if let Some(exit) = self.0.try_wait().unwrap() {
                return exit;
            }
            assert!(Instant::now() < deadline, "child did not exit");
            thread::sleep(Duration::from_millis(10));
        }
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        drop(self.0.signal_group(Signal::SIGKILL as i32));
        let deadline = Instant::now() + TIMEOUT;
        while matches!(self.0.try_wait(), Ok(None)) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
    }
}

#[expect(clippy::unwrap_used, reason = "terminal setup errors fail the test")]
fn spawn(spec: &SpawnSpec) -> (Pty, Running, Receiver<std::io::Result<String>>) {
    let (pty, child) = Pty::spawn(spec).unwrap();
    let child = Running(child);
    let reader = BufReader::new(pty.reader().unwrap());
    let (tx, rx) = mpsc::channel();
    drop(thread::spawn(move || {
        for line in reader.lines() {
            if tx.send(line).is_err() {
                break;
            }
        }
    }));
    (pty, child, rx)
}

#[track_caller]
#[expect(
    clippy::unwrap_used,
    reason = "output errors or timeouts fail the test"
)]
fn line(output: &Receiver<std::io::Result<String>>) -> String {
    output.recv_timeout(TIMEOUT).unwrap().unwrap()
}

#[test]
fn spawn_echo_reads_output() {
    let (_pty, child, output) = spawn(&shell("printf hi"));
    assert_eq!(line(&output), "hi");
    let exit = child.wait();
    assert_eq!((exit.code, exit.signal), (Some(0), None));
    let again = child.wait();
    assert_eq!((again.code, again.signal), (Some(0), None));
}

#[test]
fn resize_is_seen_by_child() {
    let (pty, child, output) = spawn(&shell("stty size; IFS= read -r line; stty size"));
    assert_eq!(line(&output).trim(), "24 80");
    pty.resize(100, 30).unwrap();
    pty.write_all(b"continue\n").unwrap();
    assert_eq!(line(&output), "continue");
    assert_eq!(line(&output).trim(), "30 100");
    assert_eq!(child.wait().code, Some(0));
}

#[test]
fn signal_group_kills_grandchildren() {
    let (_pty, child, output) = spawn(&shell(
        "sleep 100 & first=$!
         sleep 100 & second=$!
         trap '' TERM
         echo ready
         wait \"$first\" 2>/dev/null; a=$?
         wait \"$second\" 2>/dev/null; b=$?
         printf 'stopped:%s:%s\\n' \"$a\" \"$b\"",
    ));
    assert_eq!(line(&output), "ready");
    child.0.signal_group(Signal::SIGTERM as i32).unwrap();
    assert_eq!(line(&output), "stopped:143:143");
    assert_eq!(child.wait().code, Some(0));
}

#[test]
fn signal_exit_is_reported() {
    let (_pty, child, output) = spawn(&shell("echo ready; exec sleep 100"));
    assert_eq!(line(&output), "ready");
    child.0.signal_group(Signal::SIGTERM as i32).unwrap();
    assert_eq!(
        child.wait(),
        ExitInfo {
            code: None,
            signal: Some(Signal::SIGTERM as i32),
        }
    );
}

#[test]
fn cwd_and_env_applied() {
    let mut spec = shell("pwd -P; printf '%s:%s\\n' \"$KRILL_PTY_TEST\" \"$LANG\"");
    spec.cwd = std::env::temp_dir().canonicalize().unwrap();
    spec.env
        .push(("KRILL_PTY_TEST".into(), "with spaces".into()));
    let (_pty, child, output) = spawn(&spec);
    assert_eq!(line(&output), spec.cwd.to_str().unwrap());
    assert_eq!(line(&output), "with spaces:en_US.UTF-8");
    assert_eq!(child.wait().code, Some(0));
}

#[test]
fn isatty_in_child() {
    let (_pty, child, output) = spawn(&shell(
        "[ -t 0 ] && [ -t 1 ] && [ -t 2 ] && echo tty >/dev/tty",
    ));
    assert_eq!(line(&output), "tty");
    assert_eq!(child.wait().code, Some(0));
}
