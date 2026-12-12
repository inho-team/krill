use std::path::Path;

use krill_protocol::agent_update::{UpdateAgent, UpdatePlan};

use super::{claude_channel, newer, parse_version, plan};

fn run() -> UpdatePlan {
    UpdatePlan::Run {
        args: vec!["update".to_owned()],
    }
}

fn manual(command: &str) -> UpdatePlan {
    UpdatePlan::Manual {
        command: command.to_owned(),
    }
}

#[test]
fn versions_are_read_from_banners() {
    assert_eq!(
        parse_version("2.1.340 (Claude Code)").as_deref(),
        Some("2.1.340")
    );
    assert_eq!(
        parse_version("codex-cli 0.174.0\n").as_deref(),
        Some("0.174.0")
    );
    assert_eq!(parse_version("1.5.26").as_deref(), Some("1.5.26"));
    assert_eq!(parse_version("version 1.2 build 7"), None);
}

#[test]
fn only_a_higher_triple_is_newer() {
    assert!(newer("0.175.0", "0.174.9"));
    assert!(newer("2.10.0", "2.9.9"));
    assert!(!newer("2.1.340", "2.1.340"));
    assert!(!newer("1.0.0", "1.0.1"));
    assert!(!newer("garbage", "1.0.0"));
}

#[test]
fn package_managers_get_manual_commands() {
    let native = Path::new("/Users/me/.local/share/claude/versions/2.1.340");
    assert_eq!(plan(UpdateAgent::Claude, Some("2.1.340"), native), run());
    let cask = Path::new("/opt/homebrew/Caskroom/claude-code@latest/2.1.0/claude");
    assert_eq!(
        plan(UpdateAgent::Claude, Some("2.1.0"), cask),
        manual("brew upgrade --cask claude-code@latest")
    );
    let winget = Path::new(
        r"C:\Users\me\AppData\Local\Microsoft\WinGet\Packages\Anthropic.ClaudeCode_x\claude.exe",
    );
    assert_eq!(
        plan(UpdateAgent::Claude, Some("2.1.0"), winget),
        manual("winget upgrade Anthropic.ClaudeCode")
    );
}

#[test]
fn old_codex_builds_are_updated_by_hand() {
    let npm = Path::new("/opt/homebrew/lib/node_modules/@openai/codex/bin/codex.js");
    assert_eq!(plan(UpdateAgent::Codex, Some("0.174.0"), npm), run());
    assert_eq!(
        plan(UpdateAgent::Codex, Some("0.125.9"), npm),
        manual("npm install -g @openai/codex@latest")
    );
    let brew = Path::new("/opt/homebrew/Cellar/codex/0.100.0/bin/codex");
    assert_eq!(
        plan(UpdateAgent::Codex, Some("0.100.0"), brew),
        manual("brew upgrade codex")
    );
    assert_eq!(
        plan(
            UpdateAgent::Antigravity,
            Some("1.5.26"),
            Path::new("/opt/homebrew/bin/agy")
        ),
        run()
    );
}

#[test]
fn claude_channel_defaults_to_latest() {
    let dir = std::env::temp_dir().join(format!("krill-claude-channel-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    assert_eq!(claude_channel(&dir), "latest");
    std::fs::write(
        dir.join("settings.json"),
        "\u{feff}{\"autoUpdatesChannel\":\"stable\"}",
    )
    .unwrap();
    assert_eq!(claude_channel(&dir), "stable");
    std::fs::remove_dir_all(&dir).unwrap();
}

#[cfg(unix)]
#[test]
fn updater_output_is_bounded_and_silence_stops_it() {
    use std::process::Command;
    use std::time::Duration;

    let mut command = Command::new("/bin/sh");
    let _command = command.args(["-c", "yes x | head -c 100000; echo done; exit 3"]);
    let finished = super::process::run(
        command,
        1024,
        Some(Duration::from_secs(5)),
        Duration::from_secs(5),
    )
    .unwrap();
    assert_eq!(finished.exit_code, Some(3));
    assert!(!finished.timed_out);
    assert_eq!(finished.output.len(), 1024);
    assert!(finished.output.ends_with("done\n"));

    let mut command = Command::new("/bin/sh");
    let _command = command.args(["-c", "echo start; sleep 30"]);
    let finished = super::process::run(
        command,
        1024,
        Some(Duration::from_millis(300)),
        Duration::from_secs(5),
    )
    .unwrap();
    assert!(finished.timed_out);
    assert_eq!(finished.exit_code, None);
    assert_eq!(finished.output, "start\n");
}

#[cfg(unix)]
#[test]
fn npm_updater_allows_silence_but_keeps_its_total_deadline() {
    use std::process::Command;
    use std::time::Duration;

    let binary = Path::new("/opt/bin/node_modules/@openai/codex/bin/codex.js");
    let run = |total| {
        let mut command = Command::new("/bin/sh");
        let _command = command.args(["-c", "sleep 0.4; echo npm-done"]);
        let idle = super::process::idle_limit(binary, Duration::from_millis(100));
        super::process::run(command, 1024, idle, total).unwrap()
    };
    let finished = run(Duration::from_secs(2));
    assert_eq!(finished.exit_code, Some(0));
    assert_eq!(finished.output, "npm-done\n");
    assert!(run(Duration::from_millis(100)).timed_out);
}
