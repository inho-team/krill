use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::fs::PermissionsExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use krill_protocol::api::{self, AgentKind, Empty, LsResult, RunParams};
use krill_protocol::orch as wire;
use serde_json::Value;

use super::fixture::{ChildGuard, Fixture, json, json_result, text, until};

const COORDINATOR: &str = r#"#!/bin/sh
stty -echo
printf '\033]7501;state=idle\007'
echo coordinator-ready
while IFS= read -r line; do printf 'coordinator-input:%s\n' "$line"; done
"#;

const WORKER: &str = r#"#!/bin/sh
printf '\033]7501;state=working\007'
"$KRILL_TEST_CLI" orchestration ask --question "Which option?" --json || exit
"$KRILL_TEST_CLI" orchestration check --wait --types answer --timeout-ms 8000 --json > "$HOME/worker-answer" || exit
grep -q 'Choose A' "$HOME/worker-answer" || exit
"$KRILL_TEST_CLI" orchestration send --type worker_done --subject Done --body completed --outcome succeeded --json || exit
exec /bin/cat
"#;

const IDLE_WORKER: &str = "#!/bin/sh\nprintf '\\033]7501;state=idle\\007'\nexec /bin/cat\n";

fn install(f: &Fixture, script: &str) -> String {
    let dir = f.home.join(if script == COORDINATOR {
        "coordinator-bin"
    } else {
        "worker-bin"
    });
    fs::create_dir_all(&dir).unwrap();
    let claude = dir.join("claude");
    fs::write(&claude, script).unwrap();
    fs::set_permissions(claude, fs::Permissions::from_mode(0o700)).unwrap();
    format!("{}:/usr/bin:/bin", dir.display())
}

fn start_agent(f: &Fixture, path: &str) -> String {
    text(
        f.cli()
            .env("PATH", path)
            .args(["agent", "launch", "--agent", "claude"])
            .output()
            .unwrap(),
    )
    .trim()
    .into()
}

fn orch(f: &Fixture, terminal: &str) -> Command {
    let mut cli = f.cli();
    let _cli = cli.args(["orchestration", "--terminal", terminal]);
    cli
}

fn call(f: &Fixture, terminal: &str, args: &[&str]) -> Value {
    json_result(&text(
        orch(f, terminal).args(args).arg("--json").output().unwrap(),
    ))
}

fn start_worker(f: &Fixture, caller: &str, path: &str, spec: &[&str]) -> Value {
    let response = text(
        orch(f, caller)
            .env("PATH", path)
            .env("KRILL_TEST_CLI", env!("CARGO_BIN_EXE_krill"))
            .args(["worker-start", "--agent", "claude", "--keep-open", "--json"])
            .args(spec)
            .output()
            .unwrap(),
    );
    assert!(response.rfind("\"next\"") > response.rfind("\"request_id\""));
    json_result(&response)
}

fn id(value: &Value) -> String {
    value.as_i64().unwrap().to_string()
}

#[test]
fn orchestration_worker_question_reply_and_completion() {
    let f = Fixture::new();
    let coordinator = start_agent(&f, &install(&f, COORDINATOR));
    let _run = call(
        &f,
        &coordinator,
        &["run-create", "--objective", "Test the graph"],
    );
    let parent = call(
        &f,
        &coordinator,
        &["task-create", "--spec", "Ask then settle"],
    );
    let task = id(&parent["task"]["id"]);
    let child = call(
        &f,
        &coordinator,
        &[
            "task-create",
            "--spec",
            "Follow up",
            "--deps",
            &format!("[{task}]"),
        ],
    );
    assert_eq!(child["task"]["status"], "pending");
    let worker = start_worker(&f, &coordinator, &install(&f, WORKER), &["--task", &task]);
    wait_for_pointer(&f, &coordinator, &id(&worker["dispatch_id"]));
    until(|| {
        call(&f, &coordinator, &["check", "--peek"])
            .pointer("/messages/0/delivered_at")
            .is_some_and(Value::is_i64)
    });
    let checked = call(&f, &coordinator, &["check"]);
    let question = checked["messages"].as_array().unwrap().first().unwrap();
    assert_eq!(question["type"], "question");
    assert_eq!(question["body"], "Which option?");
    assert!(question["delivered_at"].is_i64());
    let _reply = call(
        &f,
        &coordinator,
        &[
            "reply",
            "--id",
            &id(&question["sequence"]),
            "--body",
            "Choose A",
        ],
    );
    let report = call(
        &f,
        &coordinator,
        &[
            "check",
            "--wait",
            "--types",
            "worker_done",
            "--timeout-ms",
            "4000",
        ],
    );
    let settled = report["messages"].as_array().unwrap().first().unwrap();
    assert_eq!(settled["payload"]["outcome"], "succeeded");
    let ready = call(&f, &coordinator, &["task-list", "--ready"]);
    assert_eq!(
        ready["tasks"].as_array().unwrap().first().unwrap()["id"],
        child["task"]["id"]
    );
    let shown = call(
        &f,
        &coordinator,
        &["worker-show", "--dispatch", &id(&worker["dispatch_id"])],
    );
    assert_eq!(shown["dispatch"]["status"], "completed");
}

