//! CLI integration tests using isolated Unix daemon sessions.
#![cfg(unix)]
#![expect(
    clippy::unwrap_used,
    reason = "Test failures identify the failed operation"
)]

#[path = "cli/agents.rs"]
mod agents;
#[path = "cli/bots.rs"]
mod bots;
#[path = "cli/fixture.rs"]
mod fixture;
#[path = "cli/git.rs"]
mod git;
#[path = "cli/host.rs"]
mod host;
#[path = "cli/orchestration.rs"]
mod orchestration;
#[path = "cli/peer.rs"]
mod peer;
#[path = "cli/raw.rs"]
mod raw;
#[path = "cli/remote.rs"]
mod remote;
#[path = "cli/skills.rs"]
mod skills;
#[path = "cli/socket_limit.rs"]
mod socket_limit;
#[path = "cli/tickets.rs"]
mod tickets;
#[path = "cli/update.rs"]
mod update;
#[path = "cli/wiki.rs"]
mod wiki;
#[path = "cli/worktree.rs"]
mod worktree;

use std::fs;
use std::io::Write;
use std::os::unix::process::ExitStatusExt;
use std::process::Stdio;
use std::time::Duration;

use krill_daemon::lock::CoreLock;
use krill_protocol::api::{Event, LsResult, StatusResult, TermState};
use rustix::process::{Pid, Signal, kill_process};

use fixture::{Fixture, Lines, json, json_result, text, until};

#[test]
fn run_then_ls_shows_terminal() {
    let f = Fixture::new();
    let id = f.run("exec /bin/cat");
    let listed = text(f.cli().arg("ls").output().unwrap());
    assert!(listed.contains("시험 터미널"));
    assert!(listed.contains(&id));
}

#[test]
fn run_with_cwd_env_and_attach() {
    let f = Fixture::new();
    let cwd = f.paths.root.join("work");
    fs::create_dir_all(&cwd).unwrap();
    let mut run = fixture::ChildGuard(
        f.cli()
            .current_dir(&f.paths.root)
            .env("KRILL_TEST_ENV", "passed")
            .args([
                "run",
                "--attach",
                "--cwd",
                "work",
                "--",
                "/bin/sh",
                "-c",
                "printf '%s %s\\n' \"$PWD\" \"$KRILL_TEST_ENV\"; exec /bin/cat",
            ])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let output = Lines::new(run.0.stdout.take().unwrap());
    output.wait_for(&format!("{} passed", cwd.display()));
    let term = f.term();
    assert_eq!((term.cols, term.rows), (80, 24));
    run.0.stdin.as_mut().unwrap().write_all(b"\x1c").unwrap();
    assert!(run.wait().success());
}

#[test]
fn send_then_attach_sees_output() {
    let f = Fixture::new();
    let id = f.run("IFS= read -r line; printf 'received=%s\\n' \"$line\"; exec /bin/cat");
    let _output = f.ok(&["send", &id, "hello", "--enter"]);
    let mut attach = f.attach(&id);
    let output = Lines::new(attach.0.stdout.take().unwrap());
    output.wait_for("received=hello");
    attach.0.stdin.as_mut().unwrap().write_all(b"\x1c").unwrap();
    assert!(attach.wait().success());
}

#[test]
fn detach_key_split_across_reads_still_detaches() {
    let f = Fixture::new();
    let id = f.run("stty -echo; printf 'ready\\n'; IFS= read -r line; printf 'seen=%s\\n' \"$line\"; exec /bin/cat");
    let mut attach = f.attach(&id);
    let output = Lines::new(attach.0.stdout.take().unwrap());
    output.wait_for("ready");
    let input = attach.0.stdin.as_mut().unwrap();
    input.write_all(b"first\n").unwrap();
    output.wait_for("seen=first");
    input.write_all(b"before\x1cafter\n").unwrap();
    assert!(attach.wait().success());
    assert_eq!(f.term().state, TermState::Running);
}

#[test]
fn doctor_reports_unresponsive_core_lock() {
    let f = Fixture::new();
    fs::create_dir_all(&f.paths.root).unwrap();
    let mut lock = fixture::ChildGuard(
        std::process::Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "hold_test_lock", "--ignored", "--nocapture"])
            .env("KRILL_TEST_CORE_LOCK", &f.paths.core_lock)
            .stdout(Stdio::null())
            .spawn()
            .unwrap(),
    );
    until(|| f.paths.root.join("locked").exists());
    let doctor = f.cli().arg("doctor").output().unwrap();
    assert_eq!(doctor.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&doctor.stderr).contains("core.lock"));
    lock.0.kill().unwrap();
}

