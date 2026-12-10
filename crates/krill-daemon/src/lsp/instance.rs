//! One LSP client session and its multiplexed application requests.

use std::collections::VecDeque;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{
    Arc, Condvar, Mutex, MutexGuard, PoisonError,
    atomic::{AtomicU64, Ordering},
};
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::{
    errors,
    lsp::{Lang, LspReplyError, LspState},
    rpc::RpcError,
    text::Change,
};
use serde_json::{Map, Value, json};

use crate::{editor::ConnId, runtime::diagnostic, server::DeferredReply};

pub(crate) use self::document::Snapshot;

use self::{
    document::DocumentJob,
    pending::{Entry, Pending},
};

mod document;
mod pending;
#[cfg(test)]
mod tests;
mod transport;

const QUEUE_LIMIT: usize = 1024;
const INITIALIZE_TIMEOUT: Duration = Duration::from_mins(1);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Clone, Debug, Eq, Hash, PartialEq)]
pub(crate) struct InstanceKey {
    pub(crate) root: PathBuf,
    pub(crate) lang: Lang,
}

pub(crate) struct StartSpec {
    pub(crate) argv: Vec<String>,
    pub(crate) name: String,
    pub(crate) env: Vec<(String, String)>,
    pub(crate) init_options: Option<Value>,
    pub(crate) settings: Option<Value>,
    pub(crate) log: PathBuf,
}

pub(crate) trait Hooks: Send + Sync {
    fn starting(&self, _instance: &Arc<Instance>) {}
    fn server_request(&self, _instance: &Arc<Instance>, _id: Value, _method: &str, _params: Value) {
    }
    fn server_notification(&self, _instance: &Arc<Instance>, _method: &str, _params: Value) {}
    fn ready(&self, _instance: &Instance) {}
    fn stopped(&self, _instance: &Instance) {}
    fn exited(&self, _instance: &Arc<Instance>, _during_init: bool) {}
    fn documents(&self, _instance: &Instance) -> Vec<Snapshot> {
        Vec::new()
    }
}

pub(crate) struct Instance {
    pub(crate) key: InstanceKey,
    pub(crate) serial: u64,
    pub(crate) settings: Option<Value>,
    name: String,
    pub(crate) hooks: Arc<dyn Hooks>,
    started: Instant,
    session: Mutex<Session>,
    wake: Condvar,
}

#[derive(Default)]
struct Session {
    pid: Option<u32>,
    caps: Option<Value>,
    initialize: Option<Value>,
    disconnected: bool,
    phase: Phase,
    shutdown_ack: bool,
    seq: i64,
    pending: Pending,
    queue: VecDeque<Job>,
    control: VecDeque<Value>,
    resync: bool,
}

#[derive(Default, PartialEq)]
enum Phase {
    #[default]
    Active,
    Stopping,
    Aborting,
    Finished,
}

enum Job {
    Message(Value),
    Request(i64, Value),
    Document(DocumentJob),
    Resync,
}

impl Instance {
    #[cfg(test)]
    pub(crate) fn start(
        key: InstanceKey,
        spec: StartSpec,
        hooks: Arc<dyn Hooks>,
    ) -> io::Result<Arc<Self>> {
        Self::start_after(key, spec, hooks, Vec::new())
    }

    pub(crate) fn start_after(
        key: InstanceKey,
        mut spec: StartSpec,
        hooks: Arc<dyn Hooks>,
        retiring: Vec<Arc<Self>>,
    ) -> io::Result<Arc<Self>> {
        static SERIAL: AtomicU64 = AtomicU64::new(1);
        let instance = Arc::new(Self {
            key,
            serial: SERIAL.fetch_add(1, Ordering::Relaxed),
            settings: spec.settings.take(),
            name: std::mem::take(&mut spec.name),
            hooks,
            started: Instant::now(),
            session: Mutex::default(),
            wake: Condvar::new(),
        });
        let worker = Arc::clone(&instance);
        let _writer = thread::Builder::new()
            .name("lsp-writer".into())
            .spawn(move || {
                // The new process may start only after each evicted process is reaped.
                for instance in retiring {
                    instance.wait_finished();
                }
                worker.run(&spec);
            })?;
        Ok(instance)
    }

    fn run(self: &Arc<Self>, spec: &StartSpec) {
        let initialized = match transport::run(self, spec) {
            Ok(initialized) => initialized,
            Err(error) => {
                if self.session().phase != Phase::Stopping {
                    diagnostic(format_args!("language server {}: {error}", self.name));
                }
                self.session().caps.is_some()
            }
        };
        self.finish(initialized);
    }

