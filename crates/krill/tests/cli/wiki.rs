//! Wiki commands: notes, sources, reading, search and change batches.

use std::fmt::Write as _;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

use krill_protocol::bots::BotResult;
use krill_protocol::wiki::{AddResult, ListResult, NoteResult, ProposeResult, ShowResult};
use sha2::{Digest, Sha256};

use super::fixture::{Fixture, json_result, text};
use super::tickets::{create_bot, error_code, fake_claude, krill};

/// Largest raw source the CLI sends: 12,000,000 bytes.
const MAX_RAW_BYTES: u64 = 12_000_000;

#[test]
fn wiki_share_init_warns_about_disabled_listener() {
    let f = Fixture::with_session(Some("default".into()));
    let initial: krill_protocol::wiki::ShareStatus =
        json_result(&run(&f, &["share", "status", "--json"]));
    assert!(!initial.enabled);
    let output = run(&f, &["share", "init"]);
    assert!(output.contains("krill remote enable"), "{output}");
    let enabled: krill_protocol::wiki::ShareStatus =
        json_result(&run(&f, &["share", "status", "--json"]));
    assert!(enabled.enabled);
    let after: krill_protocol::wiki::ShareStatus =
        json_result(&run(&f, &["share", "leave", "--json"]));
    assert!(!after.enabled);
}

fn wiki_dir(f: &Fixture) -> PathBuf {
    f.home.join("wiki")
}

/// Runs `krill wiki` as the user with the test's own wiki folder.
fn wiki(f: &Fixture) -> Command {
    let mut cli = krill(f);
    let _ = cli
        .env("KRILL_WIKI_DIR", wiki_dir(f))
        .env("KRILL_HOSTS_DIR", f.home.join("hosts"))
        .env("KRILL_BOTS_DIR", f.home.join("krill/bots"))
        .arg("wiki");
    cli
}

fn run(f: &Fixture, args: &[&str]) -> String {
    text(wiki(f).args(args).output().unwrap())
}

fn last_line(output: &str) -> &str {
    output.lines().last().unwrap()
}

#[test]
fn wiki_add_file_and_list() {
    let f = Fixture::new();
    let source = f.home.join("회의 메모.txt");
    fs::write(&source, "맥미니에서 데몬을 돌린다").unwrap();
    let added: AddResult = json_result(&run(&f, &["add", source.to_str().unwrap(), "--json"]));
    assert!(added.path.starts_with("raw/"), "{added:?}");
    let extension = std::path::Path::new(&added.path).extension();
    assert_eq!(extension, Some("txt".as_ref()), "{added:?}");
    let stored = fs::read_to_string(wiki_dir(&f).join(&added.path)).unwrap();
    assert_eq!(stored, "맥미니에서 데몬을 돌린다");

    let human = run(&f, &["add", source.to_str().unwrap()]);
    assert!(human.contains("path=raw/"), "{human}");
    assert!(last_line(&human).starts_with("Next: "), "{human}");

    let noted = run(&f, &["note", "사용자는 아침에 일한다"]);
    assert!(noted.contains("id="), "{noted}");

    let listed = run(&f, &["list"]);
    assert!(listed.contains("pages/profile.md\tProfile"), "{listed}");
    // With no batch waiting there is nothing to point to, so no `Next:` line.
    assert!(!listed.contains("Next:"), "{listed}");
    let listed: ListResult = json_result(&run(&f, &["list", "--json"]));
    assert_eq!(listed.pending_batch, None);
}

#[test]
fn wiki_add_url_detected() {
    let f = Fixture::new();
    let added: AddResult =
        json_result(&run(&f, &["add", "https://example.com/rust?x=1", "--json"]));
    assert!(added.path.ends_with("-link.md"), "{added:?}");
    let stored = fs::read_to_string(wiki_dir(&f).join(&added.path)).unwrap();
    assert_eq!(stored, "url = \"https://example.com/rust?x=1\"\n");

    let memo: AddResult = json_result(&run(&f, &["add", "--text", "짧은 메모", "--json"]));
    assert!(memo.path.ends_with("-memo.md"), "{memo:?}");
    let stored = fs::read_to_string(wiki_dir(&f).join(&memo.path)).unwrap();
    assert_eq!(stored, "짧은 메모");

    let missing = wiki(&f)
        .args(["add", "no-such-file.txt", "--json"])
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(1), "{missing:?}");
    let both = wiki(&f)
        .args(["add", "https://example.com", "--text", "x"])
        .output()
        .unwrap();
    assert_eq!(both.status.code(), Some(2), "{both:?}");
}

