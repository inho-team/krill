use std::fmt::Write as _;
use std::fs;
use std::os::unix::fs::{PermissionsExt as _, symlink};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Weak};
use std::time::{Duration, Instant};

use krill_protocol::{
    api::Event,
    lsp::{Lang, LspRequestParams, LspState, LspTarget},
    rpc::Response,
    text::Change,
    uri::file_uri,
};
use rustix::process::{Pid, Signal, kill_process};
use serde_json::{Value, json};

use super::{LspPaths, Manager, Phase};
use crate::{
    editor::{ConnId, docs::DocObserver},
    lsp::{
        routing::tests::{A, B, Documents, Events},
        tests::{Fixture, alive, until},
    },
    server::ReplySink,
};

struct TestManager {
    manager: Arc<Manager>,
    fixture: Fixture,
    docs: Arc<Documents>,
    events: Arc<Events>,
}

impl TestManager {
    fn new(mode: &str) -> Self {
        let fixture = Fixture::new();
        let docs = Arc::new(Documents::default());
        let events = Arc::new(Events::default());
        let config = fixture.root.join("config.toml");
        let script = Fixture::argv().remove(0);
        let script = if mode == "missing" {
            fixture.root.join("missing").to_str().unwrap().into()
        } else {
            script
        };
        let command = json!([script, mode, fixture.root.join("log")]);
        let mut config_text = String::new();
        for lang in ["rust", "go", "python", "dart", "typescript"] {
            writeln!(config_text, "[editor.lsp.{lang}]\ncommand = {command}").unwrap();
        }
        fs::write(&config, config_text).unwrap();
        let manager = Manager::new(
            LspPaths {
                config: Some(config),
                shell_env: fixture.root.join("shell-env.json"),
                data: fixture.root.join("data"),
                logs: fixture.root.join("logs"),
                home: fixture.root.clone(),
            },
            docs.clone(),
            events.clone(),
        );
        Self {
            manager,
            fixture,
            docs,
            events,
        }
    }

    fn open(&self, path: &str) -> PathBuf {
        let path = self.fixture.root.join(path);
        let root = path.parent().unwrap();
        fs::create_dir_all(root.join(".git")).unwrap();
        self.docs.add(&path, &[A], 1, "let x = 1;");
        self.manager.opened(&path, 1, "let x = 1;");
        path
    }

    fn close(&self, path: &Path) {
        self.docs.remove(path);
        self.manager.closed(path);
    }

    fn request(
        &self,
        conn: ConnId,
        target: &LspTarget,
        request_id: &str,
        method: &str,
        params: Value,
    ) -> Arc<ReplySink> {
        let sink = ReplySink::new(Weak::new());
        let request = LspRequestParams {
            request_id: request_id.into(),
            target: target.clone(),
            method: method.into(),
            params,
        };
        self.manager.request(conn, request, sink.defer(1).unwrap());
        sink
    }

    fn running_pid(&self) -> u32 {
        until(|| {
            self.manager
                .status()
                .servers
                .first()
                .is_some_and(|s| s.state == LspState::Running)
        });
        self.manager.status().servers[0].pid.unwrap()
    }

    fn state(&self) -> LspState {
        self.manager.status().servers[0].state
    }
}

impl Drop for TestManager {
    fn drop(&mut self) {
        self.manager.stop_all();
    }
}

fn response(sink: &ReplySink) -> Response {
    let mut response = None;
    until(|| {
        response = sink.next();
        response.is_some()
    });
    response.unwrap()
}

fn target(path: &Path) -> LspTarget {
    LspTarget::Path {
        path: path.to_str().unwrap().into(),
    }
}

#[test]
fn fourth_server_evicts_least_recently_used() {
    let t = TestManager::new("");
    let config = t.fixture.root.join("config.toml");
    let commands = fs::read_to_string(&config).unwrap();
    fs::write(config, format!("[editor]\nlsp_max_servers = 8\n{commands}")).unwrap();
    let first = t.open("w1/a.rs");
    let _second = t.open("w2/b.go");
    let _third = t.open("w3/c.py");
    assert!(
        response(&t.request(A, &target(&first), "1", "textDocument/hover", json!({})))
            .result
            .is_ok()
    );
    let _fourth = t.open("w4/d.dart");
    let status = t.manager.status();
    assert_eq!(status.servers.len(), 3);
    assert!(!status.servers.iter().any(|s| s.lang == "go"));
}