fn wait_for_pointer(f: &Fixture, coordinator: &str, dispatch: &str) {
    let deadline = Instant::now() + Duration::from_secs(7);
    let read = || f.ok(&["terminal", "read", "--terminal", coordinator]);
    let mut output = read();
    while !output.contains("coordinator-input:You have 1") && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(20));
        output = read();
    }
    if !output.contains("coordinator-input:You have 1") {
        let worker = call(f, coordinator, &["worker-read", "--dispatch", dispatch]);
        let inbox = call(f, coordinator, &["inbox"]);
        assert!(
            output.contains("coordinator-input:You have 1"),
            "no pointer in {output:?}, worker {worker}, mailbox {inbox}"
        );
    }
}

#[test]
fn worker_read_renders_screen_and_escalation_suggests_wait() {
    let f = Fixture::new();
    let coordinator = f.run("exec /bin/cat");
    let path = install(
        &f,
        "#!/bin/sh\nprintf '\\033[?1049h\\033[?2026h\\033[2;4Hworker ready\\033[?2026l'\nexec /bin/cat\n",
    );
    let worker = start_worker(&f, &coordinator, &path, &["--spec", "Show a screen"]);
    let dispatch = id(&worker["dispatch_id"]);
    until(|| {
        let page = call(&f, &coordinator, &["worker-read", "--dispatch", &dispatch]);
        assert_eq!(page["source"], "screen");
        page["lines"] == serde_json::json!(["", "   worker ready"])
    });
    let stream = call(
        &f,
        &coordinator,
        &["worker-read", "--dispatch", &dispatch, "--cursor", "0"],
    );
    assert_eq!(stream["source"], "stream");
    assert_eq!(stream["lines"], serde_json::json!([]));

    let escalation = call(
        &f,
        &id(&worker["terminal"]),
        &[
            "send",
            "--type",
            "escalation",
            "--subject",
            "Blocked",
            "--body",
            "Need a decision",
        ],
    );
    assert_eq!(
        escalation["next"],
        "Wait for the coordinator with krill orchestration check --wait."
    );
}

#[test]
fn worker_start_retry_spawns_once() {
    let f = Fixture::new();
    let coordinator = f.run("exec /bin/cat");
    let client = f.client().unwrap();
    let key = wire::RequestKey {
        caller: wire::Caller {
            terminal: coordinator.parse().unwrap(),
        },
        request_id: "repeat-start".into(),
    };
    let req = wire::WorkerPrepare {
        key: key.clone(),
        agent: AgentKind::Claude,
        task_id: None,
        run_id: None,
        retry_of: None,
        spec: Some("test".into()),
        keep_open: true,
        placement: "current".into(),
        model: None,
        agent_args: Vec::new(),
        kind: None,
        slot: None,
        slot_index: None,
        promote: false,
        promote_allowed: false,
        fence: None,
    };
    let prepared: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, &req).unwrap();
    let repeated: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, &req).unwrap();
    assert_eq!(prepared.dispatch_id, repeated.dispatch_id);
    let req = wire::WorkerSpawn {
        key,
        dispatch_id: prepared.dispatch_id,
        run: RunParams {
            request_id: None,
            agent: Some(AgentKind::Claude),
            cwd: prepared.cwd,
            argv: vec![
                "/bin/sh".into(),
                "-c".into(),
                "exec /bin/cat".into(),
                prepared.preamble,
            ],
            env: Vec::new(),
            label: None,
            cols: 80,
            rows: 24,
        },
    };
    let first: Value = client.call(wire::WORKER_SPAWN, &req).unwrap();
    let second: Value = f.client().unwrap().call(wire::WORKER_SPAWN, &req).unwrap();
    assert_eq!(first, second);
    let terminals: LsResult = client.call(api::LS, &Empty {}).unwrap();
    assert_eq!(terminals.terms.len(), 2);
    let response = call(
        &f,
        &coordinator,
        &["request-show", "--request", "repeat-start"],
    );
    assert_eq!(response["worker_spawn"]["status"], "completed");
}

