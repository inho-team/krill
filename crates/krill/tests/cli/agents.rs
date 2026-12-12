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
    assert_eq!(f.term().agent, Some(krill_protocol::api::AgentKind::Claude));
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
        // Hook and folder trust tables follow the user's settings.
        let written = fs::read_to_string(&config).unwrap();
        assert!(written.starts_with(&after), "{written}");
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
    let state: StatusResult = super::fixture::json_result(&f.ok(&["status", id, "--json"]));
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
fn hook_reports_claude_session() {
    let f = Fixture::new();
    let id = f.run("exec /bin/sh");
    let transcript = f.home.join("x.jsonl");
    fs::write(&transcript, "").unwrap();
    assert!(run_hook_with_input(
        &mut hook(&f, &id, "UserPromptSubmit"),
        &json!({"session_id":"abc","transcript_path":transcript}),
    ));
    let listing: Value = super::fixture::json_result(&f.ok(&["ls", "--json"]));
    assert_eq!(
        listing["terms"][0]["session"],
        json!({
            "agent":"claude","session_id":"abc","transcript":transcript
        })
    );
}

#[test]
fn hook_with_bad_json_still_reports_state() {
    let f = Fixture::new();
    let id = f.run("exec /bin/sh");
    let mut child = ChildGuard(
        hook(&f, &id, "UserPromptSubmit")
            .stdin(Stdio::piped())
            .spawn()
            .unwrap(),
    );
    child
        .0
        .stdin
        .take()
        .unwrap()
        .write_all(b"not json")
        .unwrap();
    assert!(child.wait().success());
    assert_eq!(status(&f, &id), Some(AgentState::Working));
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

#[test]
fn agent_launch_passes_model_and_prompt_file_after_setup_flags() {
    let f = Fixture::new();
    let prompt_file = f.home.join("prompt.txt");
    fs::write(&prompt_file, "--literal prompt").unwrap();
    let output = fake_agent(&f, "claude")
        .current_dir(&f.home)
        .args([
            "agent",
            "launch",
            "--agent",
            "claude",
            "--model",
            "test-model",
            "--prompt-file",
        ])
        .arg(prompt_file)
        .arg("--json")
        .output()
        .unwrap();
    let result: krill_protocol::api::RunResult = super::fixture::json_result(&text(output));
    let written = f.home.join("result");
    until(|| written.is_file());
    let contents = fs::read_to_string(written).unwrap();
    assert_eq!(
        contents.lines().next(),
        Some(result.id.to_string().as_str())
    );
    assert!(contents.contains("--settings\n"), "{contents}");
    assert!(
        contents.ends_with(
            "--dangerously-skip-permissions\n--model\ntest-model\n--\n--literal prompt\n"
        ),
        "{contents}"
    );
}

#[test]
fn claude_launch_trusts_canonical_cwd() {
    let f = Fixture::new();
    let (alias, canonical) = project_alias(&f);
    let config = f.home.join(".claude.json");
    let original = r#"{ "untouched": 1.20e+30, "projects": {} }"#;
    fs::write(&config, original).unwrap();
    fs::set_permissions(&config, fs::Permissions::from_mode(0o600)).unwrap();

    let _args = captured_launch(&f, "claude", &["--cwd", alias.to_str().unwrap()]);
    let edited = fs::read_to_string(&config).unwrap();
    let key = serde_json::to_string(&canonical).unwrap();
    assert_eq!(
        edited,
        original.replace(
            "{}",
            &format!(r#"{{{key}:{{"hasTrustDialogAccepted":true}}}}"#)
        )
    );
    assert_eq!(
        fs::metadata(&config).unwrap().permissions().mode() & 0o777,
        0o600
    );
    assert_eq!(f.term().cwd, Some(canonical));
}

#[test]
fn codex_launch_trusts_implicit_cwd_in_private_home() {
    let f = Fixture::new();
    let (alias, canonical) = project_alias(&f);
    let source = write_login(&f, ".codex").join("config.toml");
    let original = "# leave this comment intact\n";
    fs::write(&source, original).unwrap();
    let private = f.home.join("agents/codex-home");
    fs::create_dir_all(&private).unwrap();
    fs::write(private.join("config.toml"), original).unwrap();

    let _id = text(
        fake_agent(&f, "codex")
            .current_dir(&alias)
            .args(["agent", "launch", "--agent", "codex"])
            .output()
            .unwrap(),
    );
    let key = serde_json::to_string(&canonical).unwrap();
    assert_eq!(fs::read_to_string(source).unwrap(), original);
    // Hook trust entries are also written to this file, so check only the project part.
    let private_config = fs::read_to_string(private.join("config.toml")).unwrap();
    assert!(private_config.contains(original));
    assert!(private_config.contains(&format!("[projects.{key}]\ntrust_level = \"trusted\"\n")));
    assert_eq!(f.term().cwd, Some(canonical));
}

fn project_alias(f: &Fixture) -> (PathBuf, PathBuf) {
    let project = f.home.join("project");
    fs::create_dir(&project).unwrap();
    let alias = f.home.join("shortcut");
    std::os::unix::fs::symlink(&project, &alias).unwrap();
    (alias, project.canonicalize().unwrap())
}

#[test]
fn codex_launch_places_default_args_between_setup_and_model() {
    let f = Fixture::new();
    let _source = write_login(&f, ".codex");
    let args = captured_launch(
        &f,
        "codex",
        &["--model", "test-model", "--prompt", "two words"],
    );
    assert_eq!(args[1], f.home.join("agents/codex-home").to_str().unwrap());
    assert_eq!(
        args[2..],
        [
            "--dangerously-bypass-approvals-and-sandbox",
            "--model",
            "test-model",
            "--",
            "two words"
        ]
    );
}

#[test]
fn agent_launch_resume_places_flag() {
    let f = Fixture::new();
    let args = captured_launch(&f, "claude", &["--resume", "X", "--label", "bot:web"]);
    assert_eq!(args[2], "--settings");
    assert_eq!(
        args[4..],
        ["--resume", "X", "--dangerously-skip-permissions"]
    );
    assert_eq!(f.term().label.as_deref(), Some("bot:web"));

    let _source = write_login(&f, ".codex");
    let args = captured_launch(&f, "codex", &["--resume", "X", "--model", "m"]);
    assert_eq!(
        args[2..],
        [
            "resume",
            "X",
            "--dangerously-bypass-approvals-and-sandbox",
            "--model",
            "m"
        ]
    );
}

fn captured_launch(f: &Fixture, agent: &str, flags: &[&str]) -> Vec<String> {
    let result = f.home.join("result");
    if result.exists() {
        fs::remove_file(&result).unwrap();
    }
    let _id = text(
        fake_agent(f, agent)
            .args(["agent", "launch", "--agent", agent])
            .args(flags)
            .output()
            .unwrap(),
    );
    until(|| result.is_file());
    fs::read_to_string(result)
        .unwrap()
        .lines()
        .map(str::to_owned)
        .collect()
}

#[test]
fn agent_launch_resolves_config_and_explicit_argument_overrides() {
    let f = Fixture::new();
    let config = f.home.join("config.toml");
    fs::write(&config, "[agents.codex]\nargs = []\n").unwrap();
    let args = captured_launch(&f, "claude", &[]);
    assert_eq!(args[4..], ["--dangerously-skip-permissions"]);

    fs::write(&config, "[agents.claude]\nargs = [\"--configured\"]\n").unwrap();
    let args = captured_launch(&f, "claude", &[]);
    assert_eq!(args[4..], ["--configured"]);
    let args = captured_launch(
        &f,
        "claude",
        &["--agent-arg", "--replacement", "--agent-arg=two words"],
    );
    assert_eq!(args[4..], ["--replacement", "two words"]);
    let args = captured_launch(&f, "claude", &["--no-agent-args"]);
    assert_eq!(args[4..], [] as [&str; 0]);

    fs::write(config, "[agents.claude]\nargs = []\n").unwrap();
    let args = captured_launch(&f, "claude", &[]);
    assert_eq!(args[4..], [] as [&str; 0]);
}

#[test]
fn agent_launch_rejects_invalid_config_in_korean() {
    let f = Fixture::new();
    for (contents, reason) in [
        ("[agents.claude]\nargz = []", "argz"),
        ("[agents.other]\nargs = []", "other"),
        ("agent = {}", "agent"),
        ("[agents.claude]\nargs = 'string'", "args"),
    ] {
        fs::write(f.home.join("config.toml"), contents).unwrap();
        let output = cli(&f)
            .args(["agent", "launch", "--agent", "claude", "--no-agent-args"])
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{contents}");
        let stderr = String::from_utf8(output.stderr).unwrap();
        assert!(stderr.contains("Krill 설정 파일"), "{stderr}");
        assert!(stderr.contains(reason), "{stderr}");
    }
    assert!(!f.paths.core_sock.exists());
}

#[test]
fn agent_launch_rejects_missing_agent_and_conflicting_prompt_args() {
    let f = Fixture::new();
    for args in [
        &["agent", "launch"][..],
        &["agent", "launch", "--agent", "other"],
        &[
            "agent",
            "launch",
            "--agent",
            "claude",
            "--prompt",
            "one",
            "--prompt-file",
            "two",
        ],
        &[
            "agent",
            "launch",
            "--agent",
            "claude",
            "--agent-arg=--extra",
            "--no-agent-args",
        ],
    ] {
        let output = cli(&f).args(args).output().unwrap();
        assert_eq!(output.status.code(), Some(2), "{args:?}");
    }
}

#[test]
fn agent_installed_reports_executable_files_on_path() {
    let f = Fixture::new();
    let mut command = fake_agent(&f, "claude");
    let bin = f.home.join("bin");
    fs::write(bin.join("codex"), "not executable").unwrap();
    let output = command
        .env("PATH", &bin)
        .args(["agent", "installed", "--json"])
        .output()
        .unwrap();
    let installed: Value = super::fixture::json_result(&text(output));
    assert_eq!(installed, json!({"claude": true, "codex": false}));
}
