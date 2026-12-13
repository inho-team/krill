use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread;
use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_ai::wiki::share::format::{CuratorFile, HostEntry, HostFile, HostsFile};
use krill_ai::wiki::share::names;
use krill_core::remote::load_or_create_identity;
use krill_ide::git::commit::{commit_all, init_if_missing};
use krill_ide::git::sync::{read_blob, rev_parse, update_ref};
use krill_protocol::paths::SessionPaths;
use rustix::process::{Pid, Signal, kill_process};

use super::{Client, Daemon, TIMEOUT, json, wait_for};

const MAIN: &str = "refs/heads/main";
const PEER: &str = "refs/krill/hosts/h_peer";
const LEGACY: &str = "refs/krill/legacy/h_peer";

struct SharedWiki {
    daemon: Daemon,
    wiki: PathBuf,
    hosts: PathBuf,
    bot: PathBuf,
    worktree: PathBuf,
    own_ref: String,
    bin: PathBuf,
}

impl SharedWiki {
    fn new() -> Self {
        Self::start("default", true)
    }

    fn start(session: &str, committed: bool) -> Self {
        let mut daemon = Daemon::stopped();
        session.clone_into(&mut daemon.session);
        daemon.paths = SessionPaths::at(daemon.home.clone(), session);
        let wiki = daemon.home.join("wiki");
        let hosts = daemon.home.join("overridden-hosts");
        let bots = daemon.home.join("bots");
        let bin = daemon.home.join("bin");
        let key = load_or_create_identity(&daemon.paths.remote_identity()).unwrap();
        let id = names::host_id(&key.public);
        let worktree = hosts.join("lab-machine");
        fs::create_dir_all(wiki.join(".krill")).unwrap();
        fs::create_dir(&bin).unwrap();
        let _created = init_if_missing(&wiki).unwrap();
        fs::write(wiki.join("index.md"), "Keep this on main.\n").unwrap();
        let main = commit_all(&wiki, "main").unwrap().unwrap();
        let curator = CuratorFile {
            host: id.clone(),
            epoch: 1,
        };
        let roster = HostsFile {
            hosts: vec![HostEntry {
                id: id.clone(),
                name: "Lab Machine".to_owned(),
                public_key: STANDARD.encode(key.public),
            }],
        };
        fs::write(wiki.join(".krill/curator.toml"), curator.render().unwrap()).unwrap();
        fs::write(wiki.join(".krill/hosts.toml"), roster.render().unwrap()).unwrap();
        if committed {
            let _commit = commit_all(&wiki, "share").unwrap();
        }
        update_ref(&wiki, PEER, &main, None).unwrap();
        update_ref(&wiki, LEGACY, &main, None).unwrap();
        daemon.start_configured("rpc-test", |command, home| {
            let _command = command
                .env("HOME", home)
                .env("PATH", format!("{}:/usr/bin:/bin", bin.display()))
                .env("KRILL_HOSTS_DIR", &hosts)
                .env("KRILL_BOTS_DIR", &bots)
                .env("KRILL_AGENT_UPDATE_OFFLINE", "1");
        });
        Self {
            daemon,
            wiki,
            hosts,
            bot: bots.join("helper"),
            worktree,
            own_ref: format!("refs/krill/hosts/{id}"),
            bin,
        }
    }

    fn enable_fake_agent(&self) -> PathBuf {
        let called = self.bin.join("called");
        script(
            &self.bin.join("codex"),
            &format!(
                "echo probe >> '{}'; echo 'codex-cli 1.2.3'",
                called.display()
            ),
        );
        called
    }

    fn probe(&mut self) {
        let checked = self
            .daemon
            .client()
            .call("agents.update.check", json!({"path": self.bin}));
        assert_eq!(
            checked
                .pointer("/agents/1/installed")
                .and_then(serde_json::Value::as_str),
            Some("1.2.3")
        );
    }

    fn create_bot(&mut self) -> Client {
        let mut client = self.daemon.client();
        let _created = client.call(
            "bots.bot_create",
            json!({
                "key": {"caller": {"terminal": 0}, "request_id": "create-helper"},
                "name": "helper", "role": "member", "agent": "claude", "env": []
            }),
        );
        client
    }

    fn tip(&self, name: &str) -> Option<String> {
        rev_parse(&self.wiki, name).unwrap()
    }
}

