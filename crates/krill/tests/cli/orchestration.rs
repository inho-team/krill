use std::fs;
use std::io::{BufRead, BufReader, Read};
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::time::{Duration, Instant};

use krill_client::{Client, ClientError};
use krill_protocol::api::{self, AgentKind, Empty, LsResult, RunParams, RunResult};
use krill_protocol::errors;
use krill_protocol::orch as wire;
use krill_protocol::rpc::RpcError;
use krill_protocol::worktree::{
    RepoSelector, SetupMode, WorktreeCreateParams, WorktreeCreateResult,
};
use serde::Serialize;
use serde_json::{Value, json as value};

use super::fixture::{ChildGuard, Fixture, json, json_result, text, until};

#[path = "orchestration_decisions.rs"]
mod decisions;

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

fn write_slots(f: &Fixture) {
    write_slots_with_threshold(f, 2);
}

fn write_slots_with_threshold(f: &Fixture, handover_after: u32) {
    fs::write(
        f.home.join("config.toml"),
        format!(
            "[orch]\nhandover_after = {handover_after}\nmax_parallel_checks = 2\n\
             [[orch.slots]]\nname = 'light'\nagent = 'claude'\non_repeat = 'promote'\n\
             [[orch.slots]]\nname = 'core'\nagent = 'claude'\nmodel = 'm'\n",
        ),
    )
    .unwrap();
}

#[test]
fn worker_start_without_slots_behaves_as_before() {
    let f = Fixture::new();
    let terminal = f.run("exec /bin/cat");
    let started = start_worker(
        &f,
        &terminal,
        &install(&f, IDLE_WORKER),
        &["--spec", "Legacy", "--model", "m"],
    );
    assert_eq!(
        started
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect::<Vec<_>>(),
        [
            "cwd",
            "dispatch_id",
            "holder_pid",
            "next",
            "request_id",
            "run_id",
            "task_id",
            "terminal",
            "worktree"
        ]
    );
    let shown = call(
        &f,
        &terminal,
        &["worker-show", "--dispatch", &id(&started["dispatch_id"])],
    );
    assert_eq!(shown["dispatch"]["agent"], "claude");
    assert!(shown["dispatch"]["slot"].is_null());
}

#[test]
fn worker_start_kind_uses_folded_slot() {
    let f = Fixture::new();
    write_slots(&f);
    let terminal = f.run("exec /bin/cat");
    let output = text(
        orch(&f, &terminal)
            .env("PATH", install(&f, IDLE_WORKER))
            .args([
                "worker-start",
                "--kind",
                "ui",
                "--spec",
                "UI",
                "--no-agent-args",
                "--json",
            ])
            .output()
            .unwrap(),
    );
    let started: Value = json_result(&output);
    let shown = call(
        &f,
        &terminal,
        &["worker-show", "--dispatch", &id(&started["dispatch_id"])],
    );
    assert_eq!(shown["dispatch"]["slot"], "core");
    assert_eq!(shown["dispatch"]["slot_index"], 1);
    assert_ne!(shown["dispatch"]["promote_allowed"], true);
    let slots: Value = json_result(&f.ok(&["orchestration", "slots", "--json"]));
    assert_eq!(slots["slots"][1]["model"], "m");
    assert_eq!(slots["kinds"]["ui"], "core");
}

fn task_with_ui_kind(f: &Fixture, terminal: &str) -> String {
    drop(call(
        f,
        terminal,
        &["run-create", "--objective", "Slot dispatch"],
    ));
    let created = call(
        f,
        terminal,
        &["task-create", "--kind", "ui", "--spec", "UI"],
    );
    id(created.pointer("/task/id").unwrap())
}

fn dispatch_saved_task(f: &Fixture, kind_override: &[&str], [kind, slot]: [&str; 2]) {
    let terminal = f.run("exec /bin/cat");
    let task = task_with_ui_kind(f, &terminal);
    drop(call(
        f,
        &terminal,
        &["run-create", "--objective", "Newer run"],
    ));
    let output = text(
        orch(f, &terminal)
            .env("PATH", install(f, IDLE_WORKER))
            .args(["worker-start", "--task", &task, "--json"])
            .args(kind_override)
            .output()
            .unwrap(),
    );
    let started: Value = json_result(&output);
    let shown = call(
        f,
        &terminal,
        &[
            "worker-show",
            "--id",
            &id(started.get("dispatch_id").unwrap()),
        ],
    );
    assert_eq!(
        shown.pointer("/dispatch/kind").and_then(Value::as_str),
        Some(kind)
    );
    assert_eq!(
        shown.pointer("/dispatch/slot").and_then(Value::as_str),
        Some(slot)
    );
    assert_eq!(
        shown
            .pointer("/dispatch/promote_allowed")
            .and_then(Value::as_bool)
            .unwrap_or_default(),
        slot == "light"
    );
    let listed = call(
        f,
        &terminal,
        &["task-list", "--run", &id(started.get("run_id").unwrap())],
    );
    assert_eq!(
        listed.pointer("/tasks/0/kind").and_then(Value::as_str),
        Some("ui")
    );
}

#[test]
fn worker_start_reads_stored_task_kind() {
    let f = Fixture::new();
    write_slots(&f);
    dispatch_saved_task(&f, &[], ["ui", "core"]);
}

#[test]
fn worker_start_overrides_kind_for_dispatch_only() {
    let f = Fixture::new();
    write_slots(&f);
    dispatch_saved_task(&f, &["--kind", "test"], ["test", "light"]);
}

#[test]
fn explicit_foreign_agent_leaves_no_slot_metadata() {
    let f = Fixture::new();
    write_slots(&f);
    let config = f.home.join("config.toml");
    let settings =
        fs::read_to_string(&config)
            .unwrap()
            .replacen("agent = 'claude'", "agent = 'codex'", 1);
    fs::write(config, settings).unwrap();
    let coordinator = f.run("exec /bin/cat");
    let worker = start_worker(
        &f,
        &coordinator,
        &install(&f, IDLE_WORKER),
        &["--spec", "Use Claude", "--slot", "light"],
    );
    let shown = show_dispatch(
        &f.client().unwrap(),
        worker["dispatch_id"].as_i64().unwrap(),
    );
    let dispatch = &shown["dispatch"];
    assert_eq!(dispatch["agent"], "claude");
    assert!(dispatch["slot"].is_null());
    assert!(dispatch["slot_index"].is_null());
    assert!(!dispatch["promote_allowed"].as_bool().unwrap_or_default());
}

#[test]
fn worker_start_requires_agent_when_slots_are_unconfigured() {
    let f = Fixture::new();
    let terminal = f.run("exec /bin/cat");
    let task = task_with_ui_kind(&f, &terminal);
    let output = orch(&f, &terminal)
        .args(["worker-start", "--task", &task, "--json"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    let message = String::from_utf8(output.stderr).unwrap();
    assert!(message.contains("슬롯") && message.contains("--agent"));
}

#[test]
fn slots_errors_name_the_config_file_and_key() {
    let f = Fixture::new();
    let config = f.home.join("config.toml");
    for (contents, key) in [
        ("[[orch.slots]]\nname = 'one'\nagent = 'invalid'\n", "agent"),
        (
            "[[orch.slots]]\nname = 'one'\nagent = 'claude'\n[[orch.slots]]\nname = 'one'\nagent = 'codex'\n",
            "orch.slots[1].name",
        ),
        ("[orch.kinds]\nui = 'missing'\n", "orch.kinds.ui"),
    ] {
        fs::write(&config, contents).unwrap();
        let output = f
            .cli()
            .args(["orchestration", "slots", "--json"])
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1));
        let result: Value = json(&String::from_utf8(output.stdout).unwrap());
        let message = result["error"]["message"].as_str().unwrap();
        assert!(
            message.contains(config.to_str().unwrap()) && message.contains(key),
            "{message}"
        );
    }
}