#[test]
fn worker_start_rejects_a_reused_request_with_different_agent_args() {
    let f = Fixture::new();
    let coordinator = f.run("exec /bin/cat");
    let path = install(
        &f,
        "#!/bin/sh\nprintf '%s\\n' \"$@\" > \"$HOME/worker-argv\"\nexec /bin/cat\n",
    );
    let config = f.home.join("config.toml");
    fs::write(&config, "[agents.claude]\nargs = [\"--configured\"]\n").unwrap();
    let flags = ["--request-id", "repeat-args", "--spec", "Keep working"];
    let first = start_worker(&f, &coordinator, &path, &flags);
    let repeated = start_worker(&f, &coordinator, &path, &flags);
    assert_eq!(first["dispatch_id"], repeated["dispatch_id"]);
    let argv = f.home.join("worker-argv");
    until(|| fs::read_to_string(&argv).is_ok_and(|args| args.contains("--configured\n--\n")));
    fs::write(config, "[agents.claude]\nargs = []\n").unwrap();
    let output = orch(&f, &coordinator)
        .env("PATH", path)
        .args(["worker-start", "--agent", "claude", "--keep-open", "--json"])
        .args(flags)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    let response: Value = json(&String::from_utf8(output.stdout).unwrap());
    assert_eq!(response["error"]["code"], "request_conflict");
    let terminals: LsResult = f.client().unwrap().call(api::LS, &Empty {}).unwrap();
    assert_eq!(terminals.terms.len(), 2);
}

#[test]
fn report_from_other_terminal_rejected() {
    let f = Fixture::new();
    let coordinator = f.run("exec /bin/cat");
    let impostor = f.run("exec /bin/cat");
    let worker = start_worker(
        &f,
        &coordinator,
        &install(&f, IDLE_WORKER),
        &["--spec", "stay live"],
    );
    let output = orch(&f, &impostor)
        .args([
            "send",
            "--type",
            "worker_done",
            "--subject",
            "fake",
            "--body",
            "fake",
            "--dispatch-id",
            &id(&worker["dispatch_id"]),
            "--outcome",
            "succeeded",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(!output.status.success());
    let response: Value = json(&String::from_utf8(output.stdout).unwrap());
    assert_eq!(response["error"]["code"], "worker_identity_changed");
    assert_eq!(
        call(&f, &coordinator, &["check"])["messages"],
        serde_json::json!([])
    );
    let stopped = call(
        &f,
        &coordinator,
        &["worker-stop", "--dispatch", &id(&worker["dispatch_id"])],
    );
    assert_eq!(stopped["dispatch"]["status"], "stopped");
}

#[test]
fn orchestration_messages_survive_daemon_restart() {
    let f = Fixture::new();
    let terminal = f.run("exec /bin/cat");
    let address = format!("term:{terminal}");
    let sent = call(
        &f,
        &terminal,
        &[
            "send",
            "--to",
            &address,
            "--type",
            "note",
            "--subject",
            "persist",
            "--body",
            "durable",
        ],
    );
    let generation = f.info().generation;
    drop(f.ok(&["daemon", "restart"]));
    assert_ne!(f.info().generation, generation);
    let copied = call(&f, &terminal, &["check"]);
    assert_eq!(
        copied["messages"].as_array().unwrap().first().unwrap()["sequence"],
        sent["sequence"]
    );
    assert_eq!(
        call(&f, &terminal, &["check"])["messages"],
        serde_json::json!([])
    );
}

#[test]
fn check_wait_wakes_on_send_and_suppresses_pointer() {
    let f = Fixture::new();
    let terminal = start_agent(&f, &install(&f, COORDINATOR));
    let mut checking = ChildGuard(
        orch(&f, &terminal)
            .args(["check", "--wait", "--timeout-ms", "25000", "--json"])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    let mut stderr = BufReader::new(checking.0.stderr.take().unwrap());
    let mut tick = String::new();
    assert_ne!(stderr.read_line(&mut tick).unwrap(), 0);
    assert_eq!(json::<Value>(&tick)["_keepalive"], true);
    let address = format!("term:{terminal}");
    let _sent = call(
        &f,
        &terminal,
        &[
            "send",
            "--to",
            &address,
            "--type",
            "note",
            "--subject",
            "wake",
            "--body",
            "message",
        ],
    );
    let mut result = String::new();
    let _bytes = checking
        .0
        .stdout
        .take()
        .unwrap()
        .read_to_string(&mut result)
        .unwrap();
    assert!(checking.wait().success());
    let result: Value = json_result(&result);
    let message = result["messages"].as_array().unwrap().first().unwrap();
    assert_eq!(message["body"], "message");
    assert!(message["delivered_at"].is_null());
    assert!(
        !f.ok(&["terminal", "read", "--terminal", &terminal])
            .contains("krill orchestration message(s)")
    );
}