#[test]
#[ignore = "Helper process invoked in the lock test"]
fn hold_test_lock() {
    let Some(path) = std::env::var_os("KRILL_TEST_CORE_LOCK") else {
        return;
    };
    let path = std::path::Path::new(&path);
    let _lock = CoreLock::acquire(path, Some(Duration::ZERO)).unwrap();
    fs::write(path.with_file_name("locked"), []).unwrap();
    std::thread::sleep(Duration::from_secs(15));
}

#[test]
fn doctor_ok_on_healthy_daemon() {
    let f = Fixture::new();
    let _id = f.run("exec /bin/cat");
    let info: krill_protocol::api::DaemonInfoResult = json_result(&f.ok(&["doctor", "--json"]));
    assert_eq!(info.build_id, "cli-test");
    assert_eq!(info.holders.first().unwrap().terms, 1);
    assert!(f.ok(&["doctor"]).contains(&f.term().holder_pid.to_string()));
}

#[test]
fn daemon_restart_keeps_terminals() {
    let f = Fixture::new();
    let _id = f.run("exec /bin/cat");
    let before = f.term();
    let old = f.info();
    let output = text(
        f.cli()
            .env("KRILL_TEST_BUILD_ID", "cli-next")
            .args(["daemon", "restart"])
            .output()
            .unwrap(),
    );
    let new = f.info();
    assert_ne!(old.pid, new.pid);
    assert!(new.generation > old.generation);
    assert_eq!(new.build_id, "cli-next");
    assert!(output.contains(&new.pid.to_string()));
    until(|| f.term().state == TermState::Running);
    assert_eq!(f.term(), before);
    let holder = f.info().holders.pop().unwrap();
    assert_eq!(holder.pid, before.holder_pid);
    assert!(holder.draining);
}