#[test]
fn worker_start_retry_reads_stored_kind_and_promotes_one_slot() {
    let f = Fixture::new();
    write_slots(&f);
    let terminal = f.run("exec /bin/cat");
    let path = install(&f, IDLE_WORKER);
    let start = |args: &[&str]| -> Value {
        json_result(&text(
            orch(&f, &terminal)
                .env("PATH", &path)
                .args(["worker-start", "--keep-open", "--json"])
                .args(args)
                .output()
                .unwrap(),
        ))
    };
    let report_failure = |worker: &Value| {
        drop(call(
            &f,
            &id(&worker["terminal"]),
            &[
                "send",
                "--type",
                "worker_done",
                "--outcome",
                "failed",
                "--subject",
                "Blocked",
                "--body",
                "Cannot continue",
            ],
        ));
    };
    let client = f.client().unwrap();
    let first = start(&["--spec", "Routine", "--kind", "test"]);
    report_failure(&first);
    let second = start(&["--retry-of", &id(&first["dispatch_id"])]);
    let second_id = second["dispatch_id"].as_i64().unwrap();
    let retried = show_dispatch(&client, second_id);
    assert_eq!(retried["dispatch"]["slot"], "light");
    report_failure(&second);
    let handed_over = show_dispatch(&client, second_id);
    assert_eq!(handed_over["dispatch"]["status"], "handover");
    let third = start(&["--retry-of", &second_id.to_string(), "--promote"]);
    let promoted = show_dispatch(&client, third["dispatch_id"].as_i64().unwrap());
    assert_eq!(promoted["dispatch"]["slot"], "core");
    assert_eq!(promoted["dispatch"]["promoted"], true);
}

#[test]
fn configured_handover_threshold_applies_to_worker_failure() {
    assert_second_failure_uses_config(SecondFailure::Report, "failed");
}

#[test]
fn configured_handover_threshold_applies_to_worker_stop() {
    assert_second_failure_uses_config(SecondFailure::Stop, "stopped");
}

#[test]
fn configured_handover_threshold_applies_to_start_failure() {
    assert_second_failure_uses_config(SecondFailure::Start, "failed");
}

#[derive(Clone, Copy)]
enum SecondFailure {
    Report,
    Stop,
    Start,
}

fn assert_second_failure_uses_config(second_event: SecondFailure, expected: &str) {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    write_slots_with_threshold(&f, 3);
    let path = install(&f, IDLE_WORKER);
    let first = start_worker(
        &f,
        &coordinator,
        &path,
        &["--spec", "Retry policy", "--slot", "light"],
    );
    let client = f.client().unwrap();
    let dispatch_id = |worker: &Value| worker.get("dispatch_id").and_then(Value::as_i64).unwrap();
    let fail = |worker: &Value| {
        send_completion(
            &client,
            &id(worker.get("terminal").unwrap()),
            dispatch_id(worker),
            wire::WorkerOutcome::Failed,
        )
    };
    let stop = |worker: &Value| {
        call(
            &f,
            &coordinator,
            &[
                "worker-stop",
                "--dispatch",
                &dispatch_id(worker).to_string(),
            ],
        )
    };
    let first_id = dispatch_id(&first);
    let retry = || {
        start_worker(
            &f,
            &coordinator,
            &path,
            &["--retry-of", &first_id.to_string(), "--slot", "light"],
        )
    };
    let second = match second_event {
        SecondFailure::Report => {
            assert_eq!(stop(&first).pointer("/dispatch/status").unwrap(), "stopped");
            let next = retry();
            drop(fail(&next));
            dispatch_id(&next)
        }
        SecondFailure::Stop => {
            assert_eq!(fail(&first).pointer("/dispatch/status").unwrap(), "failed");
            let next = retry();
            drop(stop(&next));
            dispatch_id(&next)
        }
        SecondFailure::Start => {
            assert_eq!(fail(&first).pointer("/dispatch/status").unwrap(), "failed");
            failed_retry_start(&f, &client, &coordinator, first_id)
        }
    };
    assert_eq!(
        show_dispatch(&client, second)
            .pointer("/dispatch/status")
            .unwrap(),
        expected
    );
}

fn failed_retry_start(f: &Fixture, client: &Client, coordinator: &str, previous: i64) -> i64 {
    let mut request = prepare_request(coordinator, "failed-start", "current");
    request.retry_of = Some(previous);
    request.slot = Some("light".into());
    request.slot_index = Some(0);
    let prepared: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, &request).unwrap();
    let run = spawn_request(f, &request, &prepared, &f.home.join("missing"), "true");
    assert!(client.call::<_, Value>(wire::WORKER_SPAWN, &run).is_err());
    prepared.dispatch_id
}

