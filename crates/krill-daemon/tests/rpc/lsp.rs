use std::{
    fs,
    path::{Path, PathBuf},
    thread,
    time::{Duration, Instant},
};

use krill_protocol::{rpc::Response, uri::file_uri};
use serde_json::{Value, json};

use super::{Client, Daemon, channel_id, editor::project};

fn setup(modes: &str, missing: bool) -> (Daemon, Client, PathBuf) {
    let mut daemon = Daemon::stopped();
    let fixture = concat!(env!("CARGO_MANIFEST_DIR"), "/tests/fixtures/fake_lsp.py");
    daemon.start_configured("rpc-lsp", |command, home| {
        let argv = if missing {
            json!([home.join("missing-lsp")])
        } else {
            json!([fixture])
        };
        fs::write(
            home.join("config.toml"),
            format!("[editor.lsp.rust]\ncommand = {argv}\n"),
        )
        .unwrap();
        let _command = command
            .env("FAKE_LSP_MODE", modes)
            .env("FAKE_LSP_LOG", home.join("lsp-test.log"));
    });
    let mut client = daemon.client();
    let path = project(&daemon, &mut client)
        .canonicalize()
        .unwrap()
        .join("src/a b 한.rs");
    fs::create_dir(path.parent().unwrap()).unwrap();
    fs::write(&path, "fn main() {}\n").unwrap();
    (daemon, client, path)
}

fn request(path: &Path, id: &str, method: &str, params: Value) -> Value {
    serde_json::to_value(krill_protocol::lsp::LspRequestParams {
        request_id: id.into(),
        target: krill_protocol::lsp::LspTarget::Path {
            path: path.to_str().unwrap().into(),
        },
        method: method.into(),
        params,
    })
    .unwrap()
}

fn open(client: &mut Client, path: &Path) -> i64 {
    client
        .call("doc.open", json!({"path": path}))
        .get("version")
        .and_then(Value::as_i64)
        .unwrap()
}

fn status(client: &mut Client) -> Value {
    client
        .call("lsp.status", json!({}))
        .pointer("/servers/0")
        .unwrap()
        .clone()
}

fn messages(daemon: &Daemon) -> Vec<Value> {
    fs::read_to_string(daemon.home.join("lsp-test.log"))
        .unwrap_or_default()
        .lines()
        .filter_map(|line| serde_json::from_str(line).ok())
        .collect()
}

fn wait_until(mut condition: impl FnMut() -> bool) {
    let deadline = Instant::now() + Duration::from_secs(5);
    while !condition() {
        assert!(Instant::now() < deadline, "LSP RPC fixture timed out");
        thread::sleep(Duration::from_millis(10));
    }
}

#[test]
fn hover_round_trips_through_fake_server() {
    let (_daemon, mut client, path) = setup("diag,slow", false);
    let _version = open(&mut client, &path);
    let response = client.call(
        "lsp.request",
        request(
            &path,
            "h1",
            "textDocument/hover",
            json!({"position": {"line": 0, "character": 0}}),
        ),
    );
    assert_eq!(response["result"]["echo"], "textDocument/hover");
    let server = status(&mut client);
    assert_eq!(server["lang"], "rust");
    assert_eq!(server["server"], "fake_lsp.py");
    assert_eq!(server["state"], "running");
    assert!(server["pid"].as_u64().unwrap() > 0);
    assert!(server["footprint_bytes"].as_u64().unwrap() > 0);
    assert_eq!(server["capabilities"]["hoverProvider"], true);
}

#[test]
fn deferred_reply_does_not_block_next_request() {
    let (daemon, mut client, path) = setup("slow", false);
    let _version = open(&mut client, &path);
    let leased = client.call(
        "doc.lease",
        json!({"key": {"request_id": "lease"}, "path": path}),
    );
    let version = leased["version"].as_i64().unwrap();
    let _slow = client.queue_request(
        "lsp.request",
        request(&path, "s1", "test/slow", json!({"ms": 10000})),
    );
    wait_until(|| messages(&daemon).iter().any(|m| m["method"] == "test/slow"));
    client
        .stream
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    let now = Instant::now();
    let _terminals = client.call("ls", json!({}));
    let changed = client.call(
        "doc.change",
        json!({"key": {"request_id": "d1"}, "path": path,
        "version": version, "changes": [{"text": "fn main() { let x = 1; }\n"}]}),
    );
    assert_eq!(changed["version"], version + 1);
    assert!(now.elapsed() < Duration::from_secs(1));
}

