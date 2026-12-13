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

/// `open` always sends the snapshot; the daemon keeps the old one when the caller is the bot's
/// Home Chat, and takes it from a plain Krill terminal or a user shell.
fn assert_open_refresh(f: &Fixture, path: &str, terminal: i64) {
    let plain = f.run("exec /bin/cat");
    let open = |caller: Option<&str>, marker: &str| {
        let mut command = bot(f);
        let _ = command
            .env("PATH", path)
            .env(marker, "1")
            .args(["open", "helper"]);
        if let Some(caller) = caller {
            let _ = command.env("KRILL_TERMINAL_ID", caller);
        }
        text(command.output().unwrap())
            .trim()
            .parse::<i64>()
            .unwrap()
    };
    let has = |marker: &str| {
        show(f, "helper")
            .bot
            .env_names
            .iter()
            .any(|name| name == marker)
    };
    let home = terminal.to_string();
    assert_eq!(open(Some(&home), "KRILL_FROM_HOME"), terminal);
    assert!(!has("KRILL_FROM_HOME"));
    assert_eq!(open(Some(&plain), "KRILL_FROM_SHELL"), terminal);
    assert!(has("KRILL_FROM_SHELL"));
    assert_eq!(open(None, "KRILL_FROM_USER"), terminal);
    assert!(has("KRILL_FROM_USER"));
}

#[test]
fn bot_memory_log_and_show() {
    let f = Fixture::new();
    let _created = run(&f, &["create", "helper"]);
    let logged = run(
        &f,
        &["memory", "log", "검사를 마쳤습니다.", "--bot", "helper"],
    );
    assert!(logged.contains("검사를 마쳤습니다."), "{logged}");
    let bot = show(&f, "helper").bot;
    let proposal = krill_core::store::Store::open(&f.paths.db())
        .unwrap()
        .write(|tx| {
            use krill_ai::bots::memory::{Section, store};
            store::insert_proposal(
                tx,
                &store::NewProposal {
                    bot_id: bot.id,
                    section: Section::Pref,
                    op: store::ProposalOp::Add,
                    index: None,
                    target_text: None,
                    text: Some("결과를 먼저 씁니다."),
                },
                1,
            )
        })
        .unwrap();
    let displayed = run(&f, &["memory", "show", "--bot", "helper"]);
    assert!(displayed.contains("# 작업 기록"));
    let (body, pending) = displayed.split_once("대기 중인 제안").unwrap();
    assert!(body.contains("검사를 마쳤습니다."));
    assert!(pending.contains(&format!("#{}", proposal.id)));
    assert!(pending.contains("결과를 먼저 씁니다."));
}

#[test]
fn bot_memory_log_exports_to_host_ref() {
    use base64::{Engine, engine::general_purpose::STANDARD};
    use krill_ai::wiki::share::format::{CuratorFile, HostEntry, HostsFile};
    use krill_ai::wiki::share::names;
    use krill_core::remote::load_or_create_identity;
    use krill_ide::git::{commit, show, sync};

    let f = Fixture::with_session(Some("default".to_owned()));
    let wiki = f.home.join("wiki");
    let hosts = f.home.join("hosts");
    let bots = f.home.join("bots");
    fs::create_dir_all(wiki.join(".krill")).unwrap();
    let _created = commit::init_if_missing(&wiki).unwrap();
    let identity = load_or_create_identity(&f.paths.remote_identity()).unwrap();
    let id = names::host_id(&identity.public);
    let roster = HostsFile {
        hosts: vec![HostEntry {
            id: id.clone(),
            name: "Local Host".to_owned(),
            public_key: STANDARD.encode(identity.public),
        }],
    };
    let curator = CuratorFile {
        host: id.clone(),
        epoch: 1,
    };
    fs::write(wiki.join(".krill/hosts.toml"), roster.render().unwrap()).unwrap();
    fs::write(wiki.join(".krill/curator.toml"), curator.render().unwrap()).unwrap();
    let _commit = commit::commit_all(&wiki, "share").unwrap();
    let cli = |args: &[&str]| {
        text(
            bot(&f)
                .env("KRILL_WIKI_DIR", &wiki)
                .env("KRILL_HOSTS_DIR", &hosts)
                .env("KRILL_BOTS_DIR", &bots)
                .args(args)
                .output()
                .unwrap(),
        )
    };
    let _created = cli(&["create", "helper"]);
    let result = cli(&[
        "memory",
        "log",
        "공유 사본을 확인했습니다.",
        "--bot",
        "helper",
    ]);
    assert!(result.contains("공유 사본을 확인했습니다."));
    let path = hosts.join("local-host/bots/helper/MEMORY.md");
    let source = fs::read(bots.join("helper/MEMORY.md")).unwrap();
    assert_eq!(fs::read(&path).unwrap(), source);
    let tip = sync::rev_parse(&wiki, &format!("refs/krill/hosts/{id}"))
        .unwrap()
        .unwrap();
    assert_eq!(show(&path, &tip).unwrap(), source);
}