#[test]
fn cli_fenced_worker_uses_coordinator_head_and_rejects_current() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    drop(git_at(&root, &["branch", "previous-base"]));
    let coordinator = coordinator_at(&f, &root);
    drop(text(
        f.cli()
            .current_dir(&root)
            .args(["repo", "add", "."])
            .output()
            .unwrap(),
    ));
    drop(text(
        f.cli()
            .current_dir(&root)
            .args(["repo", "set-base", "previous-base"])
            .output()
            .unwrap(),
    ));
    fs::write(root.join("src/api.rs"), "contract\n").unwrap();
    let head = commit_all(&root, "contract");
    fs::write(root.join("src/base"), "dirty\n").unwrap();
    let task = call(
        &f,
        &coordinator,
        &[
            "task-create",
            "--kind",
            "logic",
            "--spec",
            "CLI fence",
            "--allow",
            "src/**",
            "--deny",
            "src/private.rs",
            "--done-cmd",
            "true",
            "--verify-timeout",
            "42",
        ],
    );
    assert_eq!(task["task"]["fence"]["fence"]["verify_timeout_secs"], 42);
    let task = id(&task["task"]["id"]);
    let rejected = orch(&f, &coordinator)
        .args([
            "worker-start",
            "--task",
            &task,
            "--agent",
            "claude",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(!rejected.status.success());
    let rejected: Value = json(&String::from_utf8(rejected.stdout).unwrap());
    assert_eq!(rejected["error"]["code"], errors::FENCE_REQUIRES_WORKTREE);
    assert!(
        rejected["error"]["message"]
            .as_str()
            .unwrap()
            .contains("--worktree new")
    );
    let started: Value = json_result(&text(
        orch(&f, &coordinator)
            .env("PATH", install(&f, IDLE_WORKER))
            .env("KRILL_WORKTREES", f.home.join("worktrees"))
            .args([
                "worker-start",
                "--task",
                &task,
                "--agent",
                "claude",
                "--worktree",
                "new",
                "--json",
            ])
            .output()
            .unwrap(),
    ));
    assert_eq!(started["skipped_uncommitted"], value!(["src/base"]));
    assert_checkout(Path::new(started["cwd"].as_str().unwrap()), &head);
}

#[test]
fn cli_contract_takeover_and_escalation_reason() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    let head = fence_repo(&root);
    let coordinator = coordinator_at(&f, &root);
    let edit = |args: &[&str]| call(&f, &coordinator, args);
    assert_eq!(
        edit(&["run-contract", "--add", "src/**", "--add", "api/**"])["contract"],
        value!(["src/**", "api/**"])
    );
    assert_eq!(
        edit(&["run-contract", "--remove", "api/**"])["contract"],
        value!(["src/**"])
    );
    assert_eq!(
        edit(&["run-contract", "--list"])["contract"],
        value!(["src/**"])
    );
    let task = id(&edit(&["task-create", "--spec", "Take over"])["task"]["id"]);
    let takeover = edit(&[
        "task-takeover",
        "--task",
        &task,
        "--workdir",
        root.to_str().unwrap(),
    ]);
    assert_eq!(takeover["dispatch"]["base_commit"], head);
    assert_eq!(takeover["dispatch"]["mode"], "takeover");
    let worker = start_worker(
        &f,
        &coordinator,
        &install(&f, IDLE_WORKER),
        &["--spec", "Escalate"],
    );
    let reported = call(
        &f,
        &id(&worker["terminal"]),
        &[
            "send",
            "--type",
            "escalation",
            "--reason",
            "question_unanswerable",
            "--subject",
            "Blocked",
            "--body",
            "Need a decision",
        ],
    );
    let inbox = edit(&["peek", "--types", "escalation"]);
    assert_eq!(inbox["messages"][0]["sequence"], reported["sequence"]);
    assert_eq!(
        inbox["messages"][0]["payload"]["reason"],
        "question_unanswerable"
    );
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
        replay_only: false,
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
const FENCE_WORKER: &str = r#"#!/bin/sh
printf '\033]7501;state=working\007'
while [ ! -f .git/report ]; do /bin/sleep 0.02; done
printf 'ok\n' > src/ok
if [ -f .git/bounce ]; then printf 'changed\n' > Cargo.lock; fi
"$HOME/fence-cli" orchestration send --type worker_done --subject Done --body completed --outcome succeeded --json || exit
if [ -f .git/bounce ]; then
    "$HOME/fence-cli" orchestration check --wait --types note --timeout-ms 8000 --json || exit
    /usr/bin/git restore Cargo.lock || exit
    "$HOME/fence-cli" orchestration send --type worker_done --subject Fixed --body completed --outcome succeeded --json || exit
fi
exec /bin/cat
"#;

const GATED_CHECK: &str =
    "touch .git/check-started; while [ ! -f .git/release ]; do sleep 0.02; done";

static NEXT_FENCE_WORKER: AtomicUsize = AtomicUsize::new(0);

struct FencedWorker {
    terminal: String,
    dispatch: String,
    workdir: PathBuf,
}

impl FencedWorker {
    fn launch(f: &Fixture, coordinator: &str, commands: &[&str], bounce: bool) -> Self {
        let worker = Self::prepare(f, coordinator, commands, bounce);
        worker.report();
        worker
    }

    fn prepare(f: &Fixture, coordinator: &str, commands: &[&str], bounce: bool) -> Self {
        let name = format!(
            "fenced-{}",
            NEXT_FENCE_WORKER.fetch_add(1, Ordering::Relaxed)
        );
        let client = f.client().unwrap();
        let task = create_task(&client, coordinator, &name, Some(source_fence(commands)));
        let launcher = f.home.join("fence-cli");
        if !launcher.exists() {
            std::os::unix::fs::symlink(env!("CARGO_BIN_EXE_krill"), launcher).unwrap();
        }
        let workdir = f.home.join(&name);
        drop(fence_repo(&workdir));
        if bounce {
            fs::write(workdir.join(".git/bounce"), "").unwrap();
        }
        let mut req = prepare_request(
            coordinator,
            &format!("spawn-{name}"),
            workdir.to_str().unwrap(),
        );
        req.task_id = task.pointer("/task/id").and_then(Value::as_i64);
        let prepared = client.call(wire::WORKER_PREPARE, &req).unwrap();
        let spawned: Value = client
            .call(
                wire::WORKER_SPAWN,
                &spawn_request(f, &req, &prepared, &workdir, FENCE_WORKER),
            )
            .unwrap();
        Self {
            terminal: id(spawned.get("terminal").unwrap()),
            dispatch: id(spawned.get("dispatch_id").unwrap()),
            workdir,
        }
    }

    fn report(&self) {
        fs::write(self.workdir.join(".git/report"), "").unwrap();
    }

    fn show(&self, f: &Fixture, coordinator: &str) -> Value {
        call(
            f,
            coordinator,
            &["worker-show", "--dispatch", &self.dispatch],
        )
    }

    fn release_check(&self) {
        fs::write(self.workdir.join(".git/release"), "").unwrap();
    }

    fn wait_for_check(&self) {
        until(|| self.workdir.join(".git/check-started").exists());
    }
}

fn fence_repo(workdir: &Path) -> String {
    fs::create_dir_all(workdir.join("src")).unwrap();
    fs::create_dir_all(workdir.join("tests")).unwrap();
    drop(git_at(workdir, &["init", "-q"]));
    fs::write(workdir.join("Cargo.lock"), "original\n").unwrap();
    fs::write(workdir.join("src/base"), "base\n").unwrap();
    fs::write(workdir.join("tests/smoke"), "test\n").unwrap();
    commit_all(workdir, "base")
}

fn git_at(workdir: &Path, args: &[&str]) -> String {
    text(
        Command::new("/usr/bin/git")
            .args(args)
            .current_dir(workdir)
            .output()
            .unwrap(),
    )
}

fn commit_all(workdir: &Path, subject: &str) -> String {
    drop(git_at(workdir, &["add", "."]));
    drop(git_at(
        workdir,
        &[
            "-c",
            "user.name=Krill Test",
            "-c",
            "user.email=krill@example.test",
            "-c",
            "commit.gpgsign=false",
            "commit",
            "-qm",
            subject,
        ],
    ));
    git_at(workdir, &["rev-parse", "HEAD"]).trim().into()
}

fn fence_coordinator(f: &Fixture) -> String {
    let root = f.home.join("coordinator");
    drop(fence_repo(&root));
    coordinator_at(f, &root)
}

fn fence_report(f: &Fixture, coordinator: &str) -> Value {
    let result = call(
        f,
        coordinator,
        &[
            "check",
            "--wait",
            "--types",
            "worker_done",
            "--limit",
            "1",
            "--timeout-ms",
            "8000",
        ],
    );
    result.pointer("/messages/0").unwrap().clone()
}

#[test]
fn orchestration_fenced_worker_passes_checks_and_completes() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = FencedWorker::launch(&f, &coordinator, &["test -f src/ok"], false);
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["payload"]["outcome"], "succeeded");
    assert_eq!(report["payload"]["queued_checks"], 0);
    let shown = worker.show(&f, &coordinator);
    assert_eq!(shown["dispatch"]["status"], "completed");
    let check = shown["checks"].as_array().unwrap().first().unwrap();
    assert_eq!(check["check_key"], "cmd:1");
    assert_eq!(check["ok"], true);
}

#[test]
fn orchestration_fenced_violation_bounces_then_passes() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = FencedWorker::launch(&f, &coordinator, &["test -f src/ok"], true);
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["subject"], "Fixed");
    let shown = worker.show(&f, &coordinator);
    assert_eq!(shown["dispatch"]["status"], "completed");
    assert_eq!(shown["bounce_count"], 1);
    let checks = shown["checks"].as_array().unwrap();
    assert_eq!(checks.len(), 2);
    assert_eq!(checks.first().unwrap()["check_key"], "path:Cargo.lock");
    assert_eq!(checks.first().unwrap()["ok"], false);
    assert_eq!(checks.last().unwrap()["ok"], true);
}

#[test]
fn orchestration_second_worker_done_while_verifying_is_rejected() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = FencedWorker::launch(&f, &coordinator, &[GATED_CHECK], false);
    worker.wait_for_check();
    assert_eq!(
        worker.show(&f, &coordinator)["dispatch"]["status"],
        "verifying"
    );
    let second = orch(&f, &worker.terminal)
        .args([
            "send",
            "--type",
            "worker_done",
            "--subject",
            "Second",
            "--body",
            "duplicate",
            "--outcome",
            "succeeded",
            "--json",
        ])
        .output()
        .unwrap();
    assert!(!second.status.success());
    let display = format!(
        "{}{}",
        String::from_utf8_lossy(&second.stdout),
        String::from_utf8_lossy(&second.stderr)
    );
    assert!(display.contains("being verified"), "{display}");
    worker.release_check();
    assert_eq!(fence_report(&f, &coordinator)["subject"], "Done");
}

#[test]
fn orchestration_restart_requeues_verifying_once() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = FencedWorker::launch(&f, &coordinator, &["test -f src/ok", GATED_CHECK], false);
    worker.wait_for_check();
    let shown = worker.show(&f, &coordinator);
    assert!(shown["dispatch"]["verify_started_at"].is_i64());
    assert_eq!(shown["checks"].as_array().unwrap().len(), 1);
    let generation = f.info().generation;
    drop(f.ok(&["daemon", "restart"]));
    assert_ne!(f.info().generation, generation);
    worker.release_check();
    assert_eq!(fence_report(&f, &coordinator)["subject"], "Done");
    let shown = worker.show(&f, &coordinator);
    let checks = shown["checks"].as_array().unwrap();
    assert_eq!(checks.len(), 2);
    assert_eq!(checks.first().unwrap()["check_key"], "cmd:1");
    assert_eq!(checks.last().unwrap()["check_key"], "cmd:2");
}

