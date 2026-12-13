//! Wiki service: caller rules, change batches, direct edits and git history.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use krill_ai::wiki::ledger::{self, MaterialStatus};
use krill_core::store::Store;
use krill_protocol::rpc::RpcError;
use serde_json::{Value, json};

use krill_protocol::hello::PROTOCOL;

use super::jobs::{bot_jobs, make_due, runs, store};
use super::{Launcher, PERSON, inbox_items, next_event, notify_call, unix_ms};
use crate::wait_for;
use crate::{Client, Daemon};

fn wiki_key(caller: u64, id: &str) -> Value {
    json!({"caller": {"terminal": caller}, "request_id": id})
}

/// Opens a connection that introduces itself with `client_kind`.
fn connect_as(daemon: &mut Daemon, kind: Option<&str>) -> Client {
    let mut client = daemon.connect();
    let hello = json!({"protocol": PROTOCOL, "build_id": "test-app", "methods": [],
        "client_kind": kind});
    let _hello = client.request("hello", hello).unwrap();
    client
}

/// Opens a connection that introduces itself as the desktop app, which may approve batches.
fn desktop(daemon: &mut Daemon) -> Client {
    connect_as(daemon, Some("desktop"))
}

#[test]
fn share_methods_report_unknown_until_implemented() {
    use krill_client::{Client as RpcClient, ClientError, ConnectOptions};
    use krill_protocol::api::Empty;

    let mut daemon = Daemon::stopped();
    daemon.start_configured("rpc-test", |command, home| {
        let _command = command
            .env("KRILL_BOTS_DIR", home.join("bots"))
            .env("KRILL_HOSTS_DIR", home.join("hosts"));
    });
    drop(daemon.connect());
    let mut options = ConnectOptions::new(
        daemon.paths.clone(),
        env!("CARGO_BIN_EXE_krill-daemon").into(),
    );
    options.autostart = false;
    let client = RpcClient::connect_as(&options, Some("desktop")).unwrap();
    let advertised = &client.hello().unwrap().methods;
    for method in ["wiki.list", "wiki.show", "wiki.search"] {
        assert!(advertised.iter().any(|name| name == method), "{method}");
    }
    for method in [
        "wiki.curator_show",
        "wiki.curator_handover",
        "wiki.curator_takeover",
        "wiki.share_status",
        "wiki.share_init",
        "wiki.share_join",
        "wiki.share_leave",
        "wiki.edit_resolve",
    ] {
        assert!(!advertised.iter().any(|name| name == method), "{method}");
        let error = client.call::<_, Value>(method, &Empty {}).unwrap_err();
        assert!(
            matches!(error, ClientError::Rpc(ref rpc) if
                rpc.code == -32601 && rpc.message == "method_not_found"),
            "{method}: {error}"
        );
    }
    drop(client);
    daemon.sigterm();
    daemon.wait();
}

fn root(fixture: &Launcher) -> PathBuf {
    fixture.daemon.home.join("wiki")
}

fn git(root: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(root)
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "{output:?}");
    String::from_utf8(output.stdout).unwrap()
}

fn shared_daemon() -> Daemon {
    use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
    use krill_ai::wiki::share::format::HostEntry;
    use krill_ai::wiki::share::names::host_id;
    use krill_core::remote::load_or_create_identity;
    use krill_protocol::paths::SessionPaths;

    let mut daemon = Daemon::stopped();
    "default".clone_into(&mut daemon.session);
    daemon.paths = SessionPaths::at(daemon.home.clone(), "default");
    fs::create_dir_all(daemon.paths.remote_dir()).unwrap();
    let key = load_or_create_identity(&daemon.paths.remote_identity())
        .unwrap()
        .public;
    let entry = |name: &str, key| HostEntry {
        id: host_id(&key),
        name: name.into(),
        public_key: URL_SAFE_NO_PAD.encode(key),
    };
    let hosts = vec![entry("Mac Book", key), entry("Mac Mini", [42; 32])];
    seed_shared_wiki(&daemon.home, &hosts);
    daemon.start_configured("rpc-test", |command, home| {
        let _command = command
            .env("KRILL_BOTS_DIR", home.join("bots"))
            .env("KRILL_HOSTS_DIR", home.join("hosts"));
    });
    daemon
}

fn seed_shared_wiki(home: &Path, hosts: &[krill_ai::wiki::share::format::HostEntry]) {
    use krill_ai::wiki::share::format::{CuratorFile, HostFile, HostsFile};

    let wiki = home.join("wiki");
    fs::create_dir_all(wiki.join(".krill")).unwrap();
    fs::create_dir_all(wiki.join("pages")).unwrap();
    fs::write(wiki.join("pages/guide.md"), "공유위키 공용 안내").unwrap();
    let curator = CuratorFile {
        host: hosts.first().unwrap().id.clone(),
        epoch: 1,
    };
    fs::write(wiki.join(".krill/curator.toml"), curator.render().unwrap()).unwrap();
    let roster = HostsFile {
        hosts: hosts.to_vec(),
    };
    fs::write(wiki.join(".krill/hosts.toml"), roster.render().unwrap()).unwrap();
    drop(git(&wiki, &["init", "-q", "-b", "main"]));
    drop(krill_ide::git::commit::commit_all(&wiki, "shared wiki fixture").unwrap());
    let base = git(&wiki, &["rev-parse", "HEAD"]);
    for (host, folder) in hosts.iter().zip(["mac-book", "mac-mini-2"]) {
        let root = home.join("hosts").join(folder);
        krill_ide::git::sync::worktree_add_detached(&wiki, &root, base.trim()).unwrap();
        let file = HostFile {
            id: host.id.clone(),
            name: host.name.clone(),
            addresses: vec![],
            krill_version: "fixture".into(),
        };
        fs::write(root.join("host.toml"), file.render().unwrap()).unwrap();
        fs::write(
            root.join("pages/guide.md"),
            format!("공유위키 {} 안내", host.name),
        )
        .unwrap();
        fs::write(root.join("index.md"), format!("Index for {}", host.name)).unwrap();
        let commit = krill_ide::git::commit::commit_all(&root, "host wiki fixture")
            .unwrap()
            .unwrap();
        krill_ide::git::sync::update_ref(
            &wiki,
            &format!("refs/krill/hosts/{}", host.id),
            &commit,
            None,
        )
        .unwrap();
    }
}

fn host_branch(name: &str) -> Value {
    json!({"kind": "host", "name": name})
}

fn with_shared_daemon(test: impl FnOnce(&mut Daemon)) {
    let mut daemon = shared_daemon();
    drop(daemon.connect());
    let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| test(&mut daemon)));
    daemon.sigterm();
    daemon.wait();
    if let Err(payload) = result {
        std::panic::resume_unwind(payload);
    }
}