#[test]
fn wiki_add_size_limit_is_checked_before_sending() {
    let f = Fixture::new();
    let over = f.home.join("over.bin");
    fs::File::create(&over)
        .unwrap()
        .set_len(MAX_RAW_BYTES + 1)
        .unwrap();
    let output = wiki(&f)
        .args(["add", over.to_str().unwrap(), "--json"])
        .output()
        .unwrap();
    assert_eq!(error_code(&output), krill_protocol::errors::WIKI_TOO_LARGE);
    let human = wiki(&f)
        .args(["add", over.to_str().unwrap()])
        .output()
        .unwrap();
    assert_eq!(human.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&human.stderr).contains("12,000,000바이트"),
        "{human:?}"
    );
    // Nothing was sent, so no daemon was started for the oversize source.
    assert!(!f.paths.root.exists());

    // A source exactly at the limit still fits one RPC frame once base64-encoded.
    let exact = f.home.join("exact.bin");
    fs::File::create(&exact)
        .unwrap()
        .set_len(MAX_RAW_BYTES)
        .unwrap();
    let added: AddResult = json_result(&run(&f, &["add", exact.to_str().unwrap(), "--json"]));
    let stored = fs::metadata(wiki_dir(&f).join(&added.path)).unwrap();
    assert_eq!(stored.len(), MAX_RAW_BYTES);
}

#[test]
fn wiki_note_size_limit_is_checked_before_sending() {
    let f = Fixture::new();
    let long = "가".repeat(krill_protocol::wiki::MAX_NOTE_BYTES / 3 + 1);
    let output = wiki(&f).args(["note", &long, "--json"]).output().unwrap();
    assert_eq!(error_code(&output), krill_protocol::errors::WIKI_TOO_LARGE);
    let human = wiki(&f).args(["note", &long]).output().unwrap();
    assert_eq!(human.status.code(), Some(1));
    assert!(
        String::from_utf8_lossy(&human.stderr).contains("16 KiB"),
        "{human:?}"
    );
    // Nothing was sent, so no daemon was started.
    assert!(!f.paths.root.exists());
}

#[test]
fn wiki_show_hash_matches_sha256() {
    let f = Fixture::new();
    let shown = run(&f, &["show", "pages/profile.md"]);
    assert!(shown.contains("title = \"Profile\""), "{shown}");

    let hashed = run(&f, &["show", "pages/profile.md", "--hash"]);
    let bytes = fs::read(wiki_dir(&f).join("pages/profile.md")).unwrap();
    let digest = Sha256::digest(&bytes);
    let hex = digest.iter().fold(String::new(), |mut hex, byte| {
        write!(hex, "{byte:02x}").unwrap();
        hex
    });
    let expected = format!("{hex}\n");
    assert_eq!(hashed, expected);

    let missing = wiki(&f)
        .args(["show", "pages/none.md", "--hash"])
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(1), "{missing:?}");
    assert!(missing.stdout.is_empty(), "{missing:?}");
    assert!(
        String::from_utf8_lossy(&missing.stderr).contains("위키 페이지가 없습니다"),
        "{missing:?}"
    );
    let raw: ShowResult = json_result(&run(&f, &["show", "pages/none.md", "--hash", "--json"]));
    assert_eq!(raw.hash, None);
}