#[test]
fn orchestration_restart_requeues_verifying_after_terminal_read_error() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let unreadable = FencedWorker::prepare(&f, &coordinator, &[], false);
    let worker = FencedWorker::launch(&f, &coordinator, &[GATED_CHECK], false);
    worker.wait_for_check();
    assert!(worker.show(&f, &coordinator)["dispatch"]["verify_started_at"].is_i64());
    let mut store = krill_core::store::Store::open(&f.paths.db()).unwrap();
    store
        .write(|tx| {
            assert_eq!(
                tx.execute(
                    "UPDATE dispatches SET env = '{}' WHERE id = ?1",
                    [&unreadable.dispatch],
                )?,
                1
            );
            assert!(
                krill_ai::orch::dispatches::current(tx, unreadable.terminal.parse().unwrap())
                    .is_err()
            );
            Ok(())
        })
        .unwrap();
    drop(store);
    let generation = f.info().generation;
    drop(f.ok(&["daemon", "restart"]));
    assert_ne!(f.info().generation, generation);
    worker.release_check();
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["sender"], format!("dispatch:{}", worker.dispatch));
    let shown = worker.show(&f, &coordinator);
    assert_eq!(shown["dispatch"]["status"], "completed");
    assert_eq!(shown["checks"].as_array().unwrap().len(), 1);
}

#[test]
fn worker_stop_supersedes_an_in_progress_verification() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    fs::write(
        f.home.join("config.toml"),
        "[orch]\nmax_parallel_checks = 1\n",
    )
    .unwrap();
    let worker = FencedWorker::launch(&f, &coordinator, &[GATED_CHECK], false);
    worker.wait_for_check();
    let stopped = call(
        &f,
        &coordinator,
        &["worker-stop", "--dispatch", &worker.dispatch],
    );
    assert_eq!(stopped["dispatch"]["status"], "stopped");
    let next = FencedWorker::launch(&f, &coordinator, &["true"], false);
    worker.release_check();
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["sender"], format!("dispatch:{}", next.dispatch));
    let shown = worker.show(&f, &coordinator);
    assert_eq!(shown["dispatch"]["status"], "stopped");
    assert!(shown["dispatch"]["report_sequence"].is_null());
    let checks = shown["checks"].as_array().unwrap();
    assert_eq!(checks.len(), 1);
    assert_eq!(checks[0]["check_key"], "stopped");
}

#[test]
fn worker_stop_preserves_the_coordinator_for_a_verifying_takeover() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let client = f.client().unwrap();
    let task = create_task(
        &client,
        &coordinator,
        "cancel-takeover",
        Some(source_fence(&[GATED_CHECK])),
    );
    let takeover: Value = client
        .call(
            wire::TASK_TAKEOVER,
            &wire::TaskTakeover {
                key: request_key(&coordinator, "takeover-for-stop"),
                task_id: task["task"]["id"].as_i64().unwrap(),
                workdir: None,
                env: Vec::new(),
            },
        )
        .unwrap();
    let takeover_id = takeover["dispatch"]["id"].as_i64().unwrap();
    let _report = send_completion(
        &client,
        &coordinator,
        takeover_id,
        wire::WorkerOutcome::Succeeded,
    );
    let git = f.home.join("coordinator/.git");
    until(|| git.join("check-started").exists());
    let stopped = call(
        &f,
        &coordinator,
        &["worker-stop", "--dispatch", &takeover_id.to_string()],
    );
    assert_eq!(stopped["dispatch"]["status"], "stopped");
    fs::write(git.join("release"), "").unwrap();
    let next = FencedWorker::launch(&f, &coordinator, &["true"], false);
    assert_eq!(
        fence_report(&f, &coordinator)["sender"],
        format!("dispatch:{}", next.dispatch)
    );
    let shown = show_dispatch(&client, takeover_id);
    assert_eq!(shown["dispatch"]["status"], "stopped");
    assert_eq!(shown["terminal"]["agent"], "claude");
    assert_eq!(shown["checks"].as_array().unwrap(), &Vec::<Value>::new());
}

#[test]
fn internal_verifier_errors_settle_the_dispatch() {
    for (table, condition) in [
        ("dispatch_checks", "NEW.check_key = 'cmd:1'"),
        ("messages", "NEW.type = 'worker_done'"),
    ] {
        let f = Fixture::new();
        let coordinator = fence_coordinator(&f);
        let worker = FencedWorker::prepare(&f, &coordinator, &["true"], false);
        write_test_db(
            &f,
            &format!(
                "CREATE TRIGGER fail_verify BEFORE INSERT ON {table} WHEN {condition}
                 BEGIN SELECT RAISE(FAIL, 'injected verifier error'); END;"
            ),
        );
        worker.report();
        until(|| worker.show(&f, &coordinator)["dispatch"]["status"] == "failed");
        let shown = worker.show(&f, &coordinator);
        assert!(shown["dispatch"]["verify_started_at"].is_null());
        let checks = shown["checks"].as_array().unwrap();
        let failure = checks
            .iter()
            .find(|check| check["check_key"] == "internal")
            .unwrap();
        assert_eq!(failure["ok"], false);
        assert!(
            failure["output_tail"]
                .as_str()
                .unwrap()
                .contains("injected verifier error")
        );
    }
}

#[test]
fn unsettled_internal_failure_releases_claim_until_next_kick() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = FencedWorker::prepare(
        &f,
        &coordinator,
        &["echo attempted >> .git/attempts"],
        false,
    );
    write_test_db(
        &f,
        "CREATE TRIGGER reject_checks BEFORE INSERT ON dispatch_checks
         BEGIN SELECT RAISE(FAIL, 'injected persistent storage error'); END;",
    );
    worker.report();
    until(|| worker.workdir.join(".git/attempts").exists());
    until(|| {
        let shown = worker.show(&f, &coordinator);
        shown["dispatch"]["status"] == "verifying"
            && shown["dispatch"]["verify_started_at"].is_null()
    });
    write_test_db(&f, "DROP TRIGGER reject_checks;");
    let next = FencedWorker::launch(&f, &coordinator, &["true"], false);
    until(|| worker.show(&f, &coordinator)["dispatch"]["status"] == "completed");
    until(|| next.show(&f, &coordinator)["dispatch"]["status"] == "completed");
    let shown = worker.show(&f, &coordinator);
    assert_eq!(shown["checks"].as_array().unwrap().len(), 1);
    let attempts = fs::read_to_string(worker.workdir.join(".git/attempts")).unwrap();
    assert_eq!(attempts.lines().count(), 2);
}

#[test]
fn claim_release_error_is_retried_on_the_next_kick() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    fs::write(
        f.home.join("config.toml"),
        "[orch]\nmax_parallel_checks = 1\n",
    )
    .unwrap();
    let worker = FencedWorker::prepare(&f, &coordinator, &[GATED_CHECK], false);
    write_test_db(
        &f,
        &format!(
            "CREATE TRIGGER reject_checks BEFORE INSERT ON dispatch_checks WHEN NEW.dispatch_id = {id}
             BEGIN SELECT RAISE(FAIL, 'injected check error'); END;
             CREATE TRIGGER reject_release BEFORE UPDATE OF verify_started_at ON dispatches
             WHEN OLD.id = {id} AND OLD.verify_started_at IS NOT NULL AND NEW.verify_started_at IS NULL
             BEGIN SELECT RAISE(FAIL, 'injected claim release error'); END;",
            id = worker.dispatch,
        ),
    );
    worker.report();
    worker.wait_for_check();
    let next = FencedWorker::launch(&f, &coordinator, &["true"], false);
    worker.release_check();
    until(|| next.show(&f, &coordinator)["dispatch"]["status"] == "completed");
    assert!(worker.show(&f, &coordinator)["dispatch"]["verify_started_at"].is_i64());

    write_test_db(
        &f,
        "DROP TRIGGER reject_checks; DROP TRIGGER reject_release;",
    );
    let third = FencedWorker::launch(&f, &coordinator, &["true"], false);
    until(|| worker.show(&f, &coordinator)["dispatch"]["status"] == "completed");
    until(|| third.show(&f, &coordinator)["dispatch"]["status"] == "completed");
}

