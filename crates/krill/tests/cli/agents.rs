use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use krill_protocol::api::{AgentState, StatusResult};
use serde_json::{Value, json};

use super::fixture::{ChildGuard, Fixture, text, until};

fn cli(f: &Fixture) -> Command {
    let mut cli = f.cli();
    let _ = cli.env_remove("KRILL_TERMINAL_ID").env_remove("CODEX_HOME");
    cli
}

fn settings(f: &Fixture, agent: &str) -> Value {
    let path = match agent {
        "claude" => "claude-settings.json",
        _ => "codex-home/hooks.json",
    };
    super::fixture::json(&fs::read_to_string(f.home.join("agents").join(path)).unwrap())
}

fn fake_agent(f: &Fixture, agent: &str) -> Command {
    let bin = f.home.join("bin");
    fs::create_dir_all(&bin).unwrap();
    let script = bin.join(agent);
    fs::write(
        &script,
        "#!/bin/sh\nprintf '%s\\n' \"$KRILL_TERMINAL_ID\" \"$CODEX_HOME\" \"$@\" > \"$HOME/result.tmp\"\nmv \"$HOME/result.tmp\" \"$HOME/result\"\n",
    )
    .unwrap();
    fs::set_permissions(script, fs::Permissions::from_mode(0o700)).unwrap();
    let mut cmd = cli(f);
    let _ = cmd.env("PATH", format!("{}:/usr/bin:/bin", bin.display()));
    cmd
}

fn fake_run(f: &Fixture, agent: &str, extra: &[&str]) -> (String, Vec<String>) {
    let result = f.home.join("result");
    let id = text(
        fake_agent(f, agent)
            .args(["run", "--agent", agent])
            .args(extra)
            .output()
            .unwrap(),
    );
    until(|| result.is_file());
    let args = fs::read_to_string(result)
        .unwrap()
        .lines()
        .map(str::to_owned)
        .collect();
    (id.trim().into(), args)
}

fn codex_home(f: &Fixture) -> PathBuf {
    let home = f.home.join("agents/codex-home");
    fs::create_dir_all(&home).unwrap();
    home
}

#[test]
fn claude_settings_registers_every_mapped_event() {
    let f = Fixture::new();
    let _run = fake_run(&f, "claude", &[]);
    let settings = settings(&f, "claude");
    let events = [
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "Notification",
        "PermissionRequest",
        "Stop",
        "SessionStart",
    ];
    assert_eq!(settings["hooks"].as_object().unwrap().len(), events.len());
    for event in events {
        let hook = &settings["hooks"][event][0]["hooks"][0];
        assert_eq!(hook["type"], "command");
        assert!(
            hook["command"]
                .as_str()
                .unwrap()
                .ends_with(&format!(" hook {event}"))
        );
    }
    assert_eq!(
        settings["hooks"]["Notification"][0]["matcher"],
        "permission_prompt"
    );
}

#[test]
fn codex_hooks_json_has_no_unknown_top_level_fields() {
    let f = Fixture::new();
    fs::write(codex_home(&f).join("auth.json"), "{}").unwrap();
    let _run = fake_run(&f, "codex", &[]);
    let settings = settings(&f, "codex");
    assert_eq!(
        settings.as_object().unwrap().keys().collect::<Vec<_>>(),
        ["hooks"]
    );
    let hooks = settings["hooks"].as_object().unwrap();
    assert_eq!(
        hooks.keys().map(String::as_str).collect::<Vec<_>>(),
        [
            "Interrupt",
            "PermissionRequest",
            "PostToolUse",
            "PreToolUse",
            "SessionStart",
            "Stop",
            "SubagentStart",
            "UserPromptSubmit"
        ]
    );
}

#[test]
fn agent_run_passes_settings_and_env() {
    let claude = Fixture::new();
    let extra = ["--", "--extra", "two words"];
    let (id, args) = fake_run(&claude, "claude", &extra);
    let settings = claude.home.join("agents/claude-settings.json");
    assert_eq!(
        args,
        [
            id.as_str(),
            "",
            "--settings",
            settings.to_str().unwrap(),
            "--extra",
            "two words"
        ]
    );

    let codex = Fixture::new();
    let path = codex_home(&codex);
    fs::write(
        path.join("config.toml"),
        "cli_auth_credentials_store = 'keyring' # private home",
    )
    .unwrap();
    let (id, args) = fake_run(&codex, "codex", &extra);
    assert_eq!(
        args,
        [id.as_str(), path.to_str().unwrap(), "--extra", "two words"]
    );
}

#[test]
fn codex_without_login_prints_guidance() {
    let f = Fixture::new();
    let output = cli(&f).args(["run", "--agent", "codex"]).output().unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&output.stderr).contains("krill agents login codex"));
    assert!(!f.paths.core_sock.exists());
}

#[test]
fn agents_login_uses_the_same_codex_home() {
    let f = Fixture::new();
    let output = fake_agent(&f, "codex")
        .args(["agents", "login", "codex"])
        .output()
        .unwrap();
    assert!(output.status.success());
    let result = fs::read_to_string(f.home.join("result")).unwrap();
    assert_eq!(result, format!("\n{}\nlogin\n", codex_home(&f).display()));
    assert!(!f.paths.core_sock.exists());
}

#[test]
fn hook_without_terminal_id_is_noop_exit_0() {
    let f = Fixture::new();
    let output = cli(&f).args(["hook", "SessionStart"]).output().unwrap();
    assert!(output.status.success());
    assert!(output.stdout.is_empty() && output.stderr.is_empty());
    assert!(!f.paths.root.exists());
}

fn hook(f: &Fixture, id: &str, event: &str) -> Command {
    let mut cmd = cli(f);
    let _ = cmd.env("KRILL_TERMINAL_ID", id).args(["hook", event]);
    cmd
}

fn status(f: &Fixture, id: &str) -> Option<AgentState> {
    let state: StatusResult = super::fixture::json(&f.ok(&["status", id, "--json"]));
    state.terms.first()?.1
}

#[test]
fn hook_reports_blocked_on_permission_request() {
    let f = Fixture::new();
    let id = f.run("exec /bin/sh");
    let output = hook(&f, &id, "PermissionRequest").output().unwrap();
    assert!(output.status.success());
    let state = status(&f, &id);
    assert_eq!(state, Some(AgentState::Blocked));
}

#[test]
fn only_permission_notifications_report_blocked() {
    let f = Fixture::new();
    let id = f.run("exec /bin/sh");
    for (kind, expected) in [
        ("idle_prompt", AgentState::Working),
        ("permission_prompt", AgentState::Blocked),
    ] {
        let _output = text(hook(&f, &id, "UserPromptSubmit").output().unwrap());
        let mut child = ChildGuard(
            hook(&f, &id, "Notification")
                .stdin(Stdio::piped())
                .spawn()
                .unwrap(),
        );
        child
            .0
            .stdin
            .take()
            .unwrap()
            .write_all(json!({"notification_type": kind}).to_string().as_bytes())
            .unwrap();
        assert!(child.wait().success());
        assert_eq!(status(&f, &id), Some(expected));
    }
}

#[test]
fn hook_stdout_is_empty() {
    let f = Fixture::new();
    let output = hook(&f, "1", "Stop").output().unwrap();
    assert!(output.status.success());
    assert!(output.stdout.is_empty() && output.stderr.is_empty());
    assert!(!f.paths.core_sock.exists());
    let id = f.run("exec /bin/cat");
    let output = hook(&f, &id, "Stop").output().unwrap();
    assert!(output.status.success());
    assert!(output.stdout.is_empty() && output.stderr.is_empty());
}