#[test]
fn search_spans_shared_and_host_pages_with_branch_label() {
    with_shared_daemon(|daemon| {
        let mut client = daemon.client();
        for query in ["공유위키", "위키"] {
            let params = json!({"query": query, "limit": 100});
            let result: krill_protocol::wiki::SearchResult =
                serde_json::from_value(client.call("wiki.search", params)).unwrap();
            let mut branches = Vec::new();
            for hit in result.hits {
                assert_eq!(hit.path, "pages/guide.md");
                branches.push(match hit.branch {
                    krill_protocol::wiki::Branch::Shared => "shared".into(),
                    krill_protocol::wiki::Branch::Host { name } => name,
                });
            }
            branches.sort_unstable();
            assert_eq!(branches, ["Mac Book", "Mac Mini", "shared"]);
        }
        let limited = client.call("wiki.search", json!({"query": "공유위키", "limit": 1}));
        assert_eq!(limited["hits"].as_array().unwrap().len(), 1);
    });
}

#[test]
fn internal_and_bot_copies_not_indexed() {
    with_shared_daemon(|daemon| {
        let wiki = daemon.home.join("wiki");
        fs::create_dir_all(wiki.join("pages/.krill")).unwrap();
        fs::write(wiki.join("pages/.krill/notes.md"), "private-marker").unwrap();
        fs::write(wiki.join(".krill/notes.md"), "private-marker").unwrap();
        let host = daemon.home.join("hosts/mac-mini-2");
        fs::create_dir_all(host.join("bots/web")).unwrap();
        fs::write(host.join("bots/web/MEMORY.md"), "private-marker").unwrap();
        fs::write(host.join("pages/visible.md"), "private-marker").unwrap();
        let mut client = daemon.client();
        let result = client.call(
            "wiki.search",
            json!({"query": "private-marker", "limit": 100}),
        );
        let hits = result["hits"].as_array().unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0]["path"], "pages/visible.md");
        assert_eq!(hits[0]["branch"], host_branch("Mac Mini"));
    });
}

#[test]
fn show_with_host_branch_reads_host_worktree() {
    with_shared_daemon(|daemon| {
        let host = daemon.home.join("hosts/mac-mini-2");
        fs::write(host.join("pages/host-only.md"), "Host-only page").unwrap();
        let mut client = daemon.client();
        let branch = host_branch("Mac Mini");
        let shown = client.call(
            "wiki.show",
            json!({"path": "pages/guide.md", "hash_only": false, "branch": branch}),
        );
        assert_eq!(shown["content"], "공유위키 Mac Mini 안내");
        let listed = client.call("wiki.list", json!({"branch": branch}));
        assert_eq!(listed["pages"][1]["path"], "pages/host-only.md");
        let shown = client.call(
            "wiki.show",
            json!({"path": "index.md", "hash_only": false, "branch": branch}),
        );
        assert_eq!(shown["content"], "Index for Mac Mini");
    });
}

#[test]
fn worktree_identity_survives_a_roster_name_change() {
    use krill_ai::wiki::share::format::HostsFile;

    with_shared_daemon(|daemon| {
        let wiki = daemon.home.join("wiki");
        let path = wiki.join(".krill/hosts.toml");
        let mut roster = HostsFile::parse(&fs::read_to_string(&path).unwrap()).unwrap();
        let mini = roster
            .hosts
            .iter_mut()
            .find(|host| host.name == "Mac Mini")
            .unwrap();
        mini.name = "Renamed Mini".into();
        fs::write(&path, roster.render().unwrap()).unwrap();
        drop(krill_ide::git::commit::commit_all(&wiki, "rename a host").unwrap());
        let mut client = daemon.client();
        let shown = client.call(
            "wiki.show",
            json!({
                "path": "pages/guide.md", "hash_only": false, "branch": host_branch("Renamed Mini"),
            }),
        );
        assert_eq!(shown["content"], "공유위키 Mac Mini 안내");
    });
}

#[test]
fn search_only_uses_the_committed_roster_and_purges_removed_branches() {
    use krill_ai::wiki::share::format::HostsFile;

    with_shared_daemon(|daemon| {
        let wiki = daemon.home.join("wiki");
        let path = wiki.join(".krill/hosts.toml");
        let mut roster = HostsFile::parse(&fs::read_to_string(&path).unwrap()).unwrap();
        let mut client = daemon.client();
        let query = json!({"query": "Mac Mini 안내", "limit": 100});
        roster.hosts.truncate(1);
        fs::write(&path, roster.render().unwrap()).unwrap();
        let hits = client.call("wiki.search", query.clone());
        assert_eq!(hits["hits"].as_array().unwrap().len(), 1);
        drop(krill_ide::git::commit::commit_all(&wiki, "remove a host").unwrap());
        let hits = client.call("wiki.search", query);
        assert_eq!(hits["hits"], json!([]));
    });
}

#[test]
fn unknown_host_branch_rejected() {
    with_shared_daemon(|daemon| {
        let unregistered = daemon.home.join("hosts/unregistered");
        fs::create_dir(&unregistered).unwrap();
        let mut client = daemon.client();
        for name in ["unregistered", "mac-mini-2", "../wiki"] {
            let branch = host_branch(name);
            for (method, params) in [
                ("wiki.list", json!({"branch": branch})),
                (
                    "wiki.show",
                    json!({"path": "pages/guide.md", "hash_only": false, "branch": branch}),
                ),
            ] {
                let error = client.request(method, params).unwrap_err();
                assert_eq!(error.message, krill_protocol::errors::HOST_NOT_FOUND);
            }
        }
    });
}

fn instructions(daemon: &mut Daemon) -> String {
    let _bot = daemon.client().call(
        "bots.bot_create",
        json!({
            "key": wiki_key(PERSON, "wiki-instructions"), "name": "web", "role": "member",
            "agent": "claude", "env": [["PATH", "/usr/bin:/bin"]],
        }),
    );
    let bot = daemon.home.join("bots/web");
    let text = fs::read_to_string(bot.join("CLAUDE.md")).unwrap();
    assert_eq!(text, fs::read_to_string(bot.join("AGENTS.md")).unwrap());
    text
}

#[test]
fn wiki_section_points_to_shared_and_own_host_index() {
    with_shared_daemon(|daemon| {
        let text = instructions(daemon);
        let shared = daemon.home.join("wiki/index.md");
        let local = daemon
            .home
            .join("hosts/mac-book/index.md")
            .canonicalize()
            .unwrap();
        for path in [shared, local] {
            assert!(text.contains(&format!("`{}`", path.display())), "{text}");
        }
        assert!(text.contains("krill wiki note --host"), "{text}");
        assert!(!text.contains("hosts/mac-mini-2/index.md"), "{text}");
    });
}