fn write_test_db(f: &Fixture, sql: &str) {
    krill_core::store::Store::open(&f.paths.db())
        .unwrap()
        .write(|tx| {
            tx.execute_batch(sql)?;
            Ok(())
        })
        .unwrap();
}

#[test]
fn orchestration_parallel_check_limit_queues_and_reports_count() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let first = FencedWorker::prepare(&f, &coordinator, &[GATED_CHECK], false);
    let second = FencedWorker::prepare(&f, &coordinator, &["test -f src/ok"], false);
    fs::write(
        f.home.join("config.toml"),
        "[orch]\nmax_parallel_checks = 1\n",
    )
    .unwrap();
    first.report();
    first.wait_for_check();
    second.report();
    until(|| second.show(&f, &coordinator)["dispatch"]["status"] == "verifying");
    let shown = second.show(&f, &coordinator);
    assert_eq!(shown["queued"], 1);
    assert!(shown["dispatch"]["verify_started_at"].is_null());
    first.release_check();
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["sender"], format!("dispatch:{}", first.dispatch));
    assert_eq!(report["payload"]["queued_checks"], 1);
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["sender"], format!("dispatch:{}", second.dispatch));
    assert_eq!(report["payload"]["queued_checks"], 0);
}

fn request_key(terminal: &str, request_id: &str) -> wire::RequestKey {
    wire::RequestKey {
        caller: wire::Caller {
            terminal: terminal.parse().unwrap(),
        },
        request_id: request_id.into(),
        replay_only: false,
    }
}

fn create_task(
    client: &Client,
    caller: &str,
    request_id: &str,
    fence: Option<wire::Fence>,
) -> Value {
    client
        .call(
            wire::TASK_CREATE,
            &wire::TaskCreate {
                key: request_key(caller, request_id),
                run_id: None,
                title: None,
                spec: "Create src/ok".into(),
                deps: Vec::new(),
                kind: fence.as_ref().map(|_| wire::TaskKind::Logic),
                fence,
            },
        )
        .unwrap()
}

fn source_fence(commands: &[&str]) -> wire::Fence {
    wire::Fence {
        allow: vec!["src/**".into()],
        done_cmds: commands.iter().map(|cmd| (*cmd).to_owned()).collect(),
        ..wire::Fence::default()
    }
}

fn prepare_request(terminal: &str, name: &str, placement: &str) -> wire::WorkerPrepare {
    wire::WorkerPrepare {
        key: request_key(terminal, name),
        agent: AgentKind::Claude,
        task_id: None,
        run_id: None,
        retry_of: None,
        spec: Some("Create src/ok".into()),
        keep_open: true,
        placement: placement.into(),
        model: None,
        agent_args: Vec::new(),
        kind: None,
        slot: None,
        slot_index: None,
        promote: false,
        promote_allowed: false,
        fence: None,
    }
}

fn spawn_request(
    f: &Fixture,
    prepare: &wire::WorkerPrepare,
    prepared: &wire::PreparedWorker,
    workdir: &Path,
    command: &str,
) -> wire::WorkerSpawn {
    let mut env: Vec<_> = f
        .cli()
        .get_envs()
        .filter_map(|(key, val)| Some((key.to_str()?.into(), val?.to_str()?.into())))
        .collect();
    env.push(("PATH".into(), "/usr/bin:/bin".into()));
    wire::WorkerSpawn {
        key: prepare.key.clone(),
        dispatch_id: prepared.dispatch_id,
        run: RunParams {
            request_id: None,
            agent: Some(prepare.agent),
            cwd: workdir.to_path_buf(),
            argv: vec![
                "/bin/sh".into(),
                "-c".into(),
                command.into(),
                prepared.preamble.clone(),
            ],
            env,
            label: None,
            cols: 80,
            rows: 24,
        },
    }
}

fn rpc_error(client: &Client, method: &str, args: &impl Serialize, code: &str) -> RpcError {
    let error = match client.call::<_, Value>(method, args).map(drop).unwrap_err() {
        ClientError::Rpc(error) => Ok(error),
        other => Err(other),
    }
    .unwrap();
    assert_eq!(error.message, code, "{error:?}");
    error
}

fn coordinator_at(f: &Fixture, cwd: &Path) -> String {
    let coordinator: RunResult = json_result(&text(
        f.cli()
            .current_dir(cwd)
            .env("KRILL_WORKTREES", f.home.join("worktrees"))
            .env("PATH", install(f, COORDINATOR))
            .args(["agent", "launch", "--agent", "claude", "--json"])
            .output()
            .unwrap(),
    ));
    let coordinator = coordinator.id.to_string();
    let _run = call(
        f,
        &coordinator,
        &["run-create", "--objective", "Fenced RPCs"],
    );
    coordinator
}

fn contract_request(coordinator: &str, patterns: &[&str]) -> wire::RunContract {
    wire::RunContract {
        key: request_key(coordinator, "contract"),
        run_id: None,
        add: patterns.iter().map(|pattern| (*pattern).into()).collect(),
        remove: Vec::new(),
    }
}

#[test]
fn fenced_task_rejects_current_worktree() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    let coordinator = coordinator_at(&f, &root);
    let client = f.client().unwrap();
    let task = create_task(&client, &coordinator, "create", Some(source_fence(&[])));
    let mut req = prepare_request(&coordinator, "current", "current");
    req.task_id = task["task"]["id"].as_i64();
    let _error = rpc_error(
        &client,
        wire::WORKER_PREPARE,
        &req,
        errors::FENCE_REQUIRES_WORKTREE,
    );

    req.key = request_key(&coordinator, "inline-current");
    req.task_id = None;
    req.fence = Some(source_fence(&[]));
    let _error = rpc_error(
        &client,
        wire::WORKER_PREPARE,
        &req,
        errors::FENCE_REQUIRES_WORKTREE,
    );
}

#[test]
fn fenced_spawn_rejects_an_alias_of_coordinator_cwd() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    let coordinator = coordinator_at(&f, &root);
    let client = f.client().unwrap();
    let alias = f.home.join("alias");
    std::os::unix::fs::symlink(&root, &alias).unwrap();
    let mut req = prepare_request(&coordinator, "alias", alias.to_str().unwrap());
    req.fence = Some(source_fence(&[]));
    let prepared: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, &req).unwrap();
    let spawn = spawn_request(&f, &req, &prepared, &alias, "exec /bin/cat");
    let rejected = rpc_error(
        &client,
        wire::WORKER_SPAWN,
        &spawn,
        errors::FENCE_REQUIRES_WORKTREE,
    );
    assert_eq!(
        rpc_error(
            &client,
            wire::WORKER_SPAWN,
            &spawn,
            errors::FENCE_REQUIRES_WORKTREE
        ),
        rejected
    );
    let shown: Value = client
        .call(
            wire::WORKER_SHOW,
            &wire::WorkerId {
                id: prepared.dispatch_id,
            },
        )
        .unwrap();
    assert_eq!(shown["dispatch"]["status"], "failed");
    let terminals: LsResult = client.call(api::LS, &Empty {}).unwrap();
    assert_eq!(terminals.terms.len(), 1);
}