#[test]
fn eviction_prefers_slot_without_documents_or_pending_requests() {
    let t = TestManager::new("slow");
    let _open = t.open("w1/a.rs");
    let pending = t.open("w2/b.go");
    t.close(&pending);
    let workspace = LspTarget::Workspace {
        lang: "go".into(),
        root: pending.parent().unwrap().to_str().unwrap().into(),
    };
    let _pending = t.request(A, &workspace, "slow", "test/slow", json!({"ms": 60000}));
    let idle = t.open("w3/c.py");
    t.close(&idle);
    let _new = t.open("w4/d.dart");
    let status = t.manager.status();
    assert_eq!(status.servers.len(), 3);
    assert!(status.servers.iter().any(|server| server.lang == "rust"));
    assert!(status.servers.iter().any(|server| server.lang == "go"));
    assert!(!status.servers.iter().any(|server| server.lang == "python"));
}

#[test]
fn edit_relaunches_evicted_server_with_latest_full_text() {
    let t = TestManager::new("");
    let config = t.fixture.root.join("config.toml");
    let commands = fs::read_to_string(&config).unwrap();
    fs::write(config, format!("[editor]\nlsp_max_servers = 1\n{commands}")).unwrap();
    let path = t.open("w1/a.rs");
    let _pid = t.running_pid();
    let _other = t.open("w2/b.go");
    assert_eq!(t.manager.status().servers[0].lang, "go");
    t.docs.add(&path, &[A], 2, "changed while evicted");
    t.manager.changed(
        &path,
        2,
        &[Change {
            range: None,
            text: "changed while evicted".into(),
        }],
    );
    assert_eq!(t.manager.status().servers[0].lang, "rust");
    until(|| {
        t.fixture.log().iter().any(|message| {
            message["method"] == "textDocument/didOpen"
                && message["params"]["textDocument"]["version"] == 2
                && message["params"]["textDocument"]["text"] == "changed while evicted"
        })
    });
}

#[test]
fn crashed_server_clears_published_diagnostics() {
    let t = TestManager::new("diag");
    let _path = t.open("a.rs");
    let pid = t.running_pid();
    until(|| !t.events.for_conn(A).is_empty());
    kill_process(
        Pid::from_raw(i32::try_from(pid).unwrap()).unwrap(),
        Signal::TERM,
    )
    .unwrap();
    until(|| t.state() == LspState::Restarting);
    let events = t.events.for_conn(A);
    assert!(
        events
            .iter()
            .any(|event| matches!(event, Event::Lsp { method, params, .. }
        if method == "textDocument/publishDiagnostics" && params["diagnostics"] == json!([])))
    );
}

#[test]
fn idle_stop_waits_for_close_and_ten_minutes() {
    let t = TestManager::new("");
    let path = t.open("a.rs");
    let pid = t.running_pid();
    let now = Instant::now();
    let _next = t.manager.tick(now + Duration::from_mins(11));
    assert_eq!(t.state(), LspState::Running);
    t.close(&path);
    let closed = Instant::now();
    let _next = t.manager.tick(closed + Duration::from_mins(9));
    assert_eq!(t.state(), LspState::Running);
    let _next = t.manager.tick(closed + Duration::from_mins(10));
    assert!(t.manager.status().servers.is_empty());
    until(|| !t.manager.timer.running());
    assert!(!alive(pid));
}

#[test]
fn crash_loop_gives_up_after_three() {
    let t = TestManager::new("crash_after_init");
    let path = t.open("a.rs");
    until(|| t.state() == LspState::Restarting);
    let _next = t.manager.tick(Instant::now() + Duration::from_secs(1));
    until(|| {
        t.fixture
            .log()
            .iter()
            .filter(|m| m["method"] == "initialized")
            .count()
            >= 2
            && t.state() == LspState::Restarting
    });
    let _next = t.manager.tick(Instant::now() + Duration::from_secs(5));
    until(|| t.state() == LspState::Failed);
    assert_eq!(t.manager.status().servers[0].pid, None);
    let _next = t.manager.tick(Instant::now() + Duration::from_secs(30));
    let err = response(&t.request(A, &target(&path), "1", "textDocument/hover", json!({})))
        .result
        .unwrap_err();
    assert_eq!(err.message, "lsp_unavailable");
    assert_eq!(err.data.unwrap()["reason"], "failed");
}

