//! Shared wiki migration through two isolated daemons with unrelated histories.

use std::collections::BTreeSet;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use krill_ai::bots::Party;
use krill_ai::wiki::ledger::{self, NewBatch, NewChange};
use krill_ai::wiki::model::ChangeOp;
use krill_ai::wiki::share::plan::retry_after;
use krill_core::store::Store;
use krill_protocol::paths::SessionPaths;
use serde_json::{Value, json};

use super::{Client, Daemon, PROTOCOL, TIMEOUT, stop_fixture, wait_for_within};

const INIT: &str = "wiki.share_init";
const JOIN: &str = "wiki.share_join";
const LEAVE: &str = "wiki.share_leave";
const STATUS: &str = "wiki.share_status";

struct WikiHost {
    daemon: Daemon,
    client: Client,
}

impl WikiHost {
    fn new(branch: &str, listen: bool) -> Self {
        Self::with_git_hook(branch, listen, None)
    }

    fn with_git_hook(branch: &str, listen: bool, hook: Option<&str>) -> Self {
        let mut daemon = Daemon::stopped();
        "default".clone_into(&mut daemon.session);
        daemon.paths = SessionPaths::at(daemon.home.clone(), "default");
        fs::create_dir_all(&daemon.paths.root).unwrap();
        if listen {
            fs::create_dir(daemon.paths.remote_dir()).unwrap();
            fs::write(daemon.paths.remote_config(), "listen = \"127.0.0.1:0\"\n").unwrap();
        }
        let wiki = daemon.home.join("wiki");
        fs::create_dir(&wiki).unwrap();
        let _initialized = git(&wiki, &["init", "-b", branch]);
        if let Some(hook) = hook {
            let bin = daemon.home.join("bin");
            fs::create_dir(&bin).unwrap();
            let script = bin.join("git");
            fs::write(&script, hook).unwrap();
            fs::set_permissions(script, fs::Permissions::from_mode(0o700)).unwrap();
        }
        start(&mut daemon);
        let mut fixture = Self {
            client: Self::connect(&mut daemon),
            daemon,
        };
        let _listed = fixture.client.call("wiki.list", json!({}));
        fixture
    }

    fn connect(daemon: &mut Daemon) -> Client {
        let mut client = daemon.connect();
        // Migration RPCs may wait on exchanges with a two-minute session deadline.
        client
            .stream
            .set_read_timeout(Some(Duration::from_mins(2)))
            .unwrap();
        let _hello = client.hello(PROTOCOL).unwrap();
        client
    }

    fn wiki(&self) -> PathBuf {
        self.daemon.home.join("wiki")
    }

    fn write(&self, path: &str, value: &str) {
        let file = self.wiki().join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, value).unwrap();
    }

    fn id(&mut self) -> String {
        self.client
            .call("hosts.list", json!({}))
            .get("self_id")
            .unwrap()
            .as_str()
            .unwrap()
            .to_owned()
    }

    fn legacy(&mut self) -> String {
        format!("refs/krill/legacy/{}", self.id())
    }

    fn host_ref(&mut self) -> String {
        format!("refs/krill/hosts/{}", self.id())
    }

    fn rev(&self, name: &str) -> String {
        git(&self.wiki(), &["rev-parse", name]).trim().to_owned()
    }

    fn save(&self) {
        let _staged = git(&self.wiki(), &["add", "-A"]);
        let _saved = git(
            &self.wiki(),
            &[
                "-c",
                "user.name=Fixture",
                "-c",
                "user.email=test@localhost",
                "commit",
                "-m",
                "Local wiki",
            ],
        );
    }

    fn note(&mut self, text: &str) -> i64 {
        self.client
            .call(
                "wiki.note",
                json!({"key":{"caller":{"terminal":0},"request_id":"note"},
            "body":text}),
            )
            .get("id")
            .unwrap()
            .as_str()
            .unwrap()
            .parse()
            .unwrap()
    }

    fn batch(&self, date: i64, note: i64) -> i64 {
        Store::open(&self.daemon.paths.db())
            .unwrap()
            .write(|tx| {
                ledger::create_batch(
                    tx,
                    &Party::Me,
                    &NewBatch {
                        changes: &[NewChange {
                            path: "pages/pending.md",
                            op: ChangeOp::Create,
                            base_hash: None,
                            content: Some("+++\ntitle = \"Pending\"\n+++\n"),
                            reason: "fixture",
                            notes: &[note],
                            raw: &[],
                        }],
                        dismiss: &[],
                        dismiss_raw: &[],
                    },
                    date,
                )
            })
            .unwrap()
    }
}