#[test]
fn new_worktree_starts_from_coordinator_head_and_reports_skipped() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    let previous = fence_repo(&root);
    let coordinator = coordinator_at(&f, &root.join("src"));
    let client = f.client().unwrap();
    fs::write(root.join("src/api.rs"), "contract\n").unwrap();
    fs::write(
        root.join("krill.toml"),
        "[orch]\nprotected = ['src/schema.rs', 'src/api.rs']\n",
    )
    .unwrap();
    let head = commit_all(&root, "contract");
    assert_ne!(head, previous);
    fs::write(root.join("src/base"), "dirty\n").unwrap();
    let contract: Value = client
        .call(
            wire::RUN_CONTRACT,
            &contract_request(&coordinator, &["src/api.rs"]),
        )
        .unwrap();
    assert_eq!(contract["contract"], value!(["src/api.rs"]));
    let mut req = prepare_request(&coordinator, "new", "new");
    req.fence = Some(wire::Fence {
        deny: vec!["src/private.rs".into()],
        ..source_fence(&[])
    });
    req.kind = Some(wire::TaskKind::Logic);
    req.slot = Some("heavy".into());
    req.slot_index = Some(2);
    req.promote_allowed = true;
    let prepared: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, &req).unwrap();
    assert_fenced_preparation(&prepared, &head);
    let created = create_worker_worktree(&f, &client, &root, &req, &prepared);
    let spawned: Value = client
        .call(
            wire::WORKER_SPAWN,
            &spawn_request(&f, &req, &prepared, &created.worktree.path, "exec /bin/cat"),
        )
        .unwrap();
    assert_eq!(spawned["dispatch_id"], prepared.dispatch_id);
    assert_eq!(spawned["skipped_total"], 1);
    assert_eq!(spawned["skipped_uncommitted"], value!(["src/base"]));
    assert_checkout(&created.worktree.path, &head);
    let shown = show_dispatch(&client, prepared.dispatch_id);
    assert_eq!(shown["dispatch"]["base_commit"], head);
    assert_eq!(shown["dispatch"]["kind"], "logic");
    assert_eq!(shown["dispatch"]["slot"], "heavy");
    assert_eq!(shown["dispatch"]["slot_index"], 2);
    assert_eq!(shown["dispatch"]["promote_allowed"], true);
}

fn assert_fenced_preparation(prepared: &wire::PreparedWorker, head: &str) {
    assert!(prepared.preamble.contains(concat!(
        "Edit only these paths: src/**\n",
        "Never edit: src/api.rs, src/schema.rs, src/private.rs, krill.toml\n",
    )));
    assert!(prepared.fenced);
    assert_eq!(prepared.base_commit.as_deref(), Some(head));
    assert_eq!(prepared.skipped_total, 1);
    assert_eq!(prepared.skipped_uncommitted, [PathBuf::from("src/base")]);
}

fn assert_checkout(workdir: &Path, head: &str) {
    assert_eq!(git_at(workdir, &["rev-parse", "HEAD"]).trim(), head);
    assert_eq!(
        fs::read_to_string(workdir.join("src/api.rs")).unwrap(),
        "contract\n"
    );
    assert_eq!(
        fs::read_to_string(workdir.join("src/base")).unwrap(),
        "base\n"
    );
}

fn create_worker_worktree(
    f: &Fixture,
    client: &Client,
    root: &Path,
    req: &wire::WorkerPrepare,
    prepared: &wire::PreparedWorker,
) -> WorktreeCreateResult {
    drop(text(
        f.cli()
            .current_dir(root)
            .args(["repo", "add", "."])
            .output()
            .unwrap(),
    ));
    client
        .call(
            api::WORKTREE_CREATE,
            &WorktreeCreateParams {
                repo: RepoSelector {
                    selector: None,
                    cwd: prepared.cwd.clone(),
                },
                name: "fenced-worker".into(),
                base: prepared.base_commit.clone(),
                parent: None,
                setup: SetupMode::Run,
                caller: Some(req.key.caller.terminal),
                request_id: Some("worktree".into()),
            },
        )
        .unwrap()
}

#[test]
fn dirty_contract_is_refused() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    let coordinator = coordinator_at(&f, &root);
    let client = f.client().unwrap();
    let mut contract = contract_request(&coordinator, &["src/**"]);
    drop(
        client
            .call::<_, Value>(wire::RUN_CONTRACT, &contract)
            .unwrap(),
    );
    contract.key = request_key(&coordinator, "contract-edit");
    contract.remove = vec!["src/**".into()];
    contract.add = vec!["src/base".into()];
    let edited: Value = client.call(wire::RUN_CONTRACT, &contract).unwrap();
    assert_eq!(edited["contract"], value!(["src/base"]));
    fs::write(root.join("src/base"), "dirty\n").unwrap();
    fs::write(root.join("src/unrelated"), "dirty\n").unwrap();
    let mut req = prepare_request(&coordinator, "dirty", "new");
    req.fence = Some(source_fence(&[]));
    let rejected = rpc_error(&client, wire::WORKER_PREPARE, &req, errors::CONTRACT_DIRTY);
    let detail = rejected.data.unwrap()["detail"]
        .as_str()
        .unwrap()
        .to_owned();
    assert!(detail.contains("src/base"), "{detail}");
    assert!(!detail.contains("src/unrelated"), "{detail}");
    drop(git_at(&root, &["restore", "src/base"]));
    let prepared: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, &req).unwrap();
    assert_eq!(
        prepared.skipped_uncommitted,
        [PathBuf::from("src/unrelated")]
    );
}

#[test]
fn worker_cannot_set_fence_or_contract() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = start_worker(
        &f,
        &coordinator,
        &install(&f, IDLE_WORKER),
        &["--spec", "Worker"],
    );
    let terminal = id(&worker["terminal"]);
    let _run = call(&f, &terminal, &["run-create", "--objective", "Nested run"]);
    let client = f.client().unwrap();
    let mut create = wire::TaskCreate {
        key: request_key(&terminal, "forbidden-task"),
        run_id: None,
        title: None,
        spec: "Child task".into(),
        deps: Vec::new(),
        kind: Some(wire::TaskKind::Logic),
        fence: None,
    };
    let _error = rpc_error(&client, wire::TASK_CREATE, &create, errors::FENCE_FORBIDDEN);
    create.key = request_key(&terminal, "forbidden-fenced-task");
    create.kind = None;
    create.fence = Some(source_fence(&[]));
    let _error = rpc_error(&client, wire::TASK_CREATE, &create, errors::FENCE_FORBIDDEN);
    let mut req = prepare_request(&terminal, "forbidden-inline", "new");
    req.fence = create.fence;
    let _error = rpc_error(&client, wire::WORKER_PREPARE, &req, errors::FENCE_FORBIDDEN);
    let _error = rpc_error(
        &client,
        wire::RUN_CONTRACT,
        &contract_request(&terminal, &["src/**"]),
        errors::FENCE_FORBIDDEN,
    );
    let task = create_task(&client, &terminal, "plain-task", None);
    let _error = rpc_error(
        &client,
        wire::TASK_UPDATE,
        &wire::TaskUpdate {
            key: request_key(&terminal, "forbidden-status"),
            id: task["task"]["id"].as_i64(),
            status: Some("completed".into()),
            note: None,
        },
        errors::INVALID_PARAMS,
    );
}

fn message(terminal: &str, name: &str, kind: wire::MessageType) -> wire::Send {
    wire::Send {
        key: request_key(terminal, name),
        to: None,
        kind,
        subject: "Report".into(),
        body: "Progress".into(),
        task_id: None,
        dispatch_id: None,
        outcome: None,
        reason: None,
    }
}

#[test]
fn worker_cannot_mail_me_or_other_runs() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = start_worker(
        &f,
        &coordinator,
        &install(&f, IDLE_WORKER),
        &["--spec", "Worker"],
    );
    let terminal = id(&worker["terminal"]);
    let other = f.run("exec /bin/cat");
    let other_run = call(&f, &other, &["run-create", "--objective", "Other run"]);
    let other_run = format!("run:{}", id(&other_run["run"]["id"]));
    let client = f.client().unwrap();
    for (index, to) in ["me", other_run.as_str()].into_iter().enumerate() {
        let ask = wire::Ask {
            key: request_key(&terminal, &format!("ask-{index}")),
            question: "Can I proceed?".into(),
            to: Some(to.into()),
        };
        let rejected = rpc_error(&client, wire::ASK, &ask, errors::INVALID_PARAMS);
        assert_eq!(
            rejected.data.unwrap()["detail"],
            "워커는 코디네이터에게만 보낼 수 있습니다"
        );
        for kind in [
            wire::MessageType::Question,
            wire::MessageType::Escalation,
            wire::MessageType::Status,
        ] {
            let mut send = message(&terminal, &format!("send-{index}-{}", kind.as_str()), kind);
            send.to = Some(to.into());
            let _error = rpc_error(&client, wire::SEND, &send, errors::INVALID_PARAMS);
        }
    }
    let mut send = message(&terminal, "explicit-run", wire::MessageType::Status);
    send.to = Some(format!("run:{}", id(&worker["run_id"])));
    let response: Value = client.call(wire::SEND, &send).unwrap();
    assert!(response["sequence"].is_i64());
}

