use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, Weak},
};

use krill_protocol::{
    api::Event,
    lsp::{Lang, LspReplyError},
    uri::file_uri,
};
use serde_json::{Value, json};

use super::{DocSource, EventSink, Router};
use crate::{
    editor::ConnId,
    lsp::{
        instance::{Instance, InstanceKey, StartSpec},
        tests::{Fixture, until},
    },
    server::ReplySink,
};

pub(in crate::lsp) const A: ConnId = ConnId(1);
pub(in crate::lsp) const B: ConnId = ConnId(2);

#[derive(Default)]
pub(in crate::lsp) struct Documents(Mutex<BTreeMap<PathBuf, Document>>);

struct Document {
    openers: Vec<ConnId>,
    version: i64,
    text: String,
}

impl Documents {
    pub(in crate::lsp) fn add(&self, path: &Path, openers: &[ConnId], version: i64, text: &str) {
        let _old = self.0.lock().unwrap().insert(
            path.into(),
            Document {
                openers: openers.into(),
                version,
                text: text.into(),
            },
        );
    }
    pub(in crate::lsp) fn remove(&self, path: &Path) {
        let _old = self.0.lock().unwrap().remove(path);
    }
}

impl DocSource for Documents {
    fn openers(&self, path: &Path) -> Vec<ConnId> {
        self.0
            .lock()
            .unwrap()
            .get(path)
            .map_or_else(Vec::new, |doc| doc.openers.clone())
    }

    fn open_paths(&self) -> Vec<PathBuf> {
        self.0.lock().unwrap().keys().cloned().collect()
    }

    fn text(&self, path: &Path) -> Option<(i64, String)> {
        self.0
            .lock()
            .unwrap()
            .get(path)
            .map(|doc| (doc.version, doc.text.clone()))
    }
}

#[derive(Default)]
pub(in crate::lsp) struct Events(Mutex<Vec<(ConnId, Event)>>);

impl Events {
    pub(in crate::lsp) fn for_conn(&self, conn: ConnId) -> Vec<Event> {
        self.0
            .lock()
            .unwrap()
            .iter()
            .filter(|(owner, _)| *owner == conn)
            .map(|(_, event)| event.clone())
            .collect()
    }

    fn wait(&self, conn: ConnId) -> Event {
        until(|| !self.for_conn(conn).is_empty());
        self.for_conn(conn).remove(0)
    }
}

impl EventSink for Events {
    fn send_all(&self, connections: &[ConnId], event: &Event) {
        self.0
            .lock()
            .unwrap()
            .extend(connections.iter().map(|conn| (*conn, event.clone())));
    }
}

struct Session {
    instance: Arc<Instance>,
    fixture: Fixture,
    docs: Arc<Documents>,
    events: Arc<Events>,
    router: Arc<Router>,
    path: PathBuf,
}

impl Session {
    fn setup(modes: &str, openers: &[ConnId]) -> Self {
        let fixture = Fixture::new();
        let docs = Arc::new(Documents::default());
        let events = Arc::new(Events::default());
        let router = Router::new(docs.clone(), events.clone());
        let path = fixture.root.join("a b 한:x.rs");
        let key = InstanceKey {
            root: fixture.root.clone(),
            lang: Lang::Rust,
        };
        docs.add(&path, openers, 1, "x");
        router.track(&path, &key);
        let instance = Instance::start(
            key,
            StartSpec {
                argv: Fixture::argv(),
                name: "fake_lsp.py".into(),
                env: fixture.env(modes),
                init_options: None,
                settings: Some(json!({"fake": {"answer": 42}})),
                log: fixture.stderr(),
            },
            router.clone(),
        )
        .unwrap();
        instance.did_open(&path, "rust", 1, "x");
        Self {
            instance,
            fixture,
            docs,
            events,
            router,
            path,
        }
    }

    fn execute(&self) -> (Arc<ReplySink>, String) {
        let sink = ReplySink::new(Weak::new());
        self.instance.request(
            A,
            "execute",
            "workspace/executeCommand",
            json!({}),
            sink.defer(1).unwrap(),
        );
        let Event::Lsp {
            method,
            token: Some(token),
            ..
        } = self.events.wait(A)
        else {
            panic!("expected a replyable LSP event");
        };
        assert_eq!(method, "workspace/applyEdit");
        (sink, token)
    }

    fn response(&self, id: &str) -> Value {
        let find = || {
            self.fixture
                .log()
                .into_iter()
                .find(|m| m["id"] == id && m.get("method").is_none())
        };
        until(|| find().is_some());
        find().unwrap()
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.instance.shutdown();
    }
}

fn wait_reply(sink: &ReplySink) -> Value {
    let mut result = None;
    until(|| {
        result = sink.next();
        result.is_some()
    });
    result.unwrap().result.unwrap()
}

#[test]
fn apply_edit_goes_to_requesting_connection() {
    let s = Session::setup("apply_edit", &[A, B]);
    let (sink, token) = s.execute();
    s.router
        .reply(A, &token, Some(json!({"applied": true})), None)
        .unwrap();
    assert_eq!(wait_reply(&sink)["result"], json!({"applied": true}));
    assert!(s.events.for_conn(B).is_empty());
}

