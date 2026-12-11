use std::path::Path;
use std::sync::{
    Arc, Weak,
    atomic::{AtomicBool, Ordering},
};
use std::time::{Duration, Instant};

use krill_protocol::{
    lsp::{Lang, LspState},
    text::Change,
};
use serde_json::{Value, json};

use super::{Hooks, Instance, InstanceKey, StartSpec};
use crate::{
    editor::ConnId,
    lsp::tests::{Fixture, alive, until},
    server::ReplySink,
};

const A: ConnId = ConnId(1);
const B: ConnId = ConnId(2);

#[derive(Default)]
struct Probe {
    exited_during_init: AtomicBool,
}

impl Hooks for Probe {
    fn exited(&self, _instance: &Arc<Instance>, during_init: bool) {
        self.exited_during_init
            .store(during_init, Ordering::Release);
    }
}

fn start(fixture: &Fixture, mode: &str, hooks: Arc<dyn Hooks>) -> Arc<Instance> {
    start_language(fixture, mode, hooks, Lang::Rust)
}

fn start_language(
    fixture: &Fixture,
    mode: &str,
    hooks: Arc<dyn Hooks>,
    lang: Lang,
) -> Arc<Instance> {
    Instance::start(
        InstanceKey {
            root: fixture.root.clone(),
            lang,
        },
        StartSpec {
            argv: Fixture::argv(),
            name: "fake_lsp.py".into(),
            env: fixture.env(mode),
            init_options: None,
            settings: None,
            log: fixture.stderr(),
        },
        hooks,
    )
    .unwrap()
}

fn request(inst: &Instance, who: ConnId, id: &str, method: &str, params: Value) -> Arc<ReplySink> {
    let sink = ReplySink::new(Weak::new());
    inst.request(who, id, method, params, sink.defer(1).unwrap());
    sink
}

fn answer(sink: &ReplySink) -> krill_protocol::rpc::Response {
    let mut response = None;
    until(|| {
        response = sink.next();
        response.is_some()
    });
    response.unwrap()
}

#[test]
fn python_sends_initial_configuration_before_the_first_request() {
    let fixture = Fixture::new();
    let inst = start_language(&fixture, "", Arc::new(Probe::default()), Lang::Python);
    let hover = request(&inst, A, "first", "textDocument/hover", json!({}));
    assert!(answer(&hover).result.is_ok());
    let log = fixture.log();
    inst.shutdown();
    let messages: Vec<_> = log
        .iter()
        .filter_map(|message| Some((message.get("method")?.as_str()?, message)))
        .collect();
    assert_eq!(
        messages
            .iter()
            .map(|(method, _)| *method)
            .collect::<Vec<_>>(),
        [
            "initialize",
            "initialized",
            "workspace/didChangeConfiguration",
            "textDocument/hover",
        ]
    );
    let Some((_, config)) = messages.get(2) else {
        panic!("missing initial configuration");
    };
    assert_eq!(config["params"], json!({"settings": {}}));
}

#[test]
fn ids_are_rewritten_per_server_and_answers_return_to_their_caller() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "", Arc::new(Probe::default()));
    let a = request(&inst, A, "1", "textDocument/hover", json!({"n": "a"}));
    let b = request(&inst, B, "1", "textDocument/hover", json!({"n": "b"}));
    assert_eq!(answer(&a).result.unwrap()["result"]["params"]["n"], "a");
    assert_eq!(answer(&b).result.unwrap()["result"]["params"]["n"], "b");
    let log = fixture.log();
    let ids: Vec<_> = log
        .iter()
        .filter(|m| m["method"] == "textDocument/hover")
        .map(|m| &m["id"])
        .collect();
    assert_eq!(ids.len(), 2);
    assert_ne!(ids[0], ids[1]);
    inst.shutdown();
}

#[test]
fn cancel_ends_request_with_lsp_cancelled() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "slow", Arc::new(Probe::default()));
    let sink = request(&inst, A, "s1", "test/slow", json!({"ms": 500}));
    until(|| fixture.log().iter().any(|m| m["method"] == "test/slow"));
    assert!(inst.cancel(A, "s1"));
    assert_eq!(answer(&sink).result.unwrap_err().message, "lsp_cancelled");
    until(|| {
        fixture
            .log()
            .iter()
            .any(|m| m["method"] == "$/cancelRequest")
    });
    let quick = request(&inst, A, "q1", "test/next", json!({}));
    assert!(answer(&quick).result.is_ok());
    assert!(!inst.cancel(A, "s1"));
    assert!(!inst.has_request(A, "s1"));
    until(|| fixture.log().iter().any(|m| m.get("slow_reply").is_some()));
    assert!(sink.next().is_none());
    inst.shutdown();
}

#[test]
fn server_cancelled_answer_maps_to_lsp_cancelled() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "", Arc::new(Probe::default()));
    let sink = request(&inst, A, "s1", "test/serverCancelled", json!({}));
    assert_eq!(answer(&sink).result.unwrap_err().message, "lsp_cancelled");
    inst.shutdown();
}

#[test]
fn normal_write_survives_more_than_five_seconds_of_backpressure() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "", Arc::new(Probe::default()));
    let pause = request(&inst, A, "pause", "test/pauseReads", json!({"ms": 5700}));
    until(|| {
        fixture
            .log()
            .iter()
            .any(|m| m["method"] == "test/pauseReads")
    });
    let payload = "x".repeat(512 << 10);
    let echo = request(&inst, A, "echo", "test/echo", json!({"text": payload}));
    assert!(answer(&pause).result.is_ok());
    assert_eq!(
        answer(&echo).result.unwrap()["result"]["params"]["text"],
        payload
    );
    inst.shutdown();
}