impl Drop for WikiHost {
    fn drop(&mut self) {
        drop(self.client.stream.shutdown(std::net::Shutdown::Both));
        stop_fixture(self.daemon.child.take(), TIMEOUT);
    }
}

fn start(daemon: &mut Daemon) {
    daemon.start_configured("migration-fixture", |command, home| {
        let _command = command
            .env("KRILL_HOSTS_DIR", home.join("hosts"))
            .env("KRILL_BOTS_DIR", home.join("bots"));
        let bin = home.join("bin");
        if bin.is_dir() {
            let original_path = std::env::var_os("PATH").unwrap();
            let path = std::env::join_paths(
                std::iter::once(bin).chain(std::env::split_paths(&original_path)),
            )
            .unwrap();
            let _command = command
                .env("PATH", path)
                .env("KRILL_TEST_MIGRATION_GIT_PATH", original_path);
        }
    });
}

fn git(wiki: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(wiki)
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "{args:?}: {output:?}");
    String::from_utf8(output.stdout).unwrap()
}

fn pair() -> (WikiHost, WikiHost) {
    pair_with_git_hook(None)
}

fn pair_with_git_hook(hook: Option<&str>) -> (WikiHost, WikiHost) {
    let mut owner = WikiHost::with_git_hook("main", true, hook);
    let mut member = WikiHost::new("main", false);
    let _shared = owner.client.call(INIT, json!({}));
    let offer = owner.client.call("hosts.offer", json!({}));
    let _paired = member
        .client
        .call("hosts.join", json!({"uri":offer.get("uri").unwrap()}));
    (owner, member)
}

fn page(title: &str) -> String {
    format!("+++\ntitle = \"{title}\"\n+++\n{title}\n")
}

#[test]
fn master_branch_renamed_to_main_before_share() {
    let mut host = WikiHost::new("master", false);
    let _shared = host.client.call(INIT, json!({}));
    assert_eq!(
        git(&host.wiki(), &["branch", "--show-current"]).trim(),
        "main"
    );
}

#[test]
fn both_main_and_master_stops_with_wiki_branch_ambiguous() {
    let mut host = WikiHost::new("master", false);
    let _branch = git(&host.wiki(), &["branch", "main"]);
    let error = host.client.request(INIT, json!({})).unwrap_err();
    assert_eq!(error.message, "wiki_branch_ambiguous");
    assert_eq!(
        git(&host.wiki(), &["branch", "--show-current"]).trim(),
        "master"
    );
}

#[test]
fn init_makes_curator_and_legacy_ref() {
    let mut host = WikiHost::new("main", false);
    let initial = host.rev("HEAD");
    let id = host.id();
    let legacy = host.legacy();
    let host_ref = host.host_ref();
    let result = host.client.call(INIT, json!({}));
    assert_eq!(result["status"]["curator_id"], id);
    assert_eq!(result["listener"], "disabled");
    assert_eq!(host.rev(&legacy), initial);
    assert!(git(&host.wiki(), &["show", &format!("{host_ref}:facts.md")]).contains("머신 정보"));
    assert_eq!(
        host.client.call("remote.status", json!({}))["enabled"],
        false
    );
}

#[test]
fn join_refused_with_pending_batch() {
    let (_owner, mut member) = pair();
    let note = member.note("Retain this pending note");
    let _batch = member.batch(1, note);
    let head = member.rev("HEAD");
    let error = member.client.request(JOIN, json!({})).unwrap_err();
    assert_eq!(error.message, "wiki_share_pending_batch");
    assert_eq!(member.rev("HEAD"), head);
    let joined = member.client.call(JOIN, json!({"drop_pending":true}));
    assert_eq!(joined["plan"]["notes_to_outbox"], 1);
}