#[test]
fn wiki_batch_show_points_to_app() {
    let f = Fixture::new();
    let path = fake_claude(&f);
    create_bot(&f, &path, &["secretary", "--role", "secretary"]);
    let opened: BotResult = json_result(&text(
        krill(&f)
            .env("PATH", &path)
            .args(["bot", "open", "secretary", "--json"])
            .output()
            .unwrap(),
    ));
    let home = opened.bot.home_terminal.unwrap().to_string();
    let noted: NoteResult = json_result(&run(&f, &["note", "고마워요\n둘째 줄", "--json"]));
    let batch = f.home.join("batch.json");
    fs::write(
        &batch,
        serde_json::json!({"changes": [{
            "path": "pages/rust.md",
            "op": "create",
            "base_hash": null,
            "content": "+++\ntitle = \"Rust\"\n+++\n소유권을 배운다\n",
            "reason": "새 지식",
        }], "dismiss": [noted.id.parse::<i64>().unwrap()]})
        .to_string(),
    )
    .unwrap();

    let forbidden = wiki(&f)
        .args(["propose", "--file", batch.to_str().unwrap(), "--json"])
        .output()
        .unwrap();
    assert_eq!(
        error_code(&forbidden),
        krill_protocol::errors::WIKI_FORBIDDEN
    );
    let proposed: ProposeResult = json_result(&text(
        wiki(&f)
            .env("KRILL_TERMINAL_ID", &home)
            .args(["propose", "--file", batch.to_str().unwrap(), "--json"])
            .output()
            .unwrap(),
    ));
    assert_eq!((proposed.changes, proposed.dismissed), (1, 1));
    let id = proposed.batch.to_string();

    let shown = run(&f, &["batch", "show", &id]);
    assert!(shown.contains("pages/rust.md"), "{shown}");
    assert!(shown.contains("대기"), "{shown}");
    assert!(shown.contains("새 지식"), "{shown}");
    assert!(shown.contains("+소유권을 배운다"), "{shown}");
    assert!(shown.contains("버릴 노트 1건"), "{shown}");
    assert!(
        shown.contains(&format!("- note:{}\t고마워요\n", noted.id)),
        "{shown}"
    );
    assert!(
        last_line(&shown).contains("앱이나 기기에서 승인하세요"),
        "{shown}"
    );

    let listed = run(&f, &["list"]);
    assert_eq!(
        last_line(&listed),
        format!("Next: krill wiki batch show {id}"),
        "{listed}"
    );

    assert_inbox_keeps_batch(&f, &id);

    for decision in ["apply", "reject"] {
        let output = wiki(&f).args(["batch", decision, &id]).output().unwrap();
        assert_eq!(output.status.code(), Some(2), "{decision}: {output:?}");
    }
    let help = run(&f, &["batch", "--help"]);
    assert!(
        !help.contains("apply") && !help.contains("reject"),
        "{help}"
    );
}

/// The batch's Inbox item points to `batch show` and cannot be dismissed while it waits.
fn assert_inbox_keeps_batch(f: &Fixture, batch: &str) {
    let listed = text(krill(f).args(["inbox", "list"]).output().unwrap());
    let item = listed
        .lines()
        .find(|line| line.contains("\twiki_batch\t"))
        .and_then(|line| line.split('\t').next())
        .unwrap()
        .to_owned();
    let shown = text(krill(f).args(["inbox", "show", &item]).output().unwrap());
    assert!(
        last_line(&shown).contains(&format!("krill wiki batch show {batch}")),
        "{shown}"
    );
    let done = krill(f).args(["inbox", "done", &item]).output().unwrap();
    assert_eq!(done.status.code(), Some(1), "{done:?}");
    assert!(
        String::from_utf8_lossy(&done.stderr).contains("앱이나 기기에서 적용하거나 거절하세요"),
        "{done:?}"
    );
    let json = krill(f)
        .args(["inbox", "done", &item, "--json"])
        .output()
        .unwrap();
    assert_eq!(
        error_code(&json),
        krill_protocol::errors::WIKI_BATCH_PENDING
    );
    let listed = text(krill(f).args(["inbox", "list"]).output().unwrap());
    assert!(listed.contains("\twiki_batch\t"), "{listed}");
}

#[test]
fn wiki_search_prints_hits() {
    let f = Fixture::new();
    let _listed = run(&f, &["list"]);
    fs::write(
        wiki_dir(&f).join("pages/rust.md"),
        "+++\ntitle = \"Rust 메모\"\nsummary = \"언어\"\n+++\nThe borrow checker enforces ownership.\n",
    )
    .unwrap();

    let found = run(&f, &["search", "borrow checker"]);
    assert!(found.contains("pages/rust.md\tRust 메모"), "{found}");
    assert!(
        found.lines().any(|line| line.ends_with("\t공용")),
        "{found}"
    );
    assert!(last_line(&found).starts_with("Next: "), "{found}");

    let none = run(&f, &["search", "zebra crossing", "--limit", "5"]);
    assert!(!none.contains("pages/"), "{none}");
}

#[test]
fn wiki_list_and_show_pass_host_branch() {
    let fixture = Fixture::new();
    for args in [
        &["list", "--host", "unregistered", "--json"][..],
        &[
            "show",
            "pages/profile.md",
            "--host",
            "unregistered",
            "--json",
        ],
    ] {
        let output = wiki(&fixture).args(args).output().unwrap();
        assert_eq!(error_code(&output), krill_protocol::errors::HOST_NOT_FOUND);
    }
}

#[test]
fn wiki_note_host_hint_requires_sharing() {
    let fixture = Fixture::new();
    let output = wiki(&fixture)
        .args(["note", "A local fact", "--host", "--json"])
        .output()
        .unwrap();
    assert!(!output.status.success());
    assert_eq!(error_code(&output), krill_protocol::errors::WIKI_SHARE_OFF);
}
