use std::fs;
use std::io::Write;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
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
    fake_run_with(f, fake_agent(f, agent), agent, extra)
}

fn fake_run_with(
    f: &Fixture,
    mut command: Command,
    agent: &str,
    extra: &[&str],
) -> (String, Vec<String>) {
    let result = f.home.join("result");
    let id = text(
        command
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

fn write_login(f: &Fixture, dir: &str) -> PathBuf {
    let home = f.home.join(dir);
    fs::create_dir_all(&home).unwrap();
    fs::write(home.join("auth.json"), r#"{"OPENAI_API_KEY":"test"}"#).unwrap();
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
        "StopFailure",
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
    let _source = write_login(&f, ".codex");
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
    let _source = write_login(&codex, ".codex");
    let path = codex.home.join("agents/codex-home");
    let (id, args) = fake_run(&codex, "codex", &extra);
    assert_eq!(
        args,
        [id.as_str(), path.to_str().unwrap(), "--extra", "two words"]
    );
}

#[test]
fn codex_sets_file_auth_in_private_config() {
    let key = "cli_auth_credentials_store = \"file\"\n";
    let hooks = "[hooks.state.test]\ntrusted_hash = \"sha256:example\"\n";
    let f = Fixture::new();
    let source = write_login(&f, ".codex");
    let private = f.home.join("agents/codex-home");
    fs::create_dir_all(&private).unwrap();
    let config = private.join("config.toml");
    for (before, after) in [
        (None, key.to_owned()),
        (Some(String::new()), key.to_owned()),
        (Some(hooks.to_owned()), format!("{key}{hooks}")),
        (
            Some(format!("# Keep\n{key}{hooks}")),
            format!("# Keep\n{key}{hooks}"),
        ),
        (
            Some(format!(
                "\"cli_auth_credentials_store\"  = 'keyring' # Keep\n{hooks}"
            )),
            format!("\"cli_auth_credentials_store\"  = \"file\" # Keep\n{hooks}"),
        ),
    ] {
        if let Some(before) = before {
            fs::write(&config, before).unwrap();
        }
        let _run = fake_run(&f, "codex", &[]);
        assert_eq!(fs::read_to_string(&config).unwrap(), after);
        fs::remove_file(f.home.join("result")).unwrap();
    }
    assert!(!source.join("config.toml").exists());
}

#[test]
fn codex_uses_existing_login() {
    let f = Fixture::new();
    let source = write_login(&f, "source");
    let mut cmd = fake_agent(&f, "codex");
    let _ = cmd.env("CODEX_HOME", &source);
    let (_id, args) = fake_run_with(&f, cmd, "codex", &[]);
    let auth = PathBuf::from(&args[1]).join("auth.json");
    assert_login_link(&auth, &source);
}

fn assert_login_link(auth: &Path, source: &Path) {
    let source_auth = source.join("auth.json");
    assert_eq!(
        fs::read_link(auth).unwrap().canonicalize().unwrap(),
        source_auth.canonicalize().unwrap()
    );
    assert_eq!(fs::read(auth).unwrap(), fs::read(source_auth).unwrap());
}

#[test]
fn codex_requires_source_login() {
    let f = Fixture::new();
    let _default = write_login(&f, ".codex");
    let _legacy = write_login(&f, "agents/codex-home");
    let output = cli(&f)
        .env("CODEX_HOME", f.home.join("missing"))
        .args(["run", "--agent", "codex"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert!(
        String::from_utf8_lossy(&output.stderr)
            .contains("Codex에 먼저 로그인하세요: `codex login`")
    );
    assert!(!f.paths.core_sock.exists());
}

#[test]
fn codex_ignores_self_home() {
    let f = Fixture::new();
    let source = write_login(&f, ".codex");
    let private = f.home.join("agents/codex-home");
    fs::create_dir_all(&private).unwrap();
    let alias = f.home.join("codex-alias");
    std::os::unix::fs::symlink(&private, &alias).unwrap();
    let mut cmd = fake_agent(&f, "codex");
    let _ = cmd.env("CODEX_HOME", alias);
    let _run = fake_run_with(&f, cmd, "codex", &[]);
    assert_login_link(&private.join("auth.json"), &source);
}

#[test]
fn codex_preserves_legacy_login_and_prefers_source() {
    let f = Fixture::new();
    let source = write_login(&f, ".codex");
    let legacy_auth = write_login(&f, "agents/codex-home").join("auth.json");
    fs::write(&legacy_auth, "legacy credentials").unwrap();
    let (_id, args) = fake_run(&f, "codex", &[]);
    assert_login_link(&PathBuf::from(&args[1]).join("auth.json"), &source);
    assert_eq!(
        fs::read_to_string(legacy_auth).unwrap(),
        "legacy credentials"
    );
}

#[test]
fn codex_keeps_existing_links_when_the_source_changes() {
    let f = Fixture::new();
    let first = write_login(&f, ".codex");
    let (_id, first_args) = fake_run(&f, "codex", &[]);
    let first_auth = PathBuf::from(&first_args[1]).join("auth.json");
    fs::remove_file(f.home.join("result")).unwrap();

    let second = write_login(&f, "other");
    let mut cmd = fake_agent(&f, "codex");
    let _ = cmd.env("CODEX_HOME", &second);
    let (_id, second_args) = fake_run_with(&f, cmd, "codex", &[]);
    let second_auth = PathBuf::from(&second_args[1]).join("auth.json");
    assert_login_link(&first_auth, &first);
    assert_login_link(&second_auth, &second);
}

#[test]
fn codex_rejects_keyring_modes() {
    for mode in ["keyring", "auto"] {
        let f = Fixture::new();
        let source = write_login(&f, "source");
        fs::write(
            source.join("config.toml"),
            format!("cli_auth_credentials_store = {mode:?}"),
        )
        .unwrap();
        let output = cli(&f)
            .env("CODEX_HOME", source)
            .args(["run", "--agent", "codex"])
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(2));
        assert!(String::from_utf8_lossy(&output.stderr).contains("키링"));
        assert!(!f.paths.core_sock.exists());
    }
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
fn hook_reports_done_on_claude_stop_failure() {
    assert_hook_transition(
        "claude",
        "StopFailure",
        &json!({
            "session_id": "test",
            "transcript_path": "/tmp/test.jsonl",
            "cwd": "/tmp",
            "hook_event_name": "StopFailure",
            "error": "authentication_failed",
            "last_assistant_message": "Login expired · Please run /login"
        }),
        AgentState::Done,
    );
}

#[test]
fn hook_reports_idle_on_codex_interrupt() {
    assert_hook_transition(
        "codex",
        "Interrupt",
        &json!({
            "session_id": "test",
            "turn_id": "test-turn",
            "transcript_path": null,
            "cwd": "/tmp",
            "hook_event_name": "Interrupt",
            "model": "test-model",
            "permission_mode": "default"
        }),
        AgentState::Idle,
    );
}

fn assert_hook_transition(agent: &str, event: &str, payload: &Value, expected: AgentState) {
    let f = Fixture::new();
    let id = f.run("exec /bin/sh");
    let _output = text(
        hook(&f, &id, "UserPromptSubmit")
            .args(["--agent", agent])
            .output()
            .unwrap(),
    );
    assert_eq!(status(&f, &id), Some(AgentState::Working));
    assert!(run_hook_with_input(
        hook(&f, &id, event).args(["--agent", agent]),
        payload
    ));
    assert_eq!(status(&f, &id), Some(expected));
}

fn run_hook_with_input(cmd: &mut Command, payload: &Value) -> bool {
    let mut child = ChildGuard(cmd.stdin(Stdio::piped()).spawn().unwrap());
    child
        .0
        .stdin
        .take()
        .unwrap()
        .write_all(payload.to_string().as_bytes())
        .unwrap();
    child.wait().success()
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
        assert!(run_hook_with_input(
            &mut hook(&f, &id, "Notification"),
            &json!({"notification_type": kind}),
        ));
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