#[test]
fn workspace_crash_without_open_documents_keeps_history() {
    let t = TestManager::new("crash_after_init");
    let target = LspTarget::Workspace {
        lang: "rust".into(),
        root: t.fixture.root.to_str().unwrap().into(),
    };
    let request = t.request(A, &target, "1", "test/next", json!({}));
    let _response = response(&request);
    until(|| {
        t.manager
            .status()
            .servers
            .first()
            .is_some_and(|server| server.state == LspState::Restarting)
    });
    let early = t.request(A, &target, "2", "test/next", json!({}));
    assert_eq!(
        response(&early).result.unwrap_err().data.unwrap()["reason"],
        "restarting"
    );
    {
        let mut state = t.manager.state();
        let slot = state.slots.values_mut().next().unwrap();
        assert_eq!(slot.crashes.len(), 1);
        assert_eq!(slot.attempts, 1);
        slot.phase = Phase::Restarting(Instant::now());
    }
    let retry = t.request(A, &target, "3", "test/next", json!({}));
    let _response = response(&retry);
    until(|| {
        t.manager
            .state()
            .slots
            .values()
            .any(|slot| slot.crashes.len() == 2)
    });
}

#[test]
fn sustained_running_resets_restart_attempts() {
    let t = TestManager::new("");
    let _path = t.open("a.rs");
    let _pid = t.running_pid();
    until(|| {
        t.manager
            .state()
            .slots
            .values()
            .any(|slot| slot.running_since.is_some())
    });
    {
        let mut state = t.manager.state();
        let slot = state.slots.values_mut().next().unwrap();
        slot.attempts = 2;
        slot.crashes.push_back(Instant::now());
    }
    let _next = t.manager.tick(Instant::now() + Duration::from_mins(6));
    let state = t.manager.state();
    let slot = state.slots.values().next().unwrap();
    assert_eq!(slot.attempts, 0);
    assert!(slot.crashes.is_empty());
}

#[test]
fn restart_reopens_open_documents() {
    let t = TestManager::new("");
    let path = t.open("a.rs");
    let pid = t.running_pid();
    t.docs.add(&path, &[A], 13, "new editor text");
    kill_process(
        Pid::from_raw(i32::try_from(pid).unwrap()).unwrap(),
        Signal::TERM,
    )
    .unwrap();
    until(|| t.state() == LspState::Restarting);
    let during = t.manager.status().servers.remove(0);
    assert_eq!(during.pid, None);
    assert_eq!(during.capabilities, None);
    let _next = t.manager.tick(Instant::now() + Duration::from_secs(1));
    until(|| {
        t.fixture.log().iter().any(|m| {
            m["method"] == "textDocument/didOpen" && m["params"]["textDocument"]["version"] == 13
        })
    });
    assert_ne!(t.running_pid(), pid);
    assert!(
        t.fixture
            .log()
            .iter()
            .any(|m| m["params"]["textDocument"]["text"] == "new editor text")
    );
}

#[test]
fn javascript_shares_typescript_instance() {
    let t = TestManager::new("");
    let _ts = t.open("a.ts");
    let _js = t.open("b.js");
    let status = t.manager.status();
    assert_eq!(status.servers.len(), 1);
    assert_eq!(status.servers[0].lang, "typescript");
}

#[test]
fn missing_server_request_returns_install_hint() {
    let t = TestManager::new("missing");
    let path = t.open("a.rs");
    let err = response(&t.request(
        A,
        &target(&path),
        "missing",
        "textDocument/hover",
        json!({}),
    ))
    .result
    .unwrap_err();
    assert_eq!(err.message, "lsp_not_installed");
    assert!(
        err.data.unwrap()["install"]
            .as_str()
            .unwrap()
            .contains("[editor.lsp.rust]")
    );
    assert!(t.events.for_conn(A).is_empty());
    assert!(t.manager.status().servers.is_empty());
    assert!(!t.manager.timer.running());
}

#[test]
fn rustup_proxy_without_component_returns_install_hint() {
    let t = TestManager::new("");
    fs::write(t.fixture.root.join("config.toml"), "").unwrap();
    let bin = t.fixture.root.join("bin");
    let workspace = t.fixture.root.join("workspace");
    fs::create_dir(&bin).unwrap();
    fs::create_dir(&workspace).unwrap();
    fs::write(workspace.join("rust-toolchain.toml"), "[toolchain]\n").unwrap();
    let rustup = bin.join("rustup");
    fs::write(
        &rustup,
        "#!/bin/sh\n[ \"$*\" = 'which rust-analyzer' ] && [ \"$RUSTUP_AUTO_INSTALL\" = 0 ] \
         && [ -f rust-toolchain.toml ] && printf checked > probe-result\nexit 1\n",
    )
    .unwrap();
    fs::set_permissions(&rustup, fs::Permissions::from_mode(0o700)).unwrap();
    symlink("rustup", bin.join("rust-analyzer")).unwrap();
    fs::write(
        t.fixture.root.join("shell-env.json"),
        json!([["PATH", bin]]).to_string(),
    )
    .unwrap();
    let path = t.open("workspace/main.rs");
    let err = response(&t.request(
        A,
        &target(&path),
        "missing",
        "textDocument/hover",
        json!({}),
    ))
    .result
    .unwrap_err();
    assert_eq!(err.message, "lsp_not_installed");
    assert_eq!(
        err.data.unwrap()["install"],
        "rustup component add rust-analyzer"
    );
    assert_eq!(
        fs::read_to_string(workspace.join("probe-result")).unwrap(),
        "checked"
    );
    assert!(t.manager.status().servers.is_empty());
}