impl Drop for SharedWiki {
    fn drop(&mut self) {
        let Some(child) = self.daemon.child.as_mut() else {
            return;
        };
        // The RPC socket may already be gone when a shutdown assertion fails.
        let mut exit = child.try_wait();
        if matches!(exit, Ok(None)) {
            let _signaled = kill_process(Pid::from_child(child), Signal::TERM);
            let deadline = Instant::now() + TIMEOUT;
            while matches!(exit, Ok(None)) && Instant::now() < deadline {
                thread::sleep(Duration::from_millis(10));
                exit = child.try_wait();
            }
        }
        if matches!(exit, Ok(Some(_))) {
            self.daemon.child = None;
        }
    }
}

fn script(path: &Path, body: &str) {
    fs::write(path, format!("#!/bin/sh\n{body}\n")).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(0o700)).unwrap();
}

fn log(client: &mut Client, request: &str) {
    let result = client.call(
        "bots.memory_log",
        json!({
            "key": {"caller": {"terminal": 0}, "request_id": request},
            "bot": "helper", "text": "Checked the deployment."
        }),
    );
    assert!(
        result
            .get("line")
            .and_then(serde_json::Value::as_str)
            .unwrap()
            .contains("Checked the deployment.")
    );
}

#[test]
fn facts_written_from_known_daemon_state_only() {
    let mut fixture = SharedWiki::new();
    let called = fixture.enable_fake_agent();
    let mut client = fixture.daemon.client();
    let _layout = client.call(
        "layout.set",
        json!({"expect_rev": 0, "spaces": [{
            "id": "one", "name": "Project One", "path": "/a-folder-that-need-not-exist", "tabs": []
        }]}),
    );
    fixture.probe();
    let facts = fs::read_to_string(fixture.worktree.join("facts.md")).unwrap();
    assert!(facts.contains(std::env::consts::OS));
    assert!(facts.contains(rustix::system::uname().nodename().to_str().unwrap()));
    assert!(facts.contains("codex") && facts.contains("1.2.3"));
    assert!(facts.contains("Project One") && facts.contains("/a-folder-that-need-not-exist"));
    assert!(!facts.contains("claude") && !facts.contains("agy"));
    assert_eq!(fs::read_to_string(called).unwrap(), "probe\n");
}

#[test]
fn facts_unchanged_makes_no_commit() {
    let mut fixture = SharedWiki::new();
    let _called = fixture.enable_fake_agent();
    fixture.probe();
    let before = fixture.tip(&fixture.own_ref).unwrap();
    fixture.probe();
    assert_eq!(fixture.tip(&fixture.own_ref).unwrap(), before);
}

#[test]
fn updater_completion_exports_its_observed_version() {
    let mut fixture = SharedWiki::new();
    let version = fixture.bin.join("version");
    fs::write(&version, "1.2.3\n").unwrap();
    script(
        &fixture.bin.join("codex"),
        &format!(
            "case \"$1\" in --version) /bin/cat '{v}';; update) echo 1.2.4 > '{v}';; esac",
            v = version.display()
        ),
    );
    fixture.probe();
    let before = fixture.tip(&fixture.own_ref).unwrap();
    let mut client = fixture.daemon.client();
    let started = client.call(
        "agents.update.run",
        json!({"agent": "codex", "path": fixture.bin}),
    );
    assert_eq!(started.get("running"), Some(&json!(true)));
    wait_for(|| fixture.tip(&fixture.own_ref).as_deref() != Some(before.as_str()));
    let installed = fs::read_to_string(fixture.worktree.join("facts.md")).unwrap();
    assert!(installed.contains("1.2.4"));
}

#[test]
fn daemon_shutdown_waits_for_active_update_facts_write() {
    let mut fixture = SharedWiki::new();
    // Wait for the hello reply so startup's sharing restore has finished using Git.
    let mut client = fixture.daemon.client();
    let (entered, release) = block_facts_commit(&fixture);
    start_facts_write(&mut fixture, &mut client, &entered);
    let _stopped = client.call("daemon.stop", json!({}));
    wait_for(|| !fixture.daemon.paths.core_sock.exists());
    // Allow shutdown to proceed while the host commit is still blocked.
    thread::sleep(Duration::from_millis(200));
    let exited = fixture.daemon.child.as_mut().unwrap().try_wait().unwrap();
    fs::write(release, "").unwrap();
    assert!(exited.is_none(), "daemon exited before the host commit");
    fixture.daemon.wait();
    let tip = fixture.tip(&fixture.own_ref).unwrap();
    let facts = read_blob(&fixture.wiki, &tip, "facts.md", 16 * 1024)
        .unwrap()
        .unwrap();
    assert!(std::str::from_utf8(&facts).unwrap().contains("1.2.3"));
}