#[test]
fn instructions_forbid_reading_other_bots_copies_and_internal() {
    with_shared_daemon(|daemon| {
        let text = instructions(daemon);
        assert!(
            text.contains("Never read `.krill/` or another bot's memory copies under `bots/`."),
            "{text}"
        );
    });
}

fn commit_count(root: &Path) -> u32 {
    git(root, &["rev-list", "--count", "HEAD"])
        .trim()
        .parse()
        .unwrap()
}

fn subjects(root: &Path, count: usize) -> Vec<String> {
    git(root, &["log", &format!("-{count}"), "--format=%s"])
        .lines()
        .map(str::to_owned)
        .collect()
}

fn note(client: &mut Client, caller: u64, id: &str, body: &str) -> Result<Value, RpcError> {
    client.request(
        "wiki.note",
        json!({"key": wiki_key(caller, id), "body": body}),
    )
}

fn note_id(client: &mut Client, id: &str, body: &str) -> i64 {
    let noted = note(client, 0, id, body).unwrap();
    noted
        .get("id")
        .and_then(Value::as_str)
        .unwrap()
        .parse()
        .unwrap()
}

fn propose(client: &mut Client, caller: u64, id: &str, changes: &Value) -> Result<Value, RpcError> {
    client.request(
        "wiki.propose",
        json!({"key": wiki_key(caller, id),
            "batch": json!({"changes": changes}).to_string()}),
    )
}

fn apply(client: &mut Client, caller: u64, id: &str, batch: i64) -> Result<Value, RpcError> {
    client.request(
        "wiki.batch_apply",
        json!({"key": wiki_key(caller, id), "id": batch, "exclude": []}),
    )
}

fn create_change(path: &str, content: &str, notes: &[i64]) -> Value {
    json!({"path": path, "op": "create", "base_hash": null, "content": content,
        "reason": "new fact", "notes": notes, "raw": []})
}

fn page(title: &str, summary: &str, body: &str) -> String {
    format!("+++\ntitle = \"{title}\"\nsummary = \"{summary}\"\n+++\n{body}\n")
}

fn hash(client: &mut Client, path: &str) -> Value {
    let shown = client.call("wiki.show", json!({"path": path, "hash_only": true}));
    shown.get("hash").cloned().unwrap()
}

/// A daemon with a secretary whose Home Chat is open; returns the Home Chat terminal.
fn with_secretary() -> (Launcher, u64) {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let (terminal, _input) = fixture.agent_terminal("sec");
    assert_eq!(fixture.open("sec"), terminal);
    (fixture, terminal)
}

fn material_status(fixture: &Launcher, id: i64) -> MaterialStatus {
    let mut store = Store::open(&fixture.daemon.paths.db()).unwrap();
    store.tx(|tx| ledger::note_status(tx, id)).unwrap()
}

#[test]
fn first_use_creates_profile_and_repo() {
    let mut fixture = Launcher::start();
    let root = root(&fixture);
    assert!(!root.exists());
    let listed = fixture.client.call("wiki.list", json!({}));
    assert_eq!(
        listed["pages"],
        json!([{"path": "pages/profile.md", "title": "Profile", "summary": ""}])
    );
    assert!(root.join(".git").is_dir() && root.join("raw").is_dir());
    assert!(
        fs::read_to_string(root.join("index.md"))
            .unwrap()
            .contains("- [Profile](pages/profile.md)")
    );
    assert_eq!(commit_count(&root), 1);
    assert_eq!(git(&root, &["status", "--porcelain"]), "");
    // A second use finds everything in place and commits nothing.
    let _again = fixture.client.call("wiki.list", json!({}));
    assert_eq!(commit_count(&root), 1);
}

#[test]
fn agent_terminal_cannot_apply() {
    let (mut fixture, sec) = with_secretary();
    let note = note_id(&mut fixture.client, "n", "fact");
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    let batch = propose(&mut fixture.client, sec, "p", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    let (other, _input) = fixture.agent_terminal("other");
    for caller in [sec, other] {
        let error = apply(
            &mut desktop(&mut fixture.daemon),
            caller,
            &format!("a{caller}"),
            batch,
        )
        .unwrap_err();
        assert_eq!(error.message, "wiki_forbidden");
        let error = desktop(&mut fixture.daemon)
            .request(
                "wiki.batch_reject",
                json!({"key": wiki_key(caller, &format!("r{caller}")), "id": batch}),
            )
            .unwrap_err();
        assert_eq!(error.message, "wiki_forbidden");
    }
    assert!(!root(&fixture).join("pages/a.md").exists());
    let shown = fixture.client.call("wiki.batch_show", json!({"id": batch}));
    assert_eq!(shown["status"], "pending");
}

#[test]
fn other_agent_cannot_note() {
    let mut fixture = Launcher::start();
    let (other, _input) = fixture.agent_terminal("other");
    let error = note(&mut fixture.client, other, "n1", "x").unwrap_err();
    assert_eq!(error.message, "wiki_forbidden");
    let error = fixture
        .client
        .request(
            "wiki.add",
            json!({"key": wiki_key(other, "a1"), "kind": "text", "name": "memo",
                "content_b64": null, "url": null, "text": "x"}),
        )
        .unwrap_err();
    assert_eq!(error.message, "wiki_forbidden");
    // A shell the daemon knows no agent in is the person; an unknown terminal is not.
    let shell = fixture
        .daemon
        .run(&mut fixture.client, "cat")
        .as_u64()
        .unwrap();
    assert!(note(&mut fixture.client, shell, "n2", "x").is_ok());
    let unknown = note(&mut fixture.client, PERSON, "n4", "x").unwrap_err();
    assert_eq!(unknown.message, "wiki_forbidden");
    let empty = note(&mut fixture.client, 0, "n3", "  ").unwrap_err();
    assert_eq!(empty.message, "wiki_note_empty");
    let long = "a".repeat(krill_protocol::wiki::MAX_NOTE_BYTES + 1);
    let large = note(&mut fixture.client, 0, "n5", &long).unwrap_err();
    assert_eq!(large.message, "wiki_too_large");
}

#[test]
fn member_bot_cannot_propose() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (web, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), web);
    let note = note_id(&mut fixture.client, "n", "fact");
    // A member bot may still leave notes.
    assert!(note_id_from(&mut fixture.client, web) > note);
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    for caller in [web, PERSON, 0] {
        let error =
            propose(&mut fixture.client, caller, &format!("p{caller}"), &changes).unwrap_err();
        assert_eq!(error.message, "wiki_forbidden");
    }
}