#[test]
fn pid_clears_before_reader_finishes() {
    use std::sync::{Mutex, mpsc};

    struct BlockingReader(mpsc::Sender<()>, Mutex<mpsc::Receiver<()>>);
    impl Hooks for BlockingReader {
        fn server_notification(&self, _: &Arc<Instance>, _: &str, _: Value) {
            self.0.send(()).unwrap();
            let _released = self.1.lock().unwrap().recv();
        }
    }

    let (entered, reading) = mpsc::channel();
    let (release, blocked) = mpsc::channel();
    let fixture = Fixture::new();
    let inst = start(
        &fixture,
        "diag",
        Arc::new(BlockingReader(entered, Mutex::new(blocked))),
    );
    inst.did_open(Path::new("/a.rs"), "rust", 1, "");
    reading.recv_timeout(Duration::from_secs(8)).unwrap();
    let pid = inst.pid().unwrap();
    inst.begin_shutdown();
    until(|| !alive(pid));
    until(|| inst.pid().is_none());
    assert!(!inst.finished());
    release.send(()).unwrap();
    inst.shutdown();
}

#[test]
fn oversized_response_fails_only_its_request() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "", Arc::new(Probe::default()));
    let large = request(&inst, A, "large", "test/oversized", json!({}));
    let ok = request(&inst, B, "ok", "test/next", json!({}));
    let error = answer(&large).result.unwrap_err();
    assert_eq!(error.message, "lsp_error");
    assert_eq!(error.data.unwrap()["reason"], "message_too_large");
    assert_eq!(answer(&ok).result.unwrap()["result"]["echo"], "test/next");
    inst.shutdown();
}

#[test]
fn oversized_write_fails_only_its_request() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "", Arc::new(Probe::default()));
    let payload = "x".repeat(krill_core::lsp::jsonrpc::MAX_MESSAGE);
    let large = request(&inst, A, "large", "test/echo", json!({"text": payload}));
    let ok = request(&inst, B, "ok", "test/next", json!({}));
    let error = answer(&large).result.unwrap_err();
    assert_eq!(error.message, "lsp_error");
    assert_eq!(error.data.unwrap()["reason"], "message_too_large");
    assert_eq!(answer(&ok).result.unwrap()["result"]["echo"], "test/next");
    inst.shutdown();
}

#[test]
fn capabilities_are_initialize_result() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "", Arc::new(Probe::default()));
    until(|| inst.state() == LspState::Running);
    assert_eq!(inst.capabilities().unwrap()["hoverProvider"], true);
    assert!(inst.pid().is_some());
    inst.shutdown();
}

#[test]
fn request_times_out_after_30s_and_cancels() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "slow", Arc::new(Probe::default()));
    let sink = request(&inst, A, "s1", "test/slow", json!({"ms": 60000}));
    until(|| fixture.log().iter().any(|m| m["method"] == "test/slow"));
    let _next = inst.sweep(Instant::now() + Duration::from_secs(31));
    let error = answer(&sink).result.unwrap_err();
    assert_eq!(error.message, "lsp_error");
    assert_eq!(error.data.unwrap()["reason"], "timeout");
    until(|| {
        fixture
            .log()
            .iter()
            .any(|m| m["method"] == "$/cancelRequest")
    });
    inst.shutdown();
}

#[test]
fn initialize_timeout_reports_exit_during_init() {
    let fixture = Fixture::new();
    let probe = Arc::new(Probe::default());
    let inst = start(&fixture, "no_init", probe.clone());
    until(|| fixture.log().iter().any(|m| m["method"] == "initialize"));
    let pid = inst.pid().unwrap();
    let _next = inst.sweep(Instant::now() + Duration::from_secs(61));
    until(|| probe.exited_during_init.load(Ordering::Acquire));
    assert!(!alive(pid));
}

#[test]
fn full_sync_server_gets_whole_text() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "full_sync", Arc::new(Probe::default()));
    let path = Path::new("/a.rs");
    inst.did_open(path, "rust", 1, "let a = 1;");
    inst.did_change(
        path,
        2,
        &[Change {
            range: None,
            text: "incremental".into(),
        }],
        || Some((2, "full text".into())),
    );
    until(|| {
        fixture
            .log()
            .iter()
            .any(|m| m["method"] == "textDocument/didChange")
    });
    let log = fixture.log();
    let change = log
        .iter()
        .find(|m| m["method"] == "textDocument/didChange")
        .unwrap();
    assert_eq!(
        change["params"]["contentChanges"],
        json!([{"text": "full text"}])
    );
    inst.shutdown();
}

#[test]
fn shutdown_sends_shutdown_then_exit_and_reaps() {
    let fixture = Fixture::new();
    let inst = start(&fixture, "child", Arc::new(Probe::default()));
    until(|| inst.state() == LspState::Running);
    let pid = inst.pid().unwrap();
    inst.shutdown();
    assert!(!alive(pid));
    let methods: Vec<_> = fixture
        .log()
        .into_iter()
        .filter_map(|m| m["method"].as_str().map(str::to_owned))
        .collect();
    assert!(
        methods.ends_with(&["shutdown".into(), "exit".into()]),
        "{methods:?}"
    );
}