#[test]
fn daemon_flushes_state_when_facts_write_exceeds_shutdown_deadline() {
    let mut fixture = SharedWiki::new();
    let mut client = fixture.daemon.client();
    let (entered, release) = block_facts_commit(&fixture);
    start_facts_write(&mut fixture, &mut client, &entered);
    let _stopped = client.call("daemon.stop", json!({}));
    wait_for(|| !fixture.daemon.paths.core_sock.exists());
    let state = fixture.daemon.paths.state_file.clone();
    let saved = fs::read(&state).unwrap();
    fs::remove_file(&state).unwrap();
    let child = fixture.daemon.child.as_mut().unwrap();
    let until = Instant::now() + Duration::from_secs(8);
    while child.try_wait().unwrap().is_none() && Instant::now() < until {
        thread::sleep(Duration::from_millis(10));
    }
    fs::write(release, "").unwrap();
    let exit = child.try_wait().unwrap().expect("facts blocked shutdown");
    fixture.daemon.child = None;
    assert!(
        exit.success(),
        "shutdown with a blocked facts write returned {exit}"
    );
    assert_eq!(fs::read(state).unwrap(), saved);
}

fn block_facts_commit(fixture: &SharedWiki) -> (PathBuf, PathBuf) {
    let entered = fixture.bin.join("git-entered");
    let release = fixture.bin.join("git-release");
    script(
        &fixture.bin.join("git"),
        &format!(
            "case \" $* \" in
                *' commit --only '*)
                    if [ ! -f '{release}' ]; then
                        : > '{entered}'
                        remaining=1000
                        while [ ! -f '{release}' ] && [ \"$remaining\" -gt 0 ]; do
                            /bin/sleep 0.01
                            remaining=$((remaining - 1))
                        done
                        [ -f '{release}' ] || exit 1
                    fi
                    ;;
            esac
            exec /usr/bin/git \"$@\"",
            release = release.display(),
            entered = entered.display(),
        ),
    );
    (entered, release)
}

fn start_facts_write(fixture: &mut SharedWiki, client: &mut Client, entered: &Path) {
    let _called = fixture.enable_fake_agent();
    let started = client.call(
        "agents.update.run",
        json!({"agent": "codex", "path": fixture.bin}),
    );
    assert_eq!(started.get("running"), Some(&json!(true)));
    wait_for(|| entered.is_file());
}

#[test]
fn facts_follow_startup_and_space_changes_without_probing() {
    let mut fixture = SharedWiki::new();
    let mut client = fixture.daemon.client();
    let facts = fixture.worktree.join("facts.md");
    assert!(facts.is_file(), "daemon startup did not publish facts");
    let saved = client.call(
        "layout.set",
        json!({"expect_rev": 0, "spaces": [{
            "id": "space", "name": "Facts project", "path": "/facts-project", "tabs": []
        }]}),
    );
    assert!(
        fs::read_to_string(&facts)
            .unwrap()
            .contains("Facts project")
    );
    let _removed = client.call(
        "layout.set",
        json!({"expect_rev": saved["rev"], "spaces": []}),
    );
    assert!(!fs::read_to_string(facts).unwrap().contains("Facts project"));
}

#[test]
fn shared_wiki_cleanup_after_daemon_exit() {
    let mut fixture = SharedWiki::new();
    let mut client = fixture.daemon.client();
    let _stopped = client.call("daemon.stop", json!({}));
    wait_for(|| {
        fixture
            .daemon
            .child
            .as_mut()
            .unwrap()
            .try_wait()
            .unwrap()
            .is_some()
    });
    drop(fixture);
}

#[test]
fn hand_edited_bot_home_exported_on_next_write() {
    let mut fixture = SharedWiki::new();
    let mut client = fixture.create_bot();
    let memory = fixture.bot.join("MEMORY.md");
    fs::write(
        &memory,
        "# 업무 선호도\n\n- Hand edit\n\n# 업무 프로세스\n\n# 작업 기록\n",
    )
    .unwrap();
    fs::create_dir(fixture.bot.join("memory")).unwrap();
    let archive = "memory/log-2026-11.md";
    fs::write(
        fixture.bot.join(archive),
        "- 2026-11-11 10:00 Previous work\n",
    )
    .unwrap();
    fs::write(fixture.bot.join("memory/transcript.jsonl"), "private\n").unwrap();
    log(&mut client, "hand-edit");
    let exported = fixture.worktree.join("bots/helper");
    let source = fs::read_to_string(memory).unwrap();
    assert!(source.contains("Hand edit"));
    assert_eq!(
        fs::read_to_string(exported.join("MEMORY.md")).unwrap(),
        source
    );
    assert_eq!(
        fs::read(exported.join("log-2026-11.md")).unwrap(),
        fs::read(fixture.bot.join(archive)).unwrap()
    );
    assert!(!exported.join("transcript.jsonl").exists());
}