fn note_id_from(client: &mut Client, caller: u64) -> i64 {
    let noted = note(client, caller, "bot-note", "from bot").unwrap();
    noted
        .get("id")
        .and_then(Value::as_str)
        .unwrap()
        .parse()
        .unwrap()
}

#[test]
fn propose_apply_commits_once() {
    let (mut fixture, sec) = with_secretary();
    let root = root(&fixture);
    let events = super::super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let note = note_id(&mut fixture.client, "n", "맥미니에서 데몬을 돌린다");
    let content = page("Mac mini", "Home server", "맥미니에서 krill 데몬을 돌린다.");
    let changes = json!([create_change("pages/topics/mac.md", &content, &[note])]);
    let proposed = propose(&mut fixture.client, sec, "p", &changes).unwrap();
    let batch = proposed["batch"].as_i64().unwrap();
    assert_eq!(proposed["changes"], 1);
    assert_eq!(
        next_event(&mut fixture.client, events, "wiki"),
        json!({"type": "wiki", "kind": "batch_ready", "batch": batch})
    );
    assert_batch_item(&mut fixture.client);
    assert_create_diff(&mut fixture.client, batch);

    let before = commit_count(&root);
    let applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(applied["status"], "applied");
    assert_eq!(
        (applied["applied"].clone(), applied["conflict"].clone()),
        (json!(1), json!(0))
    );
    assert_eq!(commit_count(&root), before + 1);
    assert_eq!(subjects(&root, 1), [format!("위키 묶음 #{batch}")]);
    assert_eq!(
        applied["commit"],
        json!(git(&root, &["rev-parse", "HEAD"]).trim())
    );
    assert_eq!(
        next_event(&mut fixture.client, events, "wiki"),
        json!({"type": "wiki", "kind": "applied", "batch": batch})
    );
    assert_applied_files(&root, batch);
    assert_eq!(material_status(&fixture, note), MaterialStatus::Used);
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());

    // The same request replays its result; a new one finds the batch closed.
    assert_eq!(
        apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap(),
        applied
    );
    let closed = apply(&mut desktop(&mut fixture.daemon), 0, "a2", batch).unwrap_err();
    assert_eq!(closed.message, "wiki_batch_closed");
    assert_eq!(commit_count(&root), before + 1);
    assert_search(&mut fixture.client);
}

fn assert_batch_item(client: &mut Client) {
    let items = inbox_items(client, false);
    assert_eq!(items.len(), 1);
    let item = items.first().unwrap();
    assert_eq!(item.get("kind"), Some(&json!("wiki_batch")));
    assert_eq!(item.get("title"), Some(&json!("위키 변경 1건")));
    // Proposed from the Home Chat, not from a job run.
    assert_eq!(item.get("job_id"), Some(&Value::Null));
}

fn assert_create_diff(client: &mut Client, batch: i64) {
    let shown = client.call("wiki.batch_show", json!({"id": batch}));
    let change = shown.pointer("/changes/0").unwrap();
    assert_eq!(change.get("op"), Some(&json!("create")));
    assert_eq!(change.get("decision"), Some(&json!("pending")));
    let diff = change.get("diff").and_then(Value::as_str).unwrap();
    assert!(diff.contains("+++ b/pages/topics/mac.md") && diff.contains("+title = \"Mac mini\""));
}

fn assert_search(client: &mut Client) {
    let hits = client.call("wiki.search", json!({"query": "맥미니", "limit": 5}));
    assert_eq!(
        hits.pointer("/hits/0/path"),
        Some(&json!("pages/topics/mac.md"))
    );
    let two = client.call("wiki.search", json!({"query": "데몬", "limit": 5}));
    assert_eq!(two.pointer("/hits/0/title"), Some(&json!("Mac mini")));
}

fn assert_applied_files(root: &Path, batch: i64) {
    let index = fs::read_to_string(root.join("index.md")).unwrap();
    assert!(index.contains("- [Mac mini](pages/topics/mac.md) — Home server"));
    let log = fs::read_to_string(root.join("log.md")).unwrap();
    assert!(
        log.contains(&format!("batch #{batch} · 적용 1, 제외 0, 충돌 0")),
        "{log}"
    );
}

#[test]
fn direct_edit_committed_before_apply() {
    let (mut fixture, sec) = with_secretary();
    let root = root(&fixture);
    let note = note_id(&mut fixture.client, "n", "fact");
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    let batch = propose(&mut fixture.client, sec, "p", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    fs::write(
        root.join("pages/profile.md"),
        page("Profile", "Me", "edited by hand"),
    )
    .unwrap();
    let _applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(
        subjects(&root, 2),
        [format!("위키 묶음 #{batch}"), "직접 편집".to_owned()]
    );
    let log = fs::read_to_string(root.join("log.md")).unwrap();
    assert!(log.contains("· 직접 편집\n- pages/profile.md\n"), "{log}");
    assert!(
        fs::read_to_string(root.join("index.md"))
            .unwrap()
            .contains("- [Profile](pages/profile.md) — Me")
    );
    assert_eq!(git(&root, &["status", "--porcelain"]), "");
}

#[test]
fn conflict_creates_inbox_item() {
    let (mut fixture, sec) = with_secretary();
    let root = root(&fixture);
    let kept = note_id(&mut fixture.client, "n1", "kept");
    let clash = note_id(&mut fixture.client, "n2", "clash");
    let base = hash(&mut fixture.client, "pages/profile.md");
    let changes = json!([
        create_change("pages/a.md", "a", &[kept]),
        {"path": "pages/profile.md", "op": "update", "base_hash": base,
            "content": "new profile", "reason": "update", "notes": [clash], "raw": []},
    ]);
    let batch = propose(&mut fixture.client, sec, "p", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    fs::write(root.join("pages/profile.md"), "edited meanwhile").unwrap();
    let applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(applied["status"], "partial");
    assert_eq!(
        (applied["applied"].clone(), applied["conflict"].clone()),
        (json!(1), json!(1))
    );
    assert_eq!(
        fs::read_to_string(root.join("pages/profile.md")).unwrap(),
        "edited meanwhile"
    );
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1, "{items:?}");
    assert_eq!(items[0]["kind"], "wiki_conflict");
    assert!(
        items[0]["body"]
            .as_str()
            .unwrap()
            .contains("pages/profile.md")
    );
    assert_eq!(material_status(&fixture, kept), MaterialStatus::Used);
    assert_eq!(material_status(&fixture, clash), MaterialStatus::Pending);
    let shown = fixture.client.call("wiki.batch_show", json!({"id": batch}));
    assert_eq!(shown["changes"][1]["decision"], "conflict");
    // A conflict notice is dismissed with `inbox done`.
    let conflict = items[0]["id"].as_i64().unwrap();
    let done = inbox_done(&mut fixture.client, "d", conflict).unwrap();
    assert!(done["item"]["done_at"].is_number());
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
}

fn propose_file(
    client: &mut Client,
    caller: u64,
    id: &str,
    file: &Value,
) -> Result<Value, RpcError> {
    client.request(
        "wiki.propose",
        json!({"key": wiki_key(caller, id), "batch": file.to_string()}),
    )
}

#[test]
fn dismissed_notes_are_shown_and_dropped_on_apply() {
    let (mut fixture, sec) = with_secretary();
    let noise = note_id(&mut fixture.client, "n", "ok, thanks\nsecond line");
    let proposed =
        propose_file(&mut fixture.client, sec, "p", &json!({"dismiss": [noise]})).unwrap();
    assert_eq!(
        (proposed["changes"].as_u64(), proposed["dismissed"].as_u64()),
        (Some(0), Some(1))
    );
    let batch = proposed["batch"].as_i64().unwrap();
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items[0]["title"], "위키 변경 0건, 버릴 노트 1건");
    let shown = fixture.client.call("wiki.batch_show", json!({"id": batch}));
    assert_eq!(
        shown["dismiss"],
        json!([{"kind": "note", "id": noise, "first_line": "ok, thanks"}])
    );
    let applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(applied["status"], "applied");
    assert_eq!(applied["dismissed"], 1);
    assert_eq!(material_status(&fixture, noise), MaterialStatus::Dropped);
    let log = fs::read_to_string(root(&fixture).join("log.md")).unwrap();
    assert!(
        log.contains(&format!("- 버림 note:{noise}: ok, thanks")),
        "{log}"
    );
}