#[test]
fn did_change_uses_normalized_sequential_utf16_ranges() {
    let (daemon, mut client, path) = setup("", false);
    fs::write(&path, "a😀z\nlast").unwrap();
    let version = open(&mut client, &path);
    let _lease = client.call(
        "doc.lease",
        json!({"key": {"request_id": "lease"}, "path": path}),
    );
    let changes = json!([
        {"range": {"start": {"line": 0, "character": 2}, "end": {"line": 0, "character": 99}}, "text": "Z\nxy"},
        {"range": {"start": {"line": 1, "character": 99}, "end": {"line": 99, "character": 99}}, "text": "!"}
    ]);
    let reply = client.call("doc.change", json!({"key": {"request_id": "edit"}, "path": path, "version": version, "changes": changes}));
    assert_eq!(reply["version"], version + 1);
    let find = || {
        messages(&daemon)
            .into_iter()
            .find(|m| m["method"] == "textDocument/didChange")
    };
    wait_until(|| find().is_some());
    assert_eq!(
        find().unwrap()["params"]["contentChanges"],
        json!([
            {"range": {"start": {"line": 0, "character": 1}, "end": {"line": 0, "character": 4}}, "text": "Z\nxy"},
            {"range": {"start": {"line": 1, "character": 2}, "end": {"line": 2, "character": 4}}, "text": "!"}
        ])
    );
}

#[test]
fn stopping_server_clears_diagnostics_for_each_opener() {
    let (mut daemon, mut first, path) = setup("diag", false);
    let a = channel_id(&first.call("events.subscribe", json!({})));
    let _version = open(&mut first, &path);
    let published = next_diagnostic(&mut first, a);
    let mut second = daemon.client();
    let b = channel_id(&second.call("events.subscribe", json!({})));
    let _version = open(&mut second, &path);
    assert_eq!(next_diagnostic(&mut second, b), published);
    let root = status(&mut first)["root"].clone();
    let _stopped = first.call(
        "lsp.stop",
        json!({"key": {"request_id": "stop"}, "lang": "rust", "root": root}),
    );
    for (client, channel) in [(&mut first, a), (&mut second, b)] {
        client
            .stream
            .set_read_timeout(Some(Duration::from_secs(2)))
            .unwrap();
        let clear = next_diagnostic(client, channel);
        assert_eq!(
            clear["params"],
            json!({"uri": published["params"]["uri"], "diagnostics": []})
        );
    }
}

#[test]
fn cancel_from_same_connection_while_pending() {
    let (daemon, mut client, path) = setup("slow", false);
    let _version = open(&mut client, &path);
    let slow = client.queue_request(
        "lsp.request",
        request(&path, "s1", "test/slow", json!({"ms": 10000})),
    );
    wait_until(|| messages(&daemon).iter().any(|m| m["method"] == "test/slow"));
    client
        .stream
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    let cancel = client.queue_request("lsp.cancel", json!({"request_id": "s1"}));
    for _ in 0..2 {
        let frame = client.channel(0);
        let reply: Response = serde_json::from_slice(&frame.payload).unwrap();
        if reply.id == slow {
            assert_eq!(reply.result.unwrap_err().message, "lsp_cancelled");
        } else {
            assert_eq!(reply.id, cancel);
            assert_eq!(reply.result.unwrap(), json!({}));
        }
    }
    wait_until(|| {
        messages(&daemon)
            .iter()
            .any(|m| m["method"] == "$/cancelRequest")
    });
    assert_eq!(
        client.call("lsp.cancel", json!({"request_id": "s1"})),
        json!({})
    );
}

fn next_diagnostic(client: &mut Client, channel: u32) -> Value {
    loop {
        let event = client.event(channel);
        if event.get("type").and_then(Value::as_str) == Some("lsp")
            && event.get("method").and_then(Value::as_str)
                == Some("textDocument/publishDiagnostics")
        {
            return event;
        }
    }
}

#[test]
fn late_opener_gets_last_diagnostics() {
    let (mut daemon, mut first, path) = setup("diag", false);
    let a = channel_id(&first.call("events.subscribe", json!({})));
    let _version = open(&mut first, &path);
    let expected = next_diagnostic(&mut first, a);
    assert_eq!(expected["params"]["uri"], file_uri(path.to_str().unwrap()));
    let mut late = daemon.client();
    let b = channel_id(&late.call("events.subscribe", json!({})));
    let _version = open(&mut late, &path);
    assert_eq!(next_diagnostic(&mut late, b), expected);
    assert_eq!(
        messages(&daemon)
            .iter()
            .filter(|m| m["method"] == "textDocument/didOpen")
            .count(),
        1
    );
}

#[test]
fn missing_server_is_reported_with_install_command() {
    let (_daemon, mut client, path) = setup("", true);
    let _version = open(&mut client, &path);
    let error = client
        .request(
            "lsp.request",
            request(&path, "h1", "textDocument/hover", json!({})),
        )
        .unwrap_err();
    assert_eq!(error.message, "lsp_not_installed");
    assert!(
        error.data.unwrap()["install"]
            .as_str()
            .unwrap()
            .contains("[editor.lsp.rust]")
    );
    assert_eq!(client.call("lsp.status", json!({}))["servers"], json!([]));
}

#[test]
fn request_on_unopened_doc_is_refused() {
    let (mut daemon, mut client, path) = setup("", false);
    let _version = open(&mut client, &path);
    let mut unrelated = daemon.client();
    assert_eq!(
        unrelated
            .request(
                "lsp.request",
                request(&path, "h1", "textDocument/hover", json!({}))
            )
            .unwrap_err()
            .message,
        "doc_not_open"
    );
}