#[test]
fn duplicate_request_id_on_same_connection_conflicts() {
    let t = TestManager::new("slow");
    let rust = t.open("a.rs");
    let go = t.open("a.go");
    let a = t.request(A, &target(&rust), "same", "test/slow", json!({"ms": 1000}));
    let collision = t.request(A, &target(&go), "same", "textDocument/hover", json!({}));
    let other = t.request(B, &target(&go), "same", "textDocument/hover", json!({}));
    assert_eq!(
        response(&collision).result.unwrap_err().message,
        "request_conflict"
    );
    assert!(response(&other).result.is_ok());
    t.manager.cancel(A, "same");
    assert_eq!(response(&a).result.unwrap_err().message, "lsp_cancelled");
}

#[test]
fn renamed_closes_old_uri_and_opens_new() {
    let t = TestManager::new("");
    let old = t.open("a.rs");
    let new = t.fixture.root.join("b.rs");
    let plain = t.fixture.root.join("b.txt");
    t.docs.remove(&old);
    t.docs.add(&new, &[A], 7, "renamed");
    t.manager.renamed(&old, &new);
    let new_uri = file_uri(new.to_str().unwrap());
    until(|| {
        t.fixture.log().iter().any(|m| {
            m["method"] == "textDocument/didOpen" && m["params"]["textDocument"]["uri"] == new_uri
        })
    });
    let messages = t.fixture.log();
    let old_close = messages
        .iter()
        .position(|m| m["method"] == "textDocument/didClose")
        .unwrap();
    let new_open = messages
        .iter()
        .position(|m| {
            m["method"] == "textDocument/didOpen" && m["params"]["textDocument"]["uri"] == new_uri
        })
        .unwrap();
    assert!(old_close < new_open);
    assert_eq!(messages[new_open]["params"]["textDocument"]["version"], 7);
    t.docs.remove(&new);
    t.manager.renamed(&new, &plain);
    until(|| {
        t.fixture.log().iter().any(|m| {
            m["method"] == "textDocument/didClose" && m["params"]["textDocument"]["uri"] == new_uri
        })
    });
}

#[test]
fn status_reports_server_name_pid_and_capabilities() {
    let t = TestManager::new("");
    let _path = t.open("a.rs");
    let pid = t.running_pid();
    let status = t.manager.status().servers.remove(0);
    assert_eq!(status.server, "fake_lsp.py");
    assert_eq!(status.pid, Some(pid));
    assert_eq!(status.capabilities.unwrap()["hoverProvider"], true);
}

#[test]
fn workspace_target_uses_lang_and_root() {
    let t = TestManager::new("");
    let _path = t.open("a.ts");
    let root = &t.fixture.root;
    assert!(t.manager.conn_has_doc_in(A, Lang::Javascript, root));
    assert!(!t.manager.conn_has_doc_in(B, Lang::Javascript, root));
    let workspace = LspTarget::Workspace {
        lang: "javascript".into(),
        root: root.to_str().unwrap().into(),
    };
    assert!(
        response(&t.request(A, &workspace, "1", "workspace/symbol", json!({})))
            .result
            .is_ok()
    );
}

#[test]
fn stop_reaps_server_and_allows_respawn() {
    let t = TestManager::new("child");
    let path = t.open("a.rs");
    let pid = t.running_pid();
    t.manager.stop(Lang::Rust, &t.fixture.root).unwrap();
    assert!(!alive(pid));
    assert!(
        response(&t.request(A, &target(&path), "1", "textDocument/hover", json!({})))
            .result
            .is_ok()
    );
    assert_ne!(t.running_pid(), pid);
}

#[test]
fn no_threads_without_servers() {
    let t = TestManager::new("");
    assert!(!t.manager.timer.running());
    t.manager.conn_closed(A);
    assert!(!t.manager.timer.running());
    let _path = t.open("a.rs");
    assert!(t.manager.timer.running());
    t.manager.stop(Lang::Rust, &t.fixture.root).unwrap();
    until(|| !t.manager.timer.running());
}