#[test]
fn rejected_batch_returns_dismissed_notes() {
    let (mut fixture, sec) = with_secretary();
    let fact = note_id(&mut fixture.client, "n1", "fact");
    let noise = note_id(&mut fixture.client, "n2", "ok");
    let file = json!({"changes": [create_change("pages/a.md", "a", &[fact])],
        "dismiss": [noise]});
    let batch = propose_file(&mut fixture.client, sec, "p", &file).unwrap()["batch"]
        .as_i64()
        .unwrap();
    let _rejected = desktop(&mut fixture.daemon).call(
        "wiki.batch_reject",
        json!({"key": wiki_key(0, "r"), "id": batch}),
    );
    assert_eq!(material_status(&fixture, fact), MaterialStatus::Dropped);
    assert_eq!(material_status(&fixture, noise), MaterialStatus::Pending);
    // The returned note can be proposed again; the dropped one cannot.
    let again = propose_file(&mut fixture.client, sec, "p2", &json!({"dismiss": [noise]}));
    assert!(again.is_ok(), "{again:?}");
    let both = json!({"changes": [create_change("pages/b.md", "b", &[noise])],
        "dismiss": [noise]});
    let _reject = desktop(&mut fixture.daemon).call(
        "wiki.batch_reject",
        json!({"key": wiki_key(0, "r2"), "id": again.unwrap()["batch"]}),
    );
    let error = propose_file(&mut fixture.client, sec, "p3", &both).unwrap_err();
    assert_eq!(error.message, "wiki_source_invalid");
}