#[test]
fn workspace_target_requires_open_doc_in_root() {
    let (_daemon, mut client, path) = setup("", false);
    let root = path.parent().unwrap().parent().unwrap();
    let request = json!({"request_id": "w1", "target": {"lang": "rust", "root": root},
        "method": "workspace/symbol", "params": {"query": ""}});
    assert_eq!(
        client
            .request("lsp.request", request.clone())
            .unwrap_err()
            .message,
        "doc_not_open"
    );
    let _version = open(&mut client, &path);
    assert_eq!(
        client.call("lsp.request", request)["result"]["echo"],
        "workspace/symbol"
    );
}

#[test]
fn document_sync_methods_are_daemon_only() {
    let (_daemon, mut client, path) = setup("", false);
    let _version = open(&mut client, &path);
    for method in ["textDocument/didChange", "$/cancelRequest"] {
        let payload = json!({"target": {"path": path}, "method": method, "params": {}});
        assert_eq!(
            client.request("lsp.notify", payload).unwrap_err().code,
            -32602
        );
    }
}

#[test]
fn closing_connection_closes_docs_on_server() {
    let (daemon, mut client, path) = setup("", false);
    let _version = open(&mut client, &path);
    wait_until(|| {
        messages(&daemon)
            .iter()
            .any(|m| m["method"] == "textDocument/didOpen")
    });
    drop(client);
    let uri = file_uri(path.to_str().unwrap());
    wait_until(|| {
        messages(&daemon).iter().any(|m| {
            m["method"] == "textDocument/didClose" && m["params"]["textDocument"]["uri"] == uri
        })
    });
}

#[test]
fn daemon_stop_leaves_no_server() {
    let (mut daemon, mut client, path) = setup("child", false);
    let _version = open(&mut client, &path);
    wait_until(|| {
        messages(&daemon)
            .first()
            .is_some_and(|m| m["child"].as_u64().is_some())
    });
    let spawned = messages(&daemon).remove(0);
    let pid = spawned["pid"].as_u64().unwrap();
    let child = spawned["child"].as_u64().unwrap();
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();
    for pid in [pid, child] {
        let pid = rustix::process::Pid::from_raw(i32::try_from(pid).unwrap()).unwrap();
        assert!(rustix::process::test_kill_process(pid).is_err());
    }
}

#[test]
fn oversized_deferred_response_returns_bounded_error() {
    let (_daemon, mut client, path) = setup("", false);
    let _version = open(&mut client, &path);
    let error = client
        .request(
            "lsp.request",
            request(&path, "big", "test/large", json!({})),
        )
        .unwrap_err();
    assert_eq!(error.message, "response_too_large");
    assert_eq!(status(&mut client)["state"], "running");
}

#[test]
fn stop_uses_editor_receipts() {
    let (_daemon, mut client, path) = setup("", false);
    let _version = open(&mut client, &path);
    let root = path.parent().unwrap().parent().unwrap();
    let stop = json!({"key": {"request_id": "stop"}, "root": root, "lang": "rust"});
    assert_eq!(client.call("lsp.stop", stop.clone()), json!({}));
    assert_eq!(client.call("lsp.stop", stop), json!({}));
    let other = json!({"key": {"request_id": "stop"}, "root": root, "lang": "go"});
    assert_eq!(
        client.request("lsp.stop", other).unwrap_err().message,
        "request_conflict"
    );
}

#[test]
#[ignore = "requires an installed clangd named by KRILL_TEST_CLANGD"]
fn clangd_hover_round_trips() {
    let clangd = std::env::var("KRILL_TEST_CLANGD").unwrap();
    let mut daemon = Daemon::stopped();
    daemon.start_configured("rpc-clangd", |_, home| {
        let argv = json!([clangd]);
        fs::write(
            home.join("config.toml"),
            format!("[editor.lsp.c]\ncommand = {argv}\n"),
        )
        .unwrap();
    });
    let mut client = daemon.client();
    let root = project(&daemon, &mut client).canonicalize().unwrap();
    fs::write(root.join("compile_flags.txt"), "-xc\n").unwrap();
    let path = root.join("square.c");
    fs::write(
        &path,
        "int square(int x) { return x*x; }\nint main(void) { return square(2); }\n",
    )
    .unwrap();
    let _version = open(&mut client, &path);
    let hover = client.call(
        "lsp.request",
        request(
            &path,
            "clangd",
            "textDocument/hover",
            json!({
                "textDocument": {"uri": file_uri(path.to_str().unwrap())},
                "position": {"line": 1, "character": 26}
            }),
        ),
    );
    assert!(
        hover["result"]["contents"].to_string().contains("square"),
        "{hover}"
    );
    let server = status(&mut client);
    assert_eq!(server["lang"], "c");
    assert_eq!(server["server"], "clangd");
    assert!(server["footprint_bytes"].as_u64().unwrap() > 0);
    eprintln!("clangd footprint: {} bytes", server["footprint_bytes"]);
    let _stopped = client.call("daemon.stop", json!({}));
    daemon.wait();
}