#[test]
fn join_commits_dirty_tree_first() {
    let (owner, mut member) = pair();
    let _branch = git(&member.wiki(), &["branch", "-m", "master"]);
    member.write("pages/dirty.md", &page("Unsaved direct edit"));
    let legacy = member.legacy();
    let joined = member.client.call(JOIN, json!({}));
    assert_eq!(joined["status"]["enabled"], true);
    assert!(git(&member.wiki(), &["log", "-1", "--format=%s", &legacy]).contains("직접 편집"));
    assert_eq!(
        fs::read_to_string(owner.wiki().join("pages/dirty.md")).unwrap(),
        page("Unsaved direct edit")
    );
}

#[test]
fn join_dry_run_lists_add_same_merge() {
    let (owner, mut member) = pair();
    member.write("pages/add.md", &page("Add"));
    member.write("pages/profile.md", &page("Different"));
    owner.write("pages/same.md", &page("Same"));
    owner.save();
    member.write("pages/same.md", &page("Same"));
    member.write("raw/local.txt", "source");
    let _note = member.note("Local note");
    let before = member.rev("HEAD");
    let owner_tip = owner.rev("HEAD");
    let result = member.client.call(JOIN, json!({"dry_run":true}));
    assert_eq!(
        result["plan"],
        json!({"add":["pages/add.md"],"same":["pages/same.md"],
        "merge":["pages/profile.md"],"raw_to_outbox":["raw/local.txt"],"notes_to_outbox":1})
    );
    assert_eq!(result["status"]["enabled"], false);
    assert_eq!(member.rev("HEAD"), before);
    assert_eq!(owner.rev("HEAD"), owner_tip);
    assert_eq!(
        fs::read_to_string(member.wiki().join("pages/profile.md")).unwrap(),
        page("Different")
    );
    assert_eq!(git(&member.wiki(), &["for-each-ref", "refs/krill"]), "");
}

#[test]
fn join_preserves_everything() {
    let (mut owner, mut member) = pair();
    let owner_memory = "Owner's first line\nOwner's second line\n";
    let member_memory = "Keep both lines\nAnd this one\n";
    for (fixture, content) in [(&mut owner, owner_memory), (&mut member, member_memory)] {
        let _bot = fixture.client.call(
            "bots.bot_create",
            json!({
                "key":{"caller":{"terminal":0},"request_id":"helper"},"name":"helper",
                "role":"member","agent":"claude","env":[]
            }),
        );
        let memory = fixture.daemon.home.join("bots/helper/MEMORY.md");
        fs::write(&memory, content).unwrap();
        fixture.write("raw/same.txt", "Both have this source");
    }
    let _note = member.note("Keep this standalone note");
    member.write("pages/profile.md", &page("Member profile"));
    member.write("pages/unique.md", &page("Unique page"));
    member.write("raw/import.txt", "Old material");
    owner.save();
    let _owner_note = owner.note("Keep the curator's note");
    member.save();
    let mut before = hashes(&member.wiki(), "HEAD", &["pages", "raw"]);
    before.extend(hashes(&owner.wiki(), "HEAD", &["pages", "raw"]));
    let legacy = member.legacy();
    let host = member.host_ref();
    let owner_host = owner.host_ref();
    let joined = member.client.call(JOIN, json!({}));
    assert_eq!(joined["plan"]["raw_to_outbox"], json!(["raw/import.txt"]));
    let mut after = hashes(&owner.wiki(), "HEAD", &["pages", "raw"]);
    after.extend(hashes(&owner.wiki(), &legacy, &["pages", "raw"]));
    assert!(before.is_subset(&after));
    assert!(hashes(&member.wiki(), &legacy, &["raw"]).is_subset(&hashes(
        &owner.wiki(),
        "HEAD",
        &["raw"]
    )));
    let memory_at = format!("{host}:bots/helper/MEMORY.md");
    // The host ref reaches the curator in a follow-up exchange after the join.
    wait_for_within(Duration::from_secs(retry_after(None)) + TIMEOUT, || {
        krill_ide::git::sync::read_blob(&owner.wiki(), &host, "bots/helper/MEMORY.md", 1024)
            .unwrap()
            .is_some()
    });
    assert_eq!(git(&owner.wiki(), &["show", &memory_at]), member_memory);
    let owner_memory_at = format!("{owner_host}:bots/helper/MEMORY.md");
    assert_eq!(
        git(&member.wiki(), &["show", &owner_memory_at]),
        owner_memory
    );
    let pending = Store::open(&owner.daemon.paths.db())
        .unwrap()
        .tx(ledger::pending_material)
        .unwrap();
    for expected in ["Keep this standalone note", "Keep the curator's note"] {
        assert!(pending.notes.iter().any(|note| note.body == expected));
    }
    assert_eq!(
        owner.client.call("wiki.list", json!({}))["pages"][1]["path"],
        "pages/unique.md"
    );
}