    fn session(&self) -> MutexGuard<'_, Session> {
        self.session.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn finish(self: &Arc<Self>, initialized: bool) {
        self.hooks.stopped(self);
        let mut state = self.session();
        state.queue.clear();
        state.control.clear();
        state.phase = Phase::Finished;
        for entry in state.pending.drain() {
            entry.reply.send(Err(unavailable("server_exited")));
        }
        drop(state);
        self.wake.notify_all();
        self.hooks.exited(self, !initialized);
    }

    pub(crate) fn request(
        &self,
        conn: ConnId,
        request_id: &str,
        method: &str,
        params: Value,
        reply: DeferredReply,
    ) {
        let mut state = self.session();
        if state.phase != Phase::Active || state.disconnected {
            reply.send(Err(unavailable("server_exited")));
            return;
        }
        if state.full() {
            reply.send(Err(unavailable("busy")));
            return;
        }
        state.seq += 1;
        let id = state.seq;
        state.pending.insert(
            id,
            Entry {
                key: (conn, request_id.into()),
                reply,
                deadline: Instant::now() + REQUEST_TIMEOUT,
                sent: false,
                prefer_apply_edit: matches!(
                    method,
                    "workspace/executeCommand" | "codeAction/resolve"
                ),
            },
        );
        let mut message = method_message(method, params);
        let _old = message.insert("id".into(), id.into());
        state
            .queue
            .push_back(Job::Request(id, Value::Object(message)));
        self.wake.notify_all();
    }

    pub(crate) fn has_request(&self, conn: ConnId, request_id: &str) -> bool {
        self.session().pending.id(conn, request_id).is_some()
    }

    pub(crate) fn cancel(&self, conn: ConnId, request_id: &str) -> bool {
        let mut state = self.session();
        let Some(id) = state.pending.id(conn, request_id) else {
            return false;
        };
        state.cancel(id, cancelled());
        self.wake.notify_all();
        true
    }

    pub(crate) fn cancel_conn(&self, conn: ConnId) {
        let mut state = self.session();
        for id in state.pending.for_conn(conn) {
            state.cancel(id, cancelled());
        }
        self.wake.notify_all();
    }

    pub(crate) fn latest_requester(&self) -> Option<ConnId> {
        self.session().pending.latest_requester()
    }

    pub(crate) fn respond(&self, id: Value, result: Result<Value, LspReplyError>) {
        let mut state = self.session();
        let (field, value) = match result {
            Ok(result) => ("result", result),
            Err(error) => ("error", json!(error)),
        };
        state.control(Value::Object(Map::from_iter([
            ("jsonrpc".into(), "2.0".into()),
            ("id".into(), id),
            (field.into(), value),
        ])));
        self.wake.notify_all();
    }

    pub(crate) fn notify(&self, method: &str, params: Value) {
        self.enqueue(Job::Message(notification(method, params)));
    }

    fn enqueue(&self, job: Job) {
        let mut state = self.session();
        if state.phase != Phase::Active {
            return;
        }
        if !state.full() {
            state.queue.push_back(job);
        } else if matches!(job, Job::Document(_)) {
            state.discard_queue();
            state.resync = true;
        }
        self.wake.notify_all();
    }

    pub(crate) fn did_open(&self, path: &Path, language: &str, version: i64, text: &str) {
        self.enqueue(Job::Document(DocumentJob::Open {
            path: path.into(),
            language: language.into(),
            version,
            text: text.into(),
        }));
    }

    pub(crate) fn did_open_current(
        &self,
        path: &Path,
        current: impl FnOnce() -> Option<(i64, String)> + Send + 'static,
    ) {
        self.enqueue(Job::Document(DocumentJob::OpenCurrent(
            path.into(),
            Box::new(current),
        )));
    }

    pub(crate) fn did_change(
        &self,
        path: &Path,
        version: i64,
        changes: &[Change],
        current: impl FnOnce() -> Option<(i64, String)> + Send + 'static,
    ) {
        self.enqueue(Job::Document(DocumentJob::Change {
            path: path.into(),
            version,
            changes: changes.to_vec(),
            current: Box::new(current),
        }));
    }

    pub(crate) fn did_close(&self, path: &Path) {
        self.enqueue(Job::Document(DocumentJob::Close(path.into())));
    }

    pub(crate) fn did_save(&self, path: &Path) {
        self.enqueue(Job::Document(DocumentJob::Save(path.into())));
    }