#[test]
fn bots_folder_has_readme_with_source_path() {
    let mut fixture = SharedWiki::new();
    let mut client = fixture.create_bot();
    log(&mut client, "readme");
    let readme = fs::read_to_string(fixture.worktree.join("bots/helper/README.md")).unwrap();
    assert!(readme.lines().next().unwrap().contains("~/bots/helper"));
    assert!(!readme.contains(fixture.daemon.home.to_str().unwrap()));
}

#[test]
fn host_worktree_uses_krill_hosts_dir() {
    let mut fixture = SharedWiki::new();
    let _called = fixture.enable_fake_agent();
    fixture.probe();
    assert!(fixture.worktree.join(".git").is_file());
    assert!(!fixture.daemon.home.join("krill/hosts").exists());
    let host =
        HostFile::parse(&fs::read_to_string(fixture.worktree.join("host.toml")).unwrap()).unwrap();
    assert_eq!(host.name, "Lab Machine");
    assert!(fixture.own_ref.ends_with(&host.id));
    assert_eq!(host.addresses, Vec::<String>::new());
    assert_eq!(host.krill_version, env!("CARGO_PKG_VERSION"));
    let output = Command::new("git")
        .current_dir(&fixture.worktree)
        .args(["symbolic-ref", "-q", "HEAD"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(1));
    assert!(fixture.worktree.join("index.md").is_file());
    assert!(!fixture.worktree.join(".krill").exists());
}

#[test]
fn host_ref_commit_moves_only_own_ref() {
    let mut fixture = SharedWiki::new();
    let _called = fixture.enable_fake_agent();
    fixture.probe();
    let own = fixture.tip(&fixture.own_ref).unwrap();
    let others = [MAIN, PEER, LEGACY].map(|name| fixture.tip(name).unwrap());
    let mut client = fixture.create_bot();
    fs::create_dir(fixture.worktree.join("pages")).unwrap();
    fs::write(
        fixture.worktree.join("pages/draft.md"),
        "Unapproved local edit.\n",
    )
    .unwrap();
    log(&mut client, "only-own");
    assert_ne!(fixture.tip(&fixture.own_ref).unwrap(), own);
    assert_eq!(
        [MAIN, PEER, LEGACY].map(|name| fixture.tip(name).unwrap()),
        others
    );
    assert!(krill_ide::git::show(&fixture.worktree.join("pages/draft.md"), "HEAD").is_err());
    assert!(fixture.worktree.join("pages/draft.md").is_file());
}

#[test]
fn host_export_keeps_an_unpublished_detached_commit() {
    let mut fixture = SharedWiki::new();
    let _called = fixture.enable_fake_agent();
    fixture.probe();
    let own = fixture.tip(&fixture.own_ref).unwrap();
    fs::create_dir(fixture.worktree.join("pages")).unwrap();
    let manual_page = fixture.worktree.join("pages/manual.md");
    fs::write(&manual_page, "Local commit awaiting review.\n").unwrap();
    let detached = commit_all(&fixture.worktree, "Unpublished user edit")
        .unwrap()
        .unwrap();
    let mut client = fixture.create_bot();
    log(&mut client, "protect-detached");
    assert_eq!(fixture.tip(&fixture.own_ref).unwrap(), own);
    assert_eq!(krill_ide::git::head(&fixture.worktree).unwrap(), detached);
    assert!(manual_page.is_file());
    assert!(fixture.bot.join("MEMORY.md").is_file());
}

#[test]
fn export_requires_default_session_and_committed_manifests() {
    for (session, committed) in [("other", true), ("default", false)] {
        let mut fixture = SharedWiki::start(session, committed);
        let mut client = fixture.create_bot();
        log(&mut client, "disabled");
        assert!(fixture.bot.join("MEMORY.md").is_file());
        assert!(fixture.tip(&fixture.own_ref).is_none());
        assert!(!fixture.hosts.exists());
    }
}