#[test]
fn json_output_matches_api_types() {
    let f = Fixture::new();
    let _id = f.run("exec /bin/cat");
    let listed: LsResult = json_result(&f.ok(&["ls", "--json"]));
    let status: StatusResult = json_result(&f.ok(&["status", "--json"]));
    assert_eq!(status.terms, vec![(f.term().id, None, 0)]);

    let mut events = fixture::ChildGuard(
        f.cli()
            .args(["events", "--json"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let event: Event = json_result(&Lines::new(events.0.stdout.take().unwrap()).next());
    assert_eq!(
        event,
        Event::Snapshot {
            terms: listed.terms
        }
    );
}

#[test]
fn events_reconnect_after_daemon_restart() {
    let f = Fixture::new();
    let id = f.run("exec /bin/cat");
    let old = f.info();
    let mut events = fixture::ChildGuard(
        f.cli()
            .args(["events", "--json"])
            .stdout(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let output = Lines::new(events.0.stdout.take().unwrap());
    assert_eq!(
        json_result::<Event>(&output.next()),
        Event::Snapshot {
            terms: vec![f.term()]
        }
    );

    let _stopped = f.ok(&["daemon", "stop"]);
    assert_eq!(
        json_result::<serde_json::Value>(&output.next()),
        serde_json::json!({"type": "reconnected"})
    );
    let Event::Snapshot { terms } = json_result(&output.next()) else {
        unreachable!("expected a snapshot after reconnect");
    };
    assert_eq!(terms.len(), 1);
    assert_eq!(terms.first().unwrap().id.to_string(), id);
    assert_ne!(old.pid, f.info().pid);

    let created = f.run("exec /bin/cat").parse().unwrap();
    assert_eq!(
        json_result::<Event>(&output.next()),
        Event::Created { id: created }
    );

    let pid = Pid::from_child(&events.0);
    kill_process(pid, Signal::INT).unwrap();
    assert_eq!(events.wait().signal(), Some(Signal::INT.as_raw()));
}

#[test]
fn kill_defaults_to_hangup() {
    let f = Fixture::new();
    let id = f.run("trap '' TERM; printf 'ready for HUP\\n'; read -r line");
    let mut attach = f.attach(&id);
    Lines::new(attach.0.stdout.take().unwrap()).wait_for("ready for HUP");

    let _output = f.ok(&["kill", &id]);
    until(|| f.term().state == TermState::Exited);
    assert_eq!(f.term().exit_signal, Some(Signal::HUP.as_raw()));
}

#[test]
fn kill_and_rm_lifecycle() {
    let f = Fixture::new();
    let id = f.run("exec /bin/cat");
    let active = f.cli().args(["rm", &id]).output().unwrap();
    assert_eq!(active.status.code(), Some(2));
    for invalid in ["0", "65"] {
        let rejected = f
            .cli()
            .args(["kill", &id, "--signal", invalid])
            .output()
            .unwrap();
        assert_eq!(rejected.status.code(), Some(2));
    }
    let _output = f.ok(&["kill", &id, "--signal", "sigKiLl"]);
    until(|| f.term().state == TermState::Exited);
    let _output = f.ok(&["rm", &id]);
    let result: LsResult = json_result(&f.ok(&["ls", "--json"]));
    assert_eq!(result.terms, []);
}

#[test]
fn daemon_absent_info_exits_1_without_autostart() {
    let f = Fixture::new();
    let result = f.cli().args(["daemon", "info"]).output().unwrap();
    assert_eq!(result.status.code(), Some(1));
    assert!(String::from_utf8_lossy(&result.stderr).contains("데몬이 실행 중이 아닙니다"));
    assert!(!f.paths.root.exists());
}

#[test]
fn closed_output_pipe_exits_successfully() {
    let f = Fixture::new();
    for args in [
        &["--help"][..],
        &["ls"],
        &["ls", "--json"],
        &["events", "--json"],
    ] {
        let (read, write) = std::io::pipe().unwrap();
        drop(read);
        let output = f.cli().args(args).stdout(write).output().unwrap();
        assert!(output.status.success(), "{args:?}: {output:?}");
        assert_eq!(output.stderr, b"");
    }
}

#[test]
fn non_utf8_environment_is_skipped_without_printing_value() {
    use std::os::unix::ffi::OsStringExt;
    let f = Fixture::new();
    let output = f
        .cli()
        .env(
            "KRILL_INVALID_TEST",
            std::ffi::OsString::from_vec(b"private-\xff".to_vec()),
        )
        .args([
            "run",
            "--",
            "/bin/sh",
            "-c",
            "test -z \"${KRILL_INVALID_TEST+x}\"",
        ])
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(stderr.contains("KRILL_INVALID_TEST"));
    assert!(!stderr.contains("private-"));
    until(|| f.term().state == TermState::Exited);
    assert_eq!(f.term().exit_code, Some(0));
}

#[test]
fn json_failure_is_one_stdout_line_with_exit_one() {
    let f = Fixture::new();
    let result = f.cli().args(["daemon", "info", "--json"]).output().unwrap();
    assert_eq!(result.status.code(), Some(1));
    assert_eq!(result.stderr, b"");
    let stdout = String::from_utf8(result.stdout).unwrap();
    assert_eq!(stdout.lines().count(), 1);
    let response: serde_json::Value = json(&stdout);
    assert_eq!(response["ok"], false);
    let error = response["error"].as_object().unwrap();
    assert_eq!(error.len(), 3);
    assert!(error["code"].is_string());
    assert!(
        error["message"]
            .as_str()
            .unwrap()
            .contains("데몬이 실행 중이 아닙니다")
    );
    assert!(error["next"].is_null());
}

#[test]
fn terminal_show_resolves_selector_and_prints_one_term() {
    let f = Fixture::new();
    let id = f.run("sleep 30");
    let expected = f.term();
    let output = f
        .cli()
        .env("KRILL_TERMINAL_ID", &id)
        .args(["terminal", "show", "--json"])
        .output()
        .unwrap();
    let found: krill_protocol::api::TermInfo = json_result(&text(output));
    assert_eq!(found, expected);

    let output = f
        .cli()
        .env("KRILL_TERMINAL_ID", "invalid")
        .args(["terminal", "show", "--terminal", &id, "--json"])
        .output()
        .unwrap();
    let found: krill_protocol::api::TermInfo = json_result(&text(output));
    assert_eq!(found, expected);
}

#[test]
fn terminal_selector_is_required_without_flag_or_environment() {
    let f = Fixture::new();
    let output = f
        .cli()
        .env_remove("KRILL_TERMINAL_ID")
        .args(["terminal", "send", "--json", "hello"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(output.stderr, b"");
    let response: serde_json::Value = json(&String::from_utf8(output.stdout).unwrap());
    assert_eq!(response["ok"], false);
    assert_eq!(
        response["error"]["code"],
        krill_protocol::errors::TERMINAL_REQUIRED
    );
}

#[test]
fn terminal_wait_for_exit_returns_exit_code() {
    let f = Fixture::new();
    let id = f.run("sleep 0.4; exit 7");
    let result = wait_for_terminal(&f, &id, "exit");
    assert_eq!(result["state"], "exited");
    assert_eq!(result["satisfied"], true);
    assert_eq!(result["exit_code"], 7);
}

#[test]
fn terminal_wait_for_idle_observes_osc_report() {
    let f = Fixture::new();
    let id = f.run(r"sleep 0.4; printf '\033]7501;state=idle:app=codex\007'; sleep 30");
    let result = wait_for_terminal(&f, &id, "idle");
    assert_eq!(result["state"], "running");
    assert_eq!(result["satisfied"], true);
    assert_eq!(result["agent"], "idle");
}

#[test]
fn terminal_wait_for_idle_returns_when_blocked() {
    let f = Fixture::new();
    let id = f.run(r"sleep 0.4; printf '\033]7501;state=blocked:app=codex\007'; sleep 30");
    let result = wait_for_terminal(&f, &id, "idle");
    assert_eq!(result["state"], "running");
    assert_eq!(result["satisfied"], false);
    assert_eq!(result["agent"], "blocked");
}

fn wait_for_terminal(f: &Fixture, id: &str, target: &str) -> serde_json::Value {
    json_result(&f.ok(&[
        "terminal",
        "wait",
        "--terminal",
        id,
        "--for",
        target,
        "--timeout-ms",
        "3000",
        "--json",
    ]))
}

#[test]
fn terminal_wait_reports_timeout() {
    let f = Fixture::new();
    let id = f.run("sleep 30");
    let output = f
        .cli()
        .args([
            "terminal",
            "wait",
            "--terminal",
            &id,
            "--for",
            "exit",
            "--timeout-ms",
            "30",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert_eq!(output.stderr, b"");
    let result: serde_json::Value = json(&String::from_utf8(output.stdout).unwrap());
    assert_eq!(result["ok"], false);
    assert_eq!(result["error"]["code"], krill_protocol::errors::TIMEOUT);
}