#[test]
fn reject_closes_batch_and_inbox_item() {
    let (mut fixture, sec) = with_secretary();
    let note = note_id(&mut fixture.client, "n", "fact");
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    let batch = propose(&mut fixture.client, sec, "p", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    let again = propose(&mut fixture.client, sec, "p2", &changes).unwrap_err();
    assert_eq!(again.message, "wiki_batch_pending");
    let events = super::super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let _rejected = desktop(&mut fixture.daemon).call(
        "wiki.batch_reject",
        json!({"key": wiki_key(0, "r"), "id": batch}),
    );
    assert_eq!(
        next_event(&mut fixture.client, events, "wiki"),
        json!({"type": "wiki", "kind": "rejected", "batch": batch})
    );
    let closed = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap_err();
    assert_eq!(closed.message, "wiki_batch_closed");
    assert_eq!(material_status(&fixture, note), MaterialStatus::Dropped);
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
    assert!(!root(&fixture).join("pages/a.md").exists());
    let error = propose(&mut fixture.client, sec, "p3", &changes).unwrap_err();
    assert_eq!(error.message, "wiki_source_invalid");
}

fn inbox_done(client: &mut Client, id: &str, item: i64) -> Result<Value, RpcError> {
    client.request(
        "bots.inbox_done",
        json!({"key": wiki_key(0, id), "id": item}),
    )
}

#[test]
fn inbox_list_carries_wiki_batch() {
    let (mut fixture, sec) = with_secretary();
    let rejected = pending_batch(&mut fixture, sec);
    let rejected_item = inbox_items(&mut fixture.client, false)[0]["id"]
        .as_i64()
        .unwrap();
    let _rejected = desktop(&mut fixture.daemon).call(
        "wiki.batch_reject",
        json!({"key": wiki_key(0, "reject"), "id": rejected}),
    );
    let notice = notify_call(&mut fixture.client, sec, "notify").unwrap();
    let note = note_id(&mut fixture.client, "second-note", "another fact");
    let changes = json!([create_change("pages/b.md", "b", &[note])]);
    let pending = propose(&mut fixture.client, sec, "second-proposal", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();

    let items = inbox_items(&mut fixture.client, true);
    assert_eq!(items.len(), 3);
    let batches: Vec<_> = items
        .iter()
        .filter(|item| item["kind"] == "wiki_batch")
        .collect();
    assert_eq!(batches.len(), 2);
    for item in batches {
        let id = item["id"].as_i64().unwrap();
        let expected = if id == rejected_item {
            rejected
        } else {
            pending
        };
        assert_eq!(item["wiki_batch"], expected);
        let shown = fixture.client.call(
            "bots.inbox_show",
            json!({"key": wiki_key(0, "show"), "id": id}),
        );
        assert_eq!(shown["item"]["wiki_batch"], expected);
    }
    let notice_item = items
        .iter()
        .find(|item| item["id"] == notice["item"]["id"])
        .unwrap();
    assert_eq!(notice_item["kind"], "notify");
    assert!(notice_item.get("wiki_batch").is_none());

    let done = inbox_done(&mut fixture.client, "done", rejected_item).unwrap();
    assert_eq!(done["item"]["wiki_batch"], rejected);
}

#[test]
fn inbox_done_refuses_pending_batch_item() {
    let (mut fixture, sec) = with_secretary();
    let batch = pending_batch(&mut fixture, sec);
    let items = inbox_items(&mut fixture.client, false);
    let item = items[0]["id"].as_i64().unwrap();
    assert_eq!(items[0]["kind"], "wiki_batch");

    let shown = fixture.client.call(
        "bots.inbox_show",
        json!({"key": wiki_key(0, "s"), "id": item}),
    );
    let next = shown["next"].as_str().unwrap();
    assert!(
        next.contains(&format!("krill wiki batch show {batch}")),
        "{next}"
    );
    assert!(!next.contains("krill inbox done"), "{next}");

    let error = inbox_done(&mut fixture.client, "d1", item).unwrap_err();
    assert_eq!(error.message, "wiki_batch_pending");
    let detail = error.data.as_ref().and_then(|data| data["detail"].as_str());
    assert!(
        detail.is_some_and(|detail| detail.contains("앱이나 기기에서 적용하거나 거절하세요")),
        "{error:?}"
    );
    assert_eq!(inbox_items(&mut fixture.client, false).len(), 1);
    assert_eq!(batch_status(&mut fixture.client, batch), "pending");

    // Once the batch is closed the item may be dismissed as before.
    let _rejected = desktop(&mut fixture.daemon).call(
        "wiki.batch_reject",
        json!({"key": wiki_key(0, "r"), "id": batch}),
    );
    let done = inbox_done(&mut fixture.client, "d2", item).unwrap();
    assert!(done["item"]["done_at"].is_number());
    let shown = fixture.client.call(
        "bots.inbox_show",
        json!({"key": wiki_key(0, "s"), "id": item}),
    );
    let next = shown["next"].as_str().unwrap();
    assert!(
        next.contains(&format!("krill wiki batch show {batch}")),
        "{next}"
    );
}

#[test]
fn add_stores_raw_sources() {
    let mut fixture = Launcher::start();
    let root = root(&fixture);
    let add = |kind: &str, name: &str, field: &str, value: &str| {
        let mut params = json!({"key": wiki_key(0, &format!("add-{kind}")), "kind": kind,
            "name": name, "content_b64": null, "url": null, "text": null});
        params[field] = json!(value);
        params
    };
    let file = fixture.client.call(
        "wiki.add",
        add("file", "my notes?.txt", "content_b64", "aGVsbG8="),
    );
    let path = file["path"].as_str().unwrap();
    let id = file["id"].as_str().unwrap();
    assert!(
        path.starts_with("raw/") && path.ends_with(&format!("/{id}-my_notes_.txt")),
        "{path}"
    );
    assert_eq!(fs::read_to_string(root.join(path)).unwrap(), "hello");
    let url = fixture.client.call(
        "wiki.add",
        add("url", "link", "url", "https://example.com/a"),
    );
    let url_path = url["path"].as_str().unwrap();
    assert!(url_path.ends_with("-link.md"));
    assert_eq!(
        fs::read_to_string(root.join(url_path)).unwrap(),
        "url = \"https://example.com/a\"\n"
    );
    let text = fixture.client.call(
        "wiki.add",
        add("text", "memo", "text", "나는 맥미니를 쓴다"),
    );
    assert!(text["path"].as_str().unwrap().ends_with("-memo.md"));
    // Stored sources are committed and leave the working tree clean.
    assert_eq!(git(&root, &["status", "--porcelain"]), "");
}

fn status(root: &Path) -> String {
    git(root, &["status", "--porcelain"])
}

fn batch_status(client: &mut Client, batch: i64) -> Value {
    let shown = client.call("wiki.batch_show", json!({"id": batch}));
    shown.get("status").cloned().unwrap()
}

#[test]
fn failed_commit_restores_tree_and_keeps_batch_pending() {
    let (mut fixture, sec) = with_secretary();
    let root = root(&fixture);
    let note = note_id(&mut fixture.client, "n", "fact");
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    let batch = propose(&mut fixture.client, sec, "p", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    let index = fs::read_to_string(root.join("index.md")).unwrap();
    let before = commit_count(&root);
    // Another Git process holding the index makes the batch commit fail.
    fs::write(root.join(".git/index.lock"), "").unwrap();
    let error = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap_err();
    assert_eq!(error.message, "git_failed", "{error:?}");
    fs::remove_file(root.join(".git/index.lock")).unwrap();
    assert!(!root.join("pages/a.md").exists());
    assert!(!root.join("log.md").exists());
    assert_eq!(fs::read_to_string(root.join("index.md")).unwrap(), index);
    assert_eq!(status(&root), "");
    assert_eq!(batch_status(&mut fixture.client, batch), "pending");
    assert_eq!(material_status(&fixture, note), MaterialStatus::Pending);
    // The same request succeeds once Git is free again.
    let applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(applied["status"], "applied");
    assert_eq!(commit_count(&root), before + 1);
}

#[test]
fn failed_write_restores_tree_and_keeps_batch_pending() {
    let (mut fixture, sec) = with_secretary();
    let root = root(&fixture);
    let note = note_id(&mut fixture.client, "n", "fact");
    let changes = json!([
        create_change("pages/a.md", "a", &[note]),
        create_change("pages/b.md", "b", &[note]),
    ]);
    let batch = propose(&mut fixture.client, sec, "p", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    // A folder where the second page should go fails the apply after the first page is written.
    fs::create_dir_all(root.join("pages/b.md")).unwrap();
    let before = commit_count(&root);
    let error = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap_err();
    assert_eq!(error.message, "wiki_io", "{error:?}");
    assert!(!root.join("pages/a.md").exists());
    assert!(!root.join("log.md").exists());
    assert_eq!(status(&root), "");
    assert_eq!(commit_count(&root), before);
    assert_eq!(batch_status(&mut fixture.client, batch), "pending");
}

#[test]
fn reused_request_id_conflicts_before_writing() {
    let (mut fixture, sec) = with_secretary();
    let root = root(&fixture);
    let first = note_id(&mut fixture.client, "n1", "one");
    let changes = json!([create_change("pages/a.md", "a", &[first])]);
    let batch = propose(&mut fixture.client, sec, "p1", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    let applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(
        apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap(),
        applied
    );
    let second = note_id(&mut fixture.client, "n2", "two");
    let changes = json!([create_change("pages/b.md", "b", &[second])]);
    let next = propose(&mut fixture.client, sec, "p2", &changes).unwrap()["batch"]
        .as_i64()
        .unwrap();
    let before = commit_count(&root);
    let error = apply(&mut desktop(&mut fixture.daemon), 0, "a", next).unwrap_err();
    assert_eq!(error.message, "request_conflict");
    assert!(!root.join("pages/b.md").exists());
    assert_eq!(commit_count(&root), before);
    assert_eq!(batch_status(&mut fixture.client, next), "pending");
}

#[test]
fn job_session_counts_as_bot() {
    let (mut fixture, _sec) = with_secretary();
    let created = fixture.client.call(
        "bots.job_create",
        json!({"key": wiki_key(0, "job"), "bot": "sec", "name": "curate",
            "schedule": "every 60m", "prompt": "curate", "cwd": null, "catch_up": true,
            "notify": "never"}),
    );
    let job = created.pointer("/job/id").and_then(Value::as_i64).unwrap();
    let (terminal, _input) = fixture.agent_terminal("job");
    Store::open(&fixture.daemon.paths.db())
        .unwrap()
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status, terminal)
                 VALUES (?1, 0, 'running', ?2)",
                (job, i64::try_from(terminal).unwrap()),
            )?;
            Ok(())
        })
        .unwrap();
    // As the secretary's job session the terminal may propose, which no other agent may.
    let note = note_id_from(&mut fixture.client, terminal);
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    assert!(propose(&mut fixture.client, terminal, "p", &changes).is_ok());
    // The batch's Inbox item names the job whose run proposed it.
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items[0]["kind"], "wiki_batch");
    assert_eq!(items[0]["job_id"], job);
    let error = apply(&mut desktop(&mut fixture.daemon), terminal, "a", 1).unwrap_err();
    assert_eq!(error.message, "wiki_forbidden");
}