fn hashes(repo: &Path, rev: &str, paths: &[&str]) -> BTreeSet<String> {
    let mut args = vec!["ls-tree", "-r", "--format=%(objectname)", rev, "--"];
    args.extend_from_slice(paths);
    git(repo, &args).lines().map(str::to_owned).collect()
}

#[test]
fn conflicting_pages_become_one_migration_batch() {
    let (mut owner, mut member) = pair();
    member.write("pages/profile.md", &page("Different"));
    member.write("pages/second.md", &page("Member second"));
    owner.write("pages/second.md", &page("Owner second"));
    owner.save();
    let _joined = member.client.call(JOIN, json!({}));
    let status = git(
        &owner.wiki(),
        &["ls-tree", "-r", "--name-only", "HEAD", ".krill/migrations"],
    );
    assert_eq!(status.lines().count(), 1, "{status}");
    let material = fs::read_to_string(owner.wiki().join(status.trim())).unwrap();
    assert!(material.contains("pages/profile.md") && material.contains("pages/second.md"));
    assert_eq!(
        fs::read_to_string(owner.wiki().join("pages/profile.md")).unwrap(),
        page("Profile").trim_end_matches("Profile\n")
    );
    verify_migration_review(&mut owner);
}

fn verify_migration_review(owner: &mut WikiHost) {
    let _bot = owner.client.call(
        "bots.bot_create",
        json!({
            "key":{"caller":{"terminal":0},"request_id":"secretary"},
            "name":"sec","role":"secretary","agent":"claude","env":[]
        }),
    );
    let mut store = Store::open(&owner.daemon.paths.db()).unwrap();
    let now = i64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis(),
    )
    .unwrap();
    let note = owner.note("A normal review was already submitted today.");
    let normal = owner.batch(now, note);
    store
        .write(|tx| {
            ledger::reject(tx, normal, now)?;
            krill_ai::bots::registry::set_home_terminal(tx, "sec", Some(99))
        })
        .unwrap();
    let changes: Vec<_> = ["pages/profile.md", "pages/second.md"].into_iter().map(|path| {
        let hash = krill_ai::wiki::apply::hash_file(&owner.wiki().join(path)).unwrap();
        json!({"path":path,"op":"update","base_hash":hash,"content":page("Merged facts"),"reason":"Combine both versions"})
    }).collect();
    let proposal = |request_id| {
        json!({"key":{"caller":{"terminal":99},"request_id":request_id},
        "batch":json!({"changes":changes}).to_string()})
    };
    let review = owner.client.call("wiki.propose", proposal("migration"));
    let review = review.get("batch").and_then(Value::as_i64).unwrap();
    let batch = store.tx(|tx| ledger::batch(tx, review)).unwrap();
    assert_eq!(batch.changes.len(), 2);
    assert!(batch.inbox_id.is_some());
    store.write(|tx| ledger::reject(tx, review, now)).unwrap();
    let error = owner
        .client
        .request("wiki.propose", proposal("duplicate"))
        .unwrap_err();
    assert_eq!(error.message, "wiki_batch_pending");
}