#[test]
fn escalation_reason_is_in_payload() {
    let f = Fixture::new();
    let coordinator = fence_coordinator(&f);
    let worker = start_worker(
        &f,
        &coordinator,
        &install(&f, IDLE_WORKER),
        &["--spec", "Worker"],
    );
    let client = f.client().unwrap();
    let mut report = message(
        &id(&worker["terminal"]),
        "escalate",
        wire::MessageType::Escalation,
    );
    report.reason = Some(wire::EscalationReason::QuestionUnanswerable);
    drop(client.call::<_, Value>(wire::SEND, &report).unwrap());
    report.key.request_id = "escalate-default".into();
    report.reason = None;
    drop(client.call::<_, Value>(wire::SEND, &report).unwrap());
    let checked = call(&f, &coordinator, &["check", "--types", "escalation"]);
    let reasons: Vec<_> = checked["messages"]
        .as_array()
        .unwrap()
        .iter()
        .map(|msg| &msg["payload"]["reason"])
        .collect();
    assert_eq!(reasons, ["question_unanswerable", "blocked"]);
}

fn show_dispatch(client: &Client, dispatch: i64) -> Value {
    client
        .call(wire::WORKER_SHOW, &wire::WorkerId { id: dispatch })
        .unwrap()
}

fn send_completion(
    client: &Client,
    terminal: &str,
    dispatch: i64,
    outcome: wire::WorkerOutcome,
) -> Value {
    let mut report = message(terminal, "report", wire::MessageType::WorkerDone);
    report.dispatch_id = Some(dispatch);
    report.outcome = Some(outcome);
    client.call(wire::SEND, &report).unwrap()
}

fn spawn_on_path(f: &Fixture, client: &Client, workdir: &Path, req: &wire::WorkerPrepare) -> Value {
    let prepared: wire::PreparedWorker = client.call(wire::WORKER_PREPARE, req).unwrap();
    client
        .call(
            wire::WORKER_SPAWN,
            &spawn_request(f, req, &prepared, workdir, "exec /bin/cat"),
        )
        .unwrap()
}

#[test]
fn worker_edit_of_krill_toml_does_not_change_checks() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    fs::write(
        root.join("krill.toml"),
        "[orch]\ndone_cmds = ['printf snapshotted']\n",
    )
    .unwrap();
    drop(commit_all(&root, "repo rules"));
    let coordinator = coordinator_at(&f, &root.join("src"));
    let client = f.client().unwrap();
    let task = create_task(&client, &coordinator, "create", Some(source_fence(&[])));
    assert_eq!(
        task["task"]["fence"]["fence"]["done_cmds"],
        value!(["printf snapshotted"])
    );
    let workdir = f.home.join("worker");
    drop(git_at(
        &root,
        &["worktree", "add", "--detach", workdir.to_str().unwrap()],
    ));
    let mut req = prepare_request(&coordinator, "existing", workdir.to_str().unwrap());
    req.task_id = task["task"]["id"].as_i64();
    let worker = spawn_on_path(&f, &client, &workdir, &req);
    let dispatch = worker["dispatch_id"].as_i64().unwrap();
    let terminal = id(&worker["terminal"]);
    fs::write(workdir.join("krill.toml"), "[orch]\ndone_cmds = ['true']\n").unwrap();
    let report = send_completion(&client, &terminal, dispatch, wire::WorkerOutcome::Succeeded);
    assert_eq!(report["dispatch"]["status"], "verifying");
    until(|| {
        !show_dispatch(&client, dispatch)["checks"]
            .as_array()
            .unwrap()
            .is_empty()
    });
    let shown = show_dispatch(&client, dispatch);
    let checks = shown["checks"].as_array().unwrap();
    assert!(
        checks
            .iter()
            .any(|check| check["check_key"] == "path:krill.toml" && check["ok"] == false)
    );
    assert!(
        checks
            .iter()
            .filter(|check| check["check_key"] == "cmd:1")
            .all(|check| check["output_tail"] == "snapshotted")
    );
}

#[test]
fn takeover_runs_commands_and_warns_on_tests_and_packages() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    let coordinator = coordinator_at(&f, &root);
    let client = f.client().unwrap();
    let workdir = f.home.join("worker");
    let base = fence_repo(&workdir);
    let mut req = prepare_request(&coordinator, "prior", workdir.to_str().unwrap());
    req.fence = Some(source_fence(&["printf '%s' \"$TAKEOVER_CHECK\""]));
    let worker = spawn_on_path(&f, &client, &workdir, &req);
    let task_id = worker["task_id"].as_i64().unwrap();
    let _report = send_completion(
        &client,
        &id(&worker["terminal"]),
        worker["dispatch_id"].as_i64().unwrap(),
        wire::WorkerOutcome::Failed,
    );
    assert_eq!(
        fence_report(&f, &coordinator)["payload"]["outcome"],
        "failed"
    );
    fs::remove_file(workdir.join("tests/smoke")).unwrap();
    fs::write(workdir.join("Cargo.lock"), "changed\n").unwrap();
    drop(commit_all(&workdir, "worker changes"));
    let takeover: Value = client
        .call(
            wire::TASK_TAKEOVER,
            &wire::TaskTakeover {
                key: request_key(&coordinator, "takeover"),
                task_id,
                workdir: None,
                env: vec![("TAKEOVER_CHECK".into(), "coordinator-env".into())],
            },
        )
        .unwrap();
    let dispatch = &takeover["dispatch"];
    assert_eq!(dispatch["mode"], "takeover");
    assert_eq!(dispatch["agent"], "claude");
    assert_eq!(dispatch["keep_open"], true);
    assert_eq!(dispatch["base_commit"], base);
    assert_eq!(dispatch["workdir"], workdir.to_str().unwrap());
    let dispatch = dispatch["id"].as_i64().unwrap();
    let report = send_completion(
        &client,
        &coordinator,
        dispatch,
        wire::WorkerOutcome::Succeeded,
    );
    assert_eq!(report["dispatch"]["status"], "verifying");
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["sender"], format!("dispatch:{dispatch}"));
    assert_takeover_checks(&client, dispatch, &report);
}

fn assert_takeover_checks(client: &Client, dispatch: i64, report: &Value) {
    let warnings = report
        .pointer("/payload/verification/warnings")
        .and_then(Value::as_array)
        .unwrap();
    assert_eq!(warnings.len(), 2);
    let shown = show_dispatch(client, dispatch);
    assert_eq!(shown.pointer("/dispatch/status").unwrap(), "completed");
    let checks = shown.get("checks").and_then(Value::as_array).unwrap();
    assert_eq!(checks.len(), 3);
    for key in ["tests", "packages"] {
        assert!(
            warnings
                .iter()
                .any(|warning| warning.get("check_key").and_then(Value::as_str) == Some(key))
        );
        let check = checks
            .iter()
            .find(|check| check.get("check_key").and_then(Value::as_str) == Some(key))
            .unwrap();
        assert_eq!(check.get("ok").unwrap(), true);
        assert_eq!(check.get("warning").unwrap(), true);
    }
    let cmd = checks
        .iter()
        .find(|check| check.get("check_key").and_then(Value::as_str) == Some("cmd:1"))
        .unwrap();
    assert_eq!(cmd.get("ok").unwrap(), true);
    assert_eq!(cmd.get("warning").unwrap(), false);
    assert_eq!(cmd.get("output_tail").unwrap(), "coordinator-env");
}