#[test]
fn show_refuses_symlinked_files() {
    let mut fixture = Launcher::start();
    let root = root(&fixture);
    let _listed = fixture.client.call("wiki.list", json!({}));
    let outside = fixture.daemon.home.join("secret.md");
    fs::write(&outside, "secret").unwrap();
    std::os::unix::fs::symlink(&outside, root.join("pages/x.md")).unwrap();
    fs::remove_file(root.join("index.md")).unwrap();
    std::os::unix::fs::symlink(&outside, root.join("index.md")).unwrap();
    for path in ["pages/x.md", "index.md"] {
        for hash_only in [false, true] {
            let error = fixture
                .client
                .request("wiki.show", json!({"path": path, "hash_only": hash_only}))
                .unwrap_err();
            assert_eq!(error.message, "wiki_path_invalid", "{path}");
        }
    }
    let shown = fixture.client.call(
        "wiki.show",
        json!({"path": "pages/profile.md", "hash_only": false}),
    );
    assert!(shown["content"].as_str().unwrap().contains("Profile"));
}

fn pending_batch(fixture: &mut Launcher, sec: u64) -> i64 {
    let note = note_id(&mut fixture.client, "n", "fact");
    let changes = json!([create_change("pages/a.md", "a", &[note])]);
    let proposed = propose(&mut fixture.client, sec, "p", &changes).unwrap();
    proposed.get("batch").and_then(Value::as_i64).unwrap()
}

#[test]
fn cli_connection_cannot_decide() {
    let (mut fixture, sec) = with_secretary();
    let batch = pending_batch(&mut fixture, sec);
    let mut cli = connect_as(&mut fixture.daemon, Some("cli"));
    for client in [&mut fixture.client, &mut cli] {
        let error = apply(client, 0, "a", batch).unwrap_err();
        assert_eq!(error.message, "wiki_forbidden");
        let error = client
            .request(
                "wiki.batch_reject",
                json!({"key": wiki_key(0, "r"), "id": batch}),
            )
            .unwrap_err();
        assert_eq!(error.message, "wiki_forbidden");
    }
    // The CLI may still look at the batch.
    assert_eq!(batch_status(&mut cli, batch), "pending");
    assert!(!root(&fixture).join("pages/a.md").exists());
    let applied = apply(&mut desktop(&mut fixture.daemon), 0, "a", batch).unwrap();
    assert_eq!(applied["status"], "applied");
}

#[test]
fn unknown_or_session_terminal_cannot_decide() {
    let (mut fixture, sec) = with_secretary();
    let batch = pending_batch(&mut fixture, sec);
    let mut app = desktop(&mut fixture.daemon);
    let error = apply(&mut app, PERSON, "a1", batch).unwrap_err();
    assert_eq!(error.message, "wiki_forbidden");
    // A plain shell becomes an agent terminal once its hook reports a session.
    let shell = fixture.daemon.run(&mut fixture.client, "cat");
    let _reported = fixture.client.call(
        "agent.session.report",
        json!({"id": shell, "session": {"agent": "claude", "session_id": "s1"}}),
    );
    let error = apply(&mut app, shell.as_u64().unwrap(), "a2", batch).unwrap_err();
    assert_eq!(error.message, "wiki_forbidden");
    assert_eq!(batch_status(&mut app, batch), "pending");
}

/// Returns the id of the secretary's `wiki-curate` job.
fn curate_job(fixture: &mut Launcher) -> i64 {
    bot_jobs(fixture, "sec")
        .into_iter()
        .find_map(|(name, id)| (name == "wiki-curate").then_some(id))
        .unwrap()
}

/// Makes the curate job due and waits until its newest run is no longer running.
fn run_curate(fixture: &mut Launcher, job: i64, runs_before: usize) -> (String, Option<String>) {
    make_due(fixture, job, unix_ms() - 1000);
    wait_for(|| {
        let listed = runs(fixture, job);
        listed.len() == runs_before + 1 && listed.first().is_some_and(|run| run.0 != "running")
    });
    let (status, _terminal, summary) = runs(fixture, job).remove(0);
    (status, summary)
}

#[test]
fn secretary_gets_curate_job() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let job = curate_job(&mut fixture);
    let shown = fixture
        .client
        .call("bots.job_show", json!({"key": wiki_key(0, "s"), "id": job}));
    assert_eq!(shown["job"]["schedule_text"], "0 21 * * *");
    assert_eq!(shown["job"]["notify"], "on_failure");
    assert!(
        shown["job"]["prompt"]
            .as_str()
            .unwrap()
            .contains("wiki-curate.md")
    );
    // Every bot's instructions carry the wiki rules; only the secretary gets curation rules.
    fixture.create("web", "member");
    let bots = fixture.daemon.home.join("bots");
    let secretary = fs::read_to_string(bots.join("sec/CLAUDE.md")).unwrap();
    let member = fs::read_to_string(bots.join("web/CLAUDE.md")).unwrap();
    let wiki = root(&fixture);
    for text in [&secretary, &member] {
        assert!(text.contains("## Wiki"), "{text}");
        assert!(text.contains("krill wiki note"), "{text}");
        assert!(text.contains(&wiki.join("index.md").display().to_string()));
    }
    assert!(secretary.contains("## Wiki curation"));
    assert!(!member.contains("## Wiki curation"));
}