#[test]
fn join_log_line_in_shared_log() {
    let (owner, mut member) = pair();
    member.write("pages/unique.md", &page("Unique page"));
    let _joined = member.client.call(JOIN, json!({}));
    let log = git(&owner.wiki(), &["show", "HEAD:log.md"]);
    assert_eq!(log.matches("합류: 더한 페이지 1, 합칠 페이지 0").count(), 1);
}

#[test]
fn join_waits_for_curator_to_release_previous_exchange() {
    // Delay the first metadata read after the incoming migration bundle was removed.
    let hook = r#"#!/bin/sh
case "$*" in
    'rev-parse --verify --quiet --end-of-options refs/heads/main^{commit}')
        if [ ! -e "$KRILL_HOME/delayed-receipt" ] &&
            /usr/bin/grep -q '합류:' "$KRILL_WIKI_DIR/log.md" 2>/dev/null; then
            for bundle in "$KRILL_WIKI_DIR"/.git/krill-incoming/*.bundle; do
                if [ -f "$bundle" ]; then
                    PATH="$KRILL_TEST_MIGRATION_GIT_PATH" exec git "$@"
                fi
            done
            : > "$KRILL_HOME/delayed-receipt"
            /bin/sleep 6
        fi
        ;;
esac
PATH="$KRILL_TEST_MIGRATION_GIT_PATH" exec git "$@"
"#;
    let (owner, mut member) = pair_with_git_hook(Some(hook));
    member.write("pages/unique.md", &page("Unique page"));
    let result = member.client.request(JOIN, json!({}));
    assert!(owner.daemon.home.join("delayed-receipt").is_file());
    assert_eq!(result.unwrap()["status"]["enabled"], true);
}

#[test]
fn leave_stops_sync_and_keeps_files() {
    let (owner, mut member) = pair();
    let _joined = member.client.call(JOIN, json!({}));
    let before = member.rev("HEAD");
    let legacy = member.legacy();
    let archived = member.rev(&legacy);
    let result = member.client.call(LEAVE, json!({}));
    assert_eq!(result["enabled"], false);
    member.daemon.sigterm();
    member.daemon.wait();
    owner.write("pages/after.md", &page("After leaving"));
    owner.save();
    start(&mut member.daemon);
    member.client = WikiHost::connect(&mut member.daemon);
    assert_eq!(member.client.call(STATUS, json!({}))["enabled"], false);
    assert_eq!(member.rev("HEAD"), before);
    assert_eq!(member.rev(&legacy), archived);
    assert!(!member.wiki().join("pages/after.md").exists());
}

#[test]
fn share_commands_human_local_only() {
    let mut host = WikiHost::new("main", true);
    let terminal = host.daemon.run(&mut host.client, "read -r line");
    let _reported = host.client.call(
        krill_protocol::agent::AGENT_SESSION_REPORT,
        json!({"id": terminal, "session": {"agent": "claude", "session_id": "migration-test"}}),
    );
    for method in [INIT, JOIN, LEAVE] {
        let error = host
            .client
            .request(method, json!({"caller":{"terminal":terminal}}))
            .unwrap_err();
        assert_eq!(error.message, "wiki_forbidden");
    }
    let result: Value = host.client.call(STATUS, json!({}));
    assert_eq!(result["enabled"], false);
    let offer = host
        .client
        .call(krill_protocol::api::REMOTE_PAIR_OFFER, json!({}));
    let offer =
        krill_protocol::remote::PairOffer::parse(offer.get("uri").and_then(Value::as_str).unwrap())
            .unwrap();
    let device = krill_client::Client::pair(
        &offer,
        "phone",
        krill_protocol::remote::KeyPair::generate().unwrap(),
        Duration::from_secs(5),
    )
    .unwrap();
    let remote = krill_client::Client::connect_remote(&device.target).unwrap();
    for method in [INIT, JOIN, LEAVE] {
        assert!(matches!(
            remote.call::<_, Value>(method, &json!({})),
            Err(krill_client::ClientError::Rpc(error)) if error.message == "local_only"
        ));
    }
}
