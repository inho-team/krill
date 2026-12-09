use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::process::Command;

use krill_protocol::bots::{BotListResult, BotResult, BotSendResult};
use serde_json::Value;

use super::fixture::{Fixture, json_result, text};

const SECRETARY_NEXT: &str = "Next: krill bot create secretary --role secretary";

fn bot(f: &Fixture) -> Command {
    let mut cli = f.cli();
    let _ = cli
        .env_remove("KRILL_TERMINAL_ID")
        .env_remove("KRILL_BOTS_DIR")
        .arg("bot");
    cli
}

fn run(f: &Fixture, args: &[&str]) -> String {
    text(bot(f).args(args).output().unwrap())
}

fn show(f: &Fixture, name: &str) -> BotResult {
    json_result(&run(f, &["show", name, "--json"]))
}

/// Installs a stand-in `claude` that reports idle and stays open.
fn fake_claude(f: &Fixture) -> String {
    let dir = f.home.join("bot-bin");
    fs::create_dir_all(&dir).unwrap();
    let script = dir.join("claude");
    fs::write(
        &script,
        "#!/bin/sh\nprintf '\\033]7501;state=idle\\007'\nexec /bin/cat\n",
    )
    .unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
    format!("{}:/usr/bin:/bin", dir.display())
}

#[test]
fn bot_create_sends_env_snapshot() {
    const SECRET: &str = "snapshot-secret-7f3a";
    let f = Fixture::new();
    let created = text(
        bot(&f)
            .env("KRILL_SNAPSHOT_TEST", SECRET)
            .args(["create", "helper", "--display-name", "도우미", "--json"])
            .output()
            .unwrap(),
    );
    let created_bot: BotResult = json_result(&created);
    assert_eq!(created_bot.bot.display_name, "도우미");
    let names = show(&f, "helper").bot.env_names;
    assert!(names.iter().any(|name| name == "PATH"), "{names:?}");
    assert!(names.iter().any(|name| name == "KRILL_SNAPSHOT_TEST"));
    let mut sorted = names.clone();
    sorted.sort();
    assert_eq!(names, sorted);

    let refreshed = text(
        bot(&f)
            .env("KRILL_SNAPSHOT_TEST", SECRET)
            .env("KRILL_SNAPSHOT_NEW", "added")
            .args([
                "set",
                "helper",
                "--refresh-env",
                "--model",
                "opus",
                "--json",
            ])
            .output()
            .unwrap(),
    );
    let shown = show(&f, "helper").bot;
    assert_eq!(shown.model.as_deref(), Some("opus"));
    assert!(
        shown
            .env_names
            .iter()
            .any(|name| name == "KRILL_SNAPSHOT_NEW")
    );

    let outputs = [
        created,
        refreshed,
        run(&f, &["show", "helper", "--json"]),
        run(&f, &["show", "helper"]),
        run(&f, &["list", "--json"]),
    ];
    for output in outputs {
        assert!(!output.contains(SECRET), "{output}");
    }
}

#[test]
fn bot_list_suggests_secretary() {
    let f = Fixture::new();
    let _member = run(&f, &["create", "helper"]);
    let listed = run(&f, &["list"]);
    assert!(listed.contains("helper"), "{listed}");
    assert!(listed.trim_end().ends_with(SECRETARY_NEXT), "{listed}");
    let listed: BotListResult = json_result(&run(&f, &["list", "--json"]));
    assert_eq!(
        listed.next.as_deref(),
        SECRETARY_NEXT.strip_prefix("Next: ")
    );

    let _secretary = run(&f, &["create", "secretary", "--role", "secretary"]);
    let listed = run(&f, &["list"]);
    assert!(listed.contains("secretary"), "{listed}");
    assert!(!listed.contains(SECRETARY_NEXT), "{listed}");
}

