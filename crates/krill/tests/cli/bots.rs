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
    let f = Fixture::new();
    let created: BotResult = json_result(&text(
        bot(&f)
            .env("KRILL_SNAPSHOT_TEST", "captured")
            .args(["create", "helper", "--display-name", "도우미", "--json"])
            .output()
            .unwrap(),
    ));
    assert_eq!(created.bot.display_name, "도우미");
    let env = show(&f, "helper").bot.env.unwrap();
    assert!(env.iter().any(|(name, _)| name == "PATH"));
    assert!(
        env.iter()
            .any(|(name, value)| name == "KRILL_SNAPSHOT_TEST" && value == "captured")
    );

    let _refreshed = text(
        bot(&f)
            .env("KRILL_SNAPSHOT_TEST", "refreshed")
            .args(["set", "helper", "--refresh-env", "--model", "opus"])
            .output()
            .unwrap(),
    );
    let shown = show(&f, "helper").bot;
    assert_eq!(shown.model.as_deref(), Some("opus"));
    assert!(
        shown
            .env
            .unwrap()
            .iter()
            .any(|(name, value)| name == "KRILL_SNAPSHOT_TEST" && value == "refreshed")
    );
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

    let sent: BotSendResult = json_result(&run(&f, &["send", "helper", "안녕", "--json"]));
    assert!(sent.message_id > 0);
    assert_eq!(sent.inbox_id, None);

    let archived = run(&f, &["archive", "helper"]);
    assert!(archived.contains("Next: "), "{archived}");
    let listed: Value = json_result(&run(&f, &["list", "--json"]));
    assert_eq!(listed["bots"], Value::Array(Vec::new()));
}