#[test]
fn bot_memory_propose_requires_one_op() {
    let f = Fixture::new();
    let help = run(&f, &["memory", "propose", "--help"]);
    assert!(help.contains("--add") && help.contains("--replace") && help.contains("--remove"));
    for ops in [&[][..], &["--add", "새 규칙", "--remove", "1"]] {
        let output = bot(&f)
            .args(["memory", "propose", "--section", "pref", "--bot", "helper"])
            .args(ops)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(2));
        let stderr = String::from_utf8(output.stderr).unwrap();
        assert!(
            stderr.contains("명령 또는 인자가 올바르지 않습니다"),
            "{stderr}"
        );
    }
    assert!(!f.paths.root.exists());
}

#[test]
fn bot_recall_prints_expired_notice() {
    let f = Fixture::new();
    let _created = run(&f, &["create", "helper"]);
    seed_session(&f, None);
    let displayed = run(&f, &["recall", "검사", "--bot", "helper"]);
    assert!(
        displayed.contains("원문 만료(보관본만 있음): 1개 세션, 가장 최근 2026-12-10"),
        "{displayed}"
    );
}

fn seed_session(f: &Fixture, transcript: Option<&str>) {
    use krill_ai::bots::memory::store;
    let id = show(f, "helper").bot.id;
    let at = "2026-12-10T15:00:00Z"
        .parse::<jiff::Timestamp>()
        .unwrap()
        .as_millisecond();
    let _session = krill_core::store::Store::open(&f.paths.db())
        .unwrap()
        .write(|tx| {
            store::upsert_session(
                tx,
                &store::NewSession {
                    bot_id: id,
                    agent: "claude",
                    session_id: "helper-session",
                    transcript,
                    kind: store::SessionKind::Home,
                    job_run_id: None,
                },
                at,
            )
        })
        .unwrap();
}

#[test]
fn bot_memory_json_output() {
    use krill_protocol::bots::{MemoryLogResult, MemoryShowResult, RecallResult};
    let f = Fixture::new();
    let _created = run(&f, &["create", "helper"]);
    let logged: MemoryLogResult = json_result(&run(
        &f,
        &[
            "memory",
            "log",
            "빌드를 확인했습니다.",
            "--bot",
            "helper",
            "--json",
        ],
    ));
    let shown: MemoryShowResult =
        json_result(&run(&f, &["memory", "show", "--bot", "helper", "--json"]));
    assert!(shown.text.contains(&logged.line));
    assert_eq!(shown.bot, "helper");
    let found: RecallResult = json_result(&run(
        &f,
        &[
            "recall",
            "빌드 확인",
            "--bot",
            "helper",
            "--limit",
            "1",
            "--since",
            "1h",
            "--json",
        ],
    ));
    assert_eq!(found.hits.len(), 1);
    assert_eq!(found.hits[0].excerpt, "빌드를 확인했습니다.");
}

#[test]
fn bot_memory_propose_executes_each_operation() {
    use krill_protocol::bots::MemoryProposeResult;
    let f = Fixture::new();
    let _created = run(&f, &["create", "helper"]);
    for ops in [
        &["--add", "첫 규칙"][..],
        &["--replace", "1", "고친 규칙"],
        &["--remove", "1"],
    ] {
        let result: MemoryProposeResult = json_result(&text(
            bot(&f)
                .args([
                    "memory",
                    "propose",
                    "--section",
                    "process",
                    "--bot",
                    "helper",
                    "--json",
                ])
                .args(ops)
                .output()
                .unwrap(),
        ));
        assert!(result.applied);
    }
    let shown = run(&f, &["memory", "show", "--bot", "helper"]);
    assert!(!shown.contains("규칙"));
}

#[test]
fn bot_recall_accepts_context_timestamps_without_query() {
    use krill_protocol::bots::RecallResult;
    let f = Fixture::new();
    let _created = run(&f, &["create", "helper"]);
    let transcript = f.home.join("context.jsonl");
    fs::write(&transcript, "{\"type\":\"user\",\"timestamp\":\"2026-12-10T15:00:00Z\",\"message\":{\"content\":\"대화 내용\"}}\n").unwrap();
    seed_session(&f, transcript.to_str());
    let iso = "2026-12-10T15:00:00Z";
    let millis = iso
        .parse::<jiff::Timestamp>()
        .unwrap()
        .as_millisecond()
        .to_string();
    for at in [iso, &millis] {
        let result: RecallResult = json_result(&run(
            &f,
            &[
                "recall",
                "--session",
                "helper-session",
                "--around",
                at,
                "--bot",
                "helper",
                "--json",
            ],
        ));
        assert_eq!(result.hits.len(), 1);
        assert_eq!(result.hits[0].excerpt, "대화 내용");
    }
}