#[test]
fn bot_list_suggests_secretary_when_only_archived() {
    let f = Fixture::new();
    let _secretary = run(&f, &["create", "secretary", "--role", "secretary"]);
    let _archived = run(&f, &["archive", "secretary"]);
    let listed = run(&f, &["list", "--all"]);
    assert!(listed.contains("secretary\t"), "{listed}");
    assert!(listed.trim_end().ends_with(SECRETARY_NEXT), "{listed}");
}

#[test]
fn bot_soul_file_replaces_soul() {
    let f = Fixture::new();
    let soul = f.home.join("soul.md");
    fs::write(&soul, "# 나는 테스트 봇\n").unwrap();
    let _created = run(
        &f,
        &["create", "helper", "--soul-file", soul.to_str().unwrap()],
    );
    let home = show(&f, "helper").bot.home;
    assert_eq!(
        fs::read_to_string(home.join("SOUL.md")).unwrap(),
        "# 나는 테스트 봇\n"
    );

    fs::write(&soul, "# 바뀐 영혼\n").unwrap();
    let _set = run(
        &f,
        &["set", "helper", "--soul-file", soul.to_str().unwrap()],
    );
    assert_eq!(
        fs::read_to_string(home.join("SOUL.md")).unwrap(),
        "# 바뀐 영혼\n"
    );
    assert!(
        fs::read_to_string(home.join("CLAUDE.md"))
            .unwrap()
            .contains("바뀐 영혼")
    );
}

#[test]
fn bot_set_without_changes_is_usage_error() {
    let f = Fixture::new();
    let output = bot(&f).args(["set", "helper"]).output().unwrap();
    assert_eq!(output.status.code(), Some(2));
    let stderr = String::from_utf8(output.stderr).unwrap();
    assert!(
        stderr.contains("바꿀 항목을 하나 이상 지정하세요"),
        "{stderr}"
    );
    // The daemon creates its session root on start, so its absence shows none was started.
    assert!(!f.paths.root.exists());
}

#[test]
fn bot_open_send_and_archive() {
    let f = Fixture::new();
    let path = fake_claude(&f);
    let _created = text(
        bot(&f)
            .env("PATH", &path)
            .args(["create", "helper"])
            .output()
            .unwrap(),
    );
    let opened = text(
        bot(&f)
            .env("PATH", &path)
            .args(["open", "helper"])
            .output()
            .unwrap(),
    );
    let terminal: i64 = opened.trim().parse().unwrap();
    assert_eq!(show(&f, "helper").bot.home_terminal, Some(terminal));
    assert_open_refresh(&f, &path, terminal);

    let sent: BotSendResult = json_result(&run(&f, &["send", "helper", "안녕", "--json"]));
    assert!(sent.message_id > 0);
    assert_eq!(sent.inbox_id, None);

    let archived = run(&f, &["archive", "helper"]);
    assert!(archived.contains("Next: "), "{archived}");
    let listed: Value = json_result(&run(&f, &["list", "--json"]));
    assert_eq!(listed["bots"], Value::Array(Vec::new()));
}

/// Inside an agent session `open` keeps the snapshot; from a user shell it refreshes it.
fn assert_open_refresh(f: &Fixture, path: &str, terminal: i64) {
    let open = |inside: bool| {
        let mut command = bot(f);
        let _ = command
            .env("PATH", path)
            .env("KRILL_OPEN_MARKER", "1")
            .args(["open", "helper"]);
        if inside {
            let _ = command.env("KRILL_TERMINAL_ID", terminal.to_string());
        }
        text(command.output().unwrap())
            .trim()
            .parse::<i64>()
            .unwrap()
    };
    let has_marker = || {
        show(f, "helper")
            .bot
            .env_names
            .iter()
            .any(|name| name == "KRILL_OPEN_MARKER")
    };
    assert_eq!(open(true), terminal);
    assert!(!has_marker());
    assert_eq!(open(false), terminal);
    assert!(has_marker());
}