#[test]
fn apply_edit_prefers_execute_command_over_newer_request() {
    let s = Session::setup("apply_edit,defer_edit,slow", &[A, B]);
    let command = ReplySink::new(Weak::new());
    let later = ReplySink::new(Weak::new());
    s.instance.request(
        A,
        "execute",
        "workspace/executeCommand",
        json!({}),
        command.defer(1).unwrap(),
    );
    s.instance.request(
        B,
        "later",
        "test/slow",
        json!({"ms": 60000}),
        later.defer(1).unwrap(),
    );
    let flush = ReplySink::new(Weak::new());
    s.instance.request(
        B,
        "flush",
        "test/flushApplyEdit",
        json!({}),
        flush.defer(1).unwrap(),
    );
    let _reply = wait_reply(&flush);
    let events = s.events.for_conn(A);
    let [
        Event::Lsp {
            method,
            token: Some(token),
            ..
        },
    ] = events.as_slice()
    else {
        panic!("expected applyEdit for executeCommand, got {events:?}");
    };
    assert_eq!(method, "workspace/applyEdit");
    assert!(s.events.for_conn(B).is_empty());
    s.router
        .reply(A, token, Some(json!({"applied": true})), None)
        .unwrap();
    assert_eq!(wait_reply(&command)["result"], json!({"applied": true}));
}

#[test]
fn reply_error_reaches_server() {
    let s = Session::setup("apply_edit", &[A]);
    let (_sink, token) = s.execute();
    s.router
        .reply(
            A,
            &token,
            None,
            Some(LspReplyError {
                code: -32603,
                message: "failed".into(),
            }),
        )
        .unwrap();
    assert_eq!(
        s.response("apply-1")["error"],
        json!({"code": -32603, "message": "failed"})
    );
}

#[test]
fn apply_edit_without_requester_is_rejected() {
    let s = Session::setup("unprompted_edit", &[A]);
    assert_eq!(
        s.response("spontaneous")["result"],
        json!({"applied": false, "failureReason": "no requesting client"})
    );
    assert!(s.events.for_conn(A).is_empty());
}

#[test]
fn apply_edit_owner_disconnect_rejects() {
    let s = Session::setup("apply_edit", &[A, B]);
    let (sink, token) = s.execute();
    s.router.conn_closed(A);
    assert_eq!(wait_reply(&sink)["result"], json!({"applied": false}));
    assert_eq!(
        s.router.reply(A, &token, None, None).unwrap_err().message,
        "not_found"
    );
    assert!(!s.instance.has_pending());
}

#[test]
fn reply_with_foreign_token_is_not_found() {
    let s = Session::setup("apply_edit", &[A, B]);
    let (sink, token) = s.execute();
    assert_eq!(
        s.router.reply(B, &token, None, None).unwrap_err().message,
        "not_found"
    );
    s.router
        .reply(A, &token, Some(json!({"applied": true})), None)
        .unwrap();
    assert_eq!(wait_reply(&sink)["result"]["applied"], true);
}

#[test]
fn configuration_is_answered_from_settings() {
    let s = Session::setup("ask_config", &[A]);
    assert_eq!(s.response("config")["result"], json!([42]));
}

#[test]
fn progress_reaches_all_openers_of_instance_docs() {
    let s = Session::setup("progress", &[A, B]);
    for conn in [A, B] {
        assert!(
            matches!(s.events.wait(conn), Event::Lsp { method, token: None, .. } if method == "$/progress")
        );
    }
    assert_eq!(s.response("progress")["result"], Value::Null);
}

#[test]
fn diagnostics_match_differently_encoded_uri() {
    let s = Session::setup("diag", &[A, B]);
    for conn in [A, B] {
        let Event::Lsp { params, .. } = s.events.wait(conn) else {
            panic!("expected diagnostics");
        };
        assert_eq!(params["uri"], file_uri(s.path.to_str().unwrap()));
        assert_eq!(s.router.last_diagnostics(&s.path), Some(params));
    }
}

#[test]
fn attached_resends_last_diagnostics_only_to_that_conn() {
    let s = Session::setup("diag", &[A]);
    let original = s.events.wait(A);
    s.docs.add(&s.path, &[A, B], 1, "x");
    s.router.attached(&s.path, B);
    assert_eq!(s.events.for_conn(B), vec![original]);
    assert_eq!(s.events.for_conn(A).len(), 1);
    s.router.doc_closed(&s.path);
    s.router.attached(&s.path, B);
    assert_eq!(s.events.for_conn(B).len(), 1);
}

#[test]
fn apply_edit_token_expires() {
    let s = Session::setup("apply_edit", &[A]);
    let (sink, token) = s.execute();
    let _next = s
        .router
        .sweep(std::time::Instant::now() + std::time::Duration::from_secs(61));
    assert_eq!(wait_reply(&sink)["result"], json!({"applied": false}));
    assert_eq!(
        s.router.reply(A, &token, None, None).unwrap_err().message,
        "not_found"
    );
}

#[test]
fn unknown_server_request_gets_method_not_found() {
    let s = Session::setup("unknown_request", &[A]);
    assert_eq!(s.response("unknown")["error"]["code"], -32601);
}