/// Removes the secretary's curate job, as the user may do.
fn remove_curate_job(fixture: &mut Launcher) {
    let job = curate_job(fixture);
    store(fixture)
        .write(|tx| {
            let _rows = tx.execute("DELETE FROM jobs WHERE id = ?1", [job])?;
            Ok(())
        })
        .unwrap();
}

/// Makes the database look like one from before the wiki: no mark that the curate job was
/// ever given.
fn forget_curate_seeding(fixture: &Launcher) {
    store(fixture)
        .write(|tx| {
            let _rows = tx.execute("DELETE FROM kv WHERE key = 'wiki.curate_job_seeded'", [])?;
            Ok(())
        })
        .unwrap();
}

fn job_names(fixture: &mut Launcher) -> Vec<String> {
    bot_jobs(fixture, "sec")
        .into_iter()
        .map(|(name, _)| name)
        .collect()
}

#[test]
fn startup_adds_missing_curate_job() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    // A secretary made before the wiki existed has no curate job and no mark.
    remove_curate_job(&mut fixture);
    forget_curate_seeding(&fixture);
    assert_eq!(bot_jobs(&mut fixture, "sec").len(), 2);
    fixture.restart();
    assert_eq!(
        job_names(&mut fixture),
        ["look-around", "briefing", "wiki-curate"]
    );
    // Starting again finds the job in place and adds nothing.
    fixture.restart();
    assert_eq!(bot_jobs(&mut fixture, "sec").len(), 3);
    // Once given, a curate job the user removed stays removed.
    remove_curate_job(&mut fixture);
    fixture.restart();
    assert_eq!(job_names(&mut fixture), ["look-around", "briefing"]);
}

#[test]
fn removed_curate_job_of_new_secretary_stays_removed() {
    let mut fixture = Launcher::start();
    // The secretary is made after the wiki, so its default jobs bring the curate job.
    fixture.create("sec", "secretary");
    remove_curate_job(&mut fixture);
    fixture.restart();
    assert_eq!(job_names(&mut fixture), ["look-around", "briefing"]);
}

/// Whether the secretary `sec` has a `wiki-curate` job, read from the database so archived
/// bots count too.
fn has_curate_job(fixture: &Launcher) -> bool {
    store(fixture)
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM jobs WHERE bot = 'sec' AND name = 'wiki-curate')",
                [],
                |row| row.get(0),
            )?)
        })
        .unwrap()
}

#[test]
fn restart_keeps_paused_curate_job() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let job = curate_job(&mut fixture);
    let _paused = fixture.client.call(
        "bots.job_pause",
        json!({"key": wiki_key(0, "pause"), "id": job}),
    );
    fixture.restart();
    let shown = fixture
        .client
        .call("bots.job_show", json!({"key": wiki_key(0, "s"), "id": job}));
    assert_eq!(shown["job"]["enabled"], false);
    assert_eq!(bot_jobs(&mut fixture, "sec").len(), 3);
}

#[test]
fn startup_skips_archived_secretary() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    remove_curate_job(&mut fixture);
    forget_curate_seeding(&fixture);
    let _archived = fixture.client.call(
        "bots.bot_archive",
        json!({"key": wiki_key(0, "archive"), "name": "sec"}),
    );
    fixture.restart();
    assert!(!has_curate_job(&fixture));
}

#[test]
fn failed_prepare_is_recorded_as_failed() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let _note = note_id(&mut fixture.client, "n", "likes tea");
    // A file where the wiki folder should be makes preparing the wiki fail.
    fs::write(root(&fixture), "not a folder").unwrap();
    let job = curate_job(&mut fixture);
    let (status, summary) = run_curate(&mut fixture, job, 0);
    assert_eq!(status, "failed");
    let summary = summary.unwrap();
    assert!(summary.starts_with("wiki: wiki_io"), "{summary}");
    assert_eq!(fixture.launches(), 0);
}

#[test]
fn curate_skips_when_batch_pending() {
    let (mut fixture, sec) = with_secretary();
    let _batch = pending_batch(&mut fixture, sec);
    let _more = note_id(&mut fixture.client, "m", "another fact");
    let launches = fixture.launches();
    let job = curate_job(&mut fixture);
    let (status, summary) = run_curate(&mut fixture, job, 0);
    assert_eq!(status, "skipped");
    assert_eq!(summary.as_deref(), Some("batch pending"));
    assert_eq!(fixture.launches(), launches);
}

#[test]
fn curate_skips_without_material_but_still_syncs_edits() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let root = root(&fixture);
    let _listed = fixture.client.call("wiki.list", json!({}));
    fs::write(root.join("pages/hand.md"), page("Hand", "by hand", "body")).unwrap();
    // Material from an earlier run must not linger on a skipped day.
    let home = fixture.daemon.home.join("bots/sec");
    fs::write(home.join("wiki-curate.md"), "old material").unwrap();
    let job = curate_job(&mut fixture);
    let (status, summary) = run_curate(&mut fixture, job, 0);
    assert_eq!(status, "skipped");
    assert_eq!(summary.as_deref(), Some("no material"));
    assert_eq!(subjects(&root, 1), ["직접 편집"]);
    assert!(
        fs::read_to_string(root.join("index.md"))
            .unwrap()
            .contains("pages/hand.md")
    );
    assert_eq!(fixture.launches(), 0);
    assert!(!home.join("wiki-curate.md").exists());
}

#[test]
fn curate_writes_material_and_launches() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let note = note_id(&mut fixture.client, "n", "likes green tea");
    let added = fixture.client.call(
        "wiki.add",
        json!({"key": wiki_key(0, "a"), "kind": "text", "name": "memo",
            "content_b64": null, "url": null, "text": "read later"}),
    );
    let raw_path = added["path"].as_str().unwrap().to_owned();
    let (terminal, _input, _ready) = fixture.silent_agent("curate");
    let job = curate_job(&mut fixture);
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    let material = fs::read_to_string(fixture.daemon.home.join("bots/sec/wiki-curate.md")).unwrap();
    for section in [
        "## Notes",
        "## New sources",
        "## Current index",
        "## Batch file format",
    ] {
        assert!(material.contains(section), "{material}");
    }
    assert!(material.contains(&format!("note:{note}")), "{material}");
    assert!(material.contains("likes green tea"), "{material}");
    assert!(material.contains(&raw_path), "{material}");
    assert!(
        material.contains("- [Profile](pages/profile.md)"),
        "{material}"
    );
    let args = fs::read_to_string(&fixture.log).unwrap();
    assert!(args.contains("--label job:sec:wiki-curate"), "{args}");
}