#[test]
fn takeover_from_subdirectory_warns_on_untracked_root_package_files() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    drop(fence_repo(&root));
    let coordinator = coordinator_at(&f, &root);
    let client = f.client().unwrap();
    let task = create_task(
        &client,
        &coordinator,
        "nested",
        Some(source_fence(&["test -f base"])),
    );
    let subdir = root.join("src");
    fs::write(root.join("package.json"), "{}\n").unwrap();
    fs::write(subdir.join("go.mod"), "module example.test\n").unwrap();
    let takeover: Value = client
        .call(
            wire::TASK_TAKEOVER,
            &wire::TaskTakeover {
                key: request_key(&coordinator, "nested-takeover"),
                task_id: task["task"]["id"].as_i64().unwrap(),
                workdir: Some(subdir.clone()),
                env: Vec::new(),
            },
        )
        .unwrap();
    assert_eq!(takeover["dispatch"]["workdir"], subdir.to_str().unwrap());
    assert_eq!(
        takeover["dirty_paths"],
        value!(["package.json", "src/go.mod"])
    );
    let _report = send_completion(
        &client,
        &coordinator,
        takeover["dispatch"]["id"].as_i64().unwrap(),
        wire::WorkerOutcome::Succeeded,
    );
    let report = fence_report(&f, &coordinator);
    assert_eq!(report["payload"]["outcome"], "succeeded");
    let warnings = report["payload"]["verification"]["warnings"]
        .as_array()
        .unwrap();
    let paths: Vec<_> = warnings
        .iter()
        .map(|warning| warning["output_tail"].as_str().unwrap())
        .collect();
    assert_eq!(paths, ["package.json", "src/go.mod"]);
}

#[test]
fn ready_takeover_uses_workdir_head_and_reports_dirty_paths() {
    let f = Fixture::new();
    let root = f.home.join("repo");
    let head = fence_repo(&root);
    let coordinator = coordinator_at(&f, &root);
    let client = f.client().unwrap();
    let task = create_task(
        &client,
        &coordinator,
        "ready",
        Some(source_fence(&["test -f Cargo.lock"])),
    );
    fs::write(root.join("src/base"), "uncommitted\n").unwrap();
    let mut req = wire::TaskTakeover {
        key: request_key(&coordinator, "ready-takeover"),
        task_id: task["task"]["id"].as_i64().unwrap(),
        workdir: Some(f.home.clone()),
        env: Vec::new(),
    };
    let rejected = rpc_error(&client, wire::TASK_TAKEOVER, &req, errors::INVALID_PARAMS);
    assert!(
        rejected.data.unwrap()["detail"]
            .as_str()
            .unwrap()
            .contains("git")
    );
    req.workdir = None;
    let takeover: Value = client.call(wire::TASK_TAKEOVER, &req).unwrap();
    assert_eq!(takeover["dispatch"]["base_commit"], head);
    assert_eq!(
        takeover["dispatch"]["workdir"],
        root.canonicalize().unwrap().to_str().unwrap()
    );
    assert_eq!(takeover["dirty_paths"], value!(["src/base"]));
    assert_ne!(
        takeover["warnings"].as_array().unwrap().as_slice(),
        [] as [Value; 0]
    );
    let dispatch = takeover["dispatch"]["id"].as_i64().unwrap();
    let report = send_completion(
        &client,
        &coordinator,
        dispatch,
        wire::WorkerOutcome::Succeeded,
    );
    assert_eq!(report["dispatch"]["status"], "verifying");
    assert_eq!(
        fence_report(&f, &coordinator)["payload"]["outcome"],
        "succeeded"
    );
}

#[test]
fn takeover_rejects_a_coordinator_without_an_agent() {
    let f = Fixture::new();
    let coordinator = f.run("exec /bin/cat");
    let _run = call(
        &f,
        &coordinator,
        &["run-create", "--objective", "Non-agent coordinator"],
    );
    let client = f.client().unwrap();
    let task = create_task(&client, &coordinator, "ready", None);
    let rejected = rpc_error(
        &client,
        wire::TASK_TAKEOVER,
        &wire::TaskTakeover {
            key: request_key(&coordinator, "no-agent"),
            task_id: task["task"]["id"].as_i64().unwrap(),
            workdir: None,
            env: Vec::new(),
        },
        errors::INVALID_PARAMS,
    );
    assert_eq!(
        rejected.data.unwrap()["detail"],
        "코디네이터 터미널이 에이전트가 아님"
    );
}

#[test]
fn retry_request_without_receipt_cannot_create_a_run() {
    let f = Fixture::new();
    let terminal = f.run("exec /bin/cat");
    let result = orch(&f, &terminal)
        .args([
            "--retry-request",
            "absent",
            "run-create",
            "--objective",
            "Do not run",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(result.status.code(), Some(1));
    let response: Value = json(&String::from_utf8(result.stdout).unwrap());
    assert_eq!(response["error"]["code"], "request_receipt_missing");
}

#[test]
fn startup_reconciles_exit_that_happened_with_no_daemon() {
    let f = Fixture::new();
    let coordinator = f.run("exec /bin/cat");
    let path = install(
        &f,
        r#"#!/bin/sh
while [ ! -f "$HOME/exit-worker" ]; do sleep 0.05; done
touch "$HOME/worker-exited"
exit 17
"#,
    );
    let worker = start_worker(&f, &coordinator, &path, &["--spec", "Watch exit"]);
    drop(f.ok(&["daemon", "stop"]));
    fs::write(f.home.join("exit-worker"), "").unwrap();
    until(|| f.home.join("worker-exited").exists());
    let dispatch = id(&worker["dispatch_id"]);
    until(|| {
        let shown = call(&f, &coordinator, &["worker-show", "--dispatch", &dispatch]);
        shown["dispatch"]["status"] == "failed"
    });
}

#[test]
fn worker_exit_settles_dispatch_and_returns_unread_mail() {
    let f = Fixture::new();
    let coordinator = start_agent(&f, &install(&f, COORDINATOR));
    let path = install(
        &f,
        "#!/bin/sh\nwhile [ ! -f \"$HOME/exit-worker\" ]; do sleep 0.05; done\nexit 17\n",
    );
    let worker = start_worker(&f, &coordinator, &path, &["--spec", "Watch exit"]);
    let dispatch = id(&worker["dispatch_id"]);
    let address = format!("term:{}", worker["terminal"]);
    let _sent = call(
        &f,
        &coordinator,
        &[
            "send",
            "--to",
            &address,
            "--type",
            "status",
            "--subject",
            "Unread",
            "--body",
            "Please check this",
        ],
    );
    fs::write(f.home.join("exit-worker"), "").unwrap();
    until(|| {
        let shown = call(&f, &coordinator, &["worker-show", "--dispatch", &dispatch]);
        shown["dispatch"]["status"] == "failed"
    });
    let checked = call(&f, &coordinator, &["check"]);
    let mail = checked["messages"].as_array().unwrap();
    assert_eq!(mail.len(), 2, "{mail:?}");
    assert!(mail.iter().any(|m| m["type"] == "worker_done"));
    assert!(
        mail.iter()
            .any(|m| m["payload"]["returned_sequence"].is_i64())
    );
}

#[test]
fn retry_request_replays_only_the_matching_receipt() {
    let f = Fixture::new();
    let terminal = f.run("exec /bin/cat");
    let args = ["run-create", "--objective", "Recorded"];
    let mut first = vec!["--request-id", "known"];
    first.extend(args);
    let recorded = call(&f, &terminal, &first);
    let mut retry = vec!["--retry-request", "known"];
    retry.extend(args);
    assert_eq!(call(&f, &terminal, &retry), recorded);
    let found = call(&f, &terminal, &["request-result", "--request", "known"]);
    assert_eq!(found["receipt"]["status"], "completed");
    let other = f.run("exec /bin/cat");
    let missing = call(&f, &other, &["request-result", "--request", "known"]);
    assert_eq!(missing["receipt"]["status"], "absent");
    let conflict = orch(&f, &terminal)
        .args([
            "--retry-request",
            "known",
            "run-create",
            "--objective",
            "Different",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(conflict.status.code(), Some(1));
    let result: Value = json(&String::from_utf8(conflict.stdout).unwrap());
    assert_eq!(result["error"]["code"], errors::REQUEST_CONFLICT);
}