    pub(crate) fn sweep(&self, now: Instant) -> Option<Instant> {
        let mut state = self.session();
        if state.phase == Phase::Active
            && state.caps.is_none()
            && now >= self.started + INITIALIZE_TIMEOUT
        {
            state.phase = Phase::Aborting;
        }
        for id in state.pending.expired(now) {
            state.cancel(id, lsp_error("timeout"));
        }
        self.wake.notify_all();
        state.pending.next_deadline()
    }

    pub(crate) fn server_name(&self) -> &str {
        &self.name
    }

    pub(crate) fn capabilities(&self) -> Option<Value> {
        let state = self.session();
        if state.phase == Phase::Active {
            state.caps.clone()
        } else {
            None
        }
    }

    pub(crate) fn state(&self) -> LspState {
        let state = self.session();
        if state.phase == Phase::Finished || state.phase == Phase::Aborting {
            LspState::Failed
        } else if state.phase == Phase::Stopping {
            LspState::Stopping
        } else if state.caps.is_some() {
            LspState::Running
        } else {
            LspState::Starting
        }
    }

    pub(crate) fn pid(&self) -> Option<u32> {
        self.session().pid
    }

    pub(crate) fn footprint_bytes(&self) -> u64 {
        self.pid().map_or(0, super::process::footprint_bytes)
    }

    pub(crate) fn has_pending(&self) -> bool {
        !self.session().pending.is_empty()
    }

    pub(crate) fn finished(&self) -> bool {
        self.session().phase == Phase::Finished
    }

    pub(crate) fn begin_shutdown(&self) {
        let mut state = self.session();
        if state.phase == Phase::Finished {
            return;
        }
        state.phase = Phase::Stopping;
        state.queue.clear();
        state.control.clear();
        for entry in state.pending.drain() {
            entry.reply.send(Err(unavailable("stopping")));
        }
        self.wake.notify_all();
    }

    pub(crate) fn shutdown(&self) {
        self.begin_shutdown();
        self.wait_finished();
    }

    fn wait_finished(&self) {
        let _state = self
            .wake
            .wait_while(self.session(), |state| state.phase != Phase::Finished)
            .unwrap_or_else(PoisonError::into_inner);
    }

    fn take_job(&self) -> Option<Job> {
        let mut state = self.session();
        if state.phase != Phase::Active || state.disconnected {
            return None;
        }
        if let Some(control) = state.control.pop_front() {
            return Some(Job::Message(control));
        }
        if std::mem::take(&mut state.resync) {
            return Some(Job::Resync);
        }
        let job = state.queue.pop_front()?;
        match job {
            Job::Request(id, message) if state.pending.mark_sent(id) => Some(Job::Message(message)),
            Job::Request(..) => None,
            other => Some(other),
        }
    }
}

impl Session {
    fn full(&self) -> bool {
        self.queue.len() + self.control.len() >= QUEUE_LIMIT
    }

    fn control(&mut self, message: Value) {
        if self.phase != Phase::Active {
            return;
        }
        if self.full() {
            if self.queue.is_empty() {
                self.phase = Phase::Aborting;
                return;
            }
            self.discard_queue();
            self.resync = true;
        }
        self.control.push_back(message);
    }

    fn cancel(&mut self, id: i64, error: RpcError) {
        let Some(entry) = self.pending.remove(id) else {
            return;
        };
        if entry.sent {
            self.control(notification("$/cancelRequest", json!({"id": id})));
        } else {
            self.queue
                .retain(|job| !matches!(job, Job::Request(queued, _) if *queued == id));
        }
        entry.reply.send(Err(error));
    }

    fn discard_queue(&mut self) {
        for job in self.queue.drain(..) {
            if let Job::Request(id, _) = job
                && let Some(entry) = self.pending.remove(id)
            {
                entry.reply.send(Err(unavailable("busy")));
            }
        }
    }
}

pub(crate) fn unavailable(reason: &str) -> RpcError {
    rpc_error(errors::LSP_UNAVAILABLE, Some(json!({"reason": reason})))
}

fn lsp_error(reason: &str) -> RpcError {
    rpc_error(errors::LSP_ERROR, Some(json!({"reason": reason})))
}

fn cancelled() -> RpcError {
    rpc_error(errors::LSP_CANCELLED, None)
}

fn rpc_error(message: &str, data: Option<Value>) -> RpcError {
    RpcError {
        code: -32000,
        message: message.into(),
        data,
    }
}

fn notification(method: &str, params: Value) -> Value {
    Value::Object(method_message(method, params))
}

fn method_message(method: &str, params: Value) -> Map<String, Value> {
    Map::from_iter([
        ("jsonrpc".into(), "2.0".into()),
        ("method".into(), method.into()),
        ("params".into(), params),
    ])
}
