//! Routes language server traffic to the owning RPC connections.

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant};

use krill_core::lsp::{client::workspace_folders, config::configuration_item};
use krill_protocol::{
    api::Event,
    errors,
    lsp::LspReplyError,
    rpc::RpcError,
    uri::{file_uri, path_of},
};
use serde_json::{Value, json};

use crate::editor::ConnId;

use super::instance::{Hooks, Instance, InstanceKey, Snapshot};

const DIAGNOSTICS: &str = "textDocument/publishDiagnostics";
const EDIT_TIMEOUT: Duration = Duration::from_mins(1);
const MAX_APPLY_EDITS: usize = 1024;

pub(crate) trait DocSource: Send + Sync {
    fn openers(&self, path: &Path) -> Vec<ConnId>;
    fn open_paths(&self) -> Vec<PathBuf>;
    fn text(&self, path: &Path) -> Option<(i64, String)>;
}

pub(crate) trait EventSink: Send + Sync {
    fn send_all(&self, connections: &[ConnId], event: &Event);
}

pub(crate) struct Router {
    pub(crate) docs: Arc<dyn DocSource>,
    events: Arc<dyn EventSink>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    documents: BTreeMap<PathBuf, Document>,
    instances: HashMap<InstanceKey, Registration>,
    replies: BTreeMap<String, ReplyToken>,
    sequence: u64,
}

struct Registration {
    serial: u64,
    retired: bool,
}

struct Document {
    key: InstanceKey,
    diagnostics: Option<Value>,
}

struct ReplyToken {
    instance: Weak<Instance>,
    serial: u64,
    owner: ConnId,
    id: Value,
    deadline: Instant,
}

impl Router {
    pub(crate) fn new(docs: Arc<dyn DocSource>, events: Arc<dyn EventSink>) -> Arc<Self> {
        Arc::new(Self {
            docs,
            events,
            state: Mutex::default(),
        })
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn register(&self, instance: &Instance) {
        let mut state = self.state();
        if state
            .instances
            .get(&instance.key)
            .is_none_or(|registered| registered.serial < instance.serial)
        {
            let _old = state.instances.insert(
                instance.key.clone(),
                Registration {
                    serial: instance.serial,
                    retired: false,
                },
            );
        }
    }

    pub(crate) fn retired(&self, instance: &Instance) {
        let mut state = self.state();
        if let Some(registered) = state.instances.get_mut(&instance.key)
            && registered.serial == instance.serial
        {
            registered.retired = true;
            for doc in state
                .documents
                .values_mut()
                .filter(|doc| doc.key == instance.key)
            {
                doc.diagnostics = None;
            }
        }
        state
            .replies
            .retain(|_, token| token.serial != instance.serial);
    }

    fn clear_diagnostics(&self, instance: &Instance) {
        self.retired(instance);
        let paths = {
            let state = self.state();
            if !state.is_registered(instance) {
                return;
            }
            state.paths_for(&instance.key)
        };
        for path in paths {
            // The document store can retire a server from inside an observer callback.
            let openers = self.docs.openers(&path);
            let state = self.state();
            if state.is_registered(instance)
                && state
                    .documents
                    .get(&path)
                    .is_some_and(|doc| doc.key == instance.key)
            {
                let params = json!({"uri": file_uri(&path.to_string_lossy()), "diagnostics": []});
                self.events
                    .send_all(&openers, &event(&instance.key, DIAGNOSTICS, params, None));
            }
        }
        let mut state = self.state();
        if state.is_registered(instance) {
            let _removed = state.instances.remove(&instance.key);
        }
    }

    pub(crate) fn track(&self, path: &Path, key: &InstanceKey) {
        let _old = self.state().documents.insert(
            path.into(),
            Document {
                key: key.clone(),
                diagnostics: None,
            },
        );
    }

    pub(crate) fn doc_closed(&self, path: &Path) {
        let _old = self.state().documents.remove(path);
    }

    pub(crate) fn attached(&self, path: &Path, conn: ConnId) {
        if let Some(doc) = self.state().documents.get(path)
            && let Some(params) = &doc.diagnostics
        {
            self.events
                .send_all(&[conn], &event(&doc.key, DIAGNOSTICS, params.clone(), None));
        }
    }

    #[cfg(test)]
    pub(crate) fn last_diagnostics(&self, path: &Path) -> Option<Value> {
        self.state().documents.get(path)?.diagnostics.clone()
    }

    pub(crate) fn reply(
        &self,
        conn: ConnId,
        token: &str,
        result: Option<Value>,
        error: Option<LspReplyError>,
    ) -> Result<(), RpcError> {
        let mut state = self.state();
        let which = state
            .replies
            .get(token)
            .filter(|pending| pending.owner == conn);
        let Some(which) = which else {
            return Err(not_found());
        };
        let expired = which.deadline <= Instant::now();
        let pending = state.replies.remove(token).ok_or_else(not_found)?;
        drop(state);
        if expired {
            pending.reject();
            return Err(not_found());
        }
        if !pending.respond(error.map_or_else(|| Ok(result.unwrap_or(Value::Null)), Err)) {
            return Err(not_found());
        }
        Ok(())
    }

    pub(crate) fn conn_closed(&self, conn: ConnId) {
        self.reject_where(|token| token.owner == conn);
    }

    pub(crate) fn sweep(&self, now: Instant) -> Option<Instant> {
        self.reject_where(|token| token.deadline <= now);
        self.state()
            .replies
            .values()
            .map(|token| token.deadline)
            .min()
    }

    fn reject_where(&self, select: impl Fn(&ReplyToken) -> bool) {
        let replies: Vec<_> = self
            .state()
            .replies
            .extract_if(.., |_, token| select(token))
            .collect();
        for (_, pending) in replies {
            pending.reject();
        }
    }

    fn apply_edit(&self, instance: &Arc<Instance>, id: Value, params: Value) {
        let mut state = self.state();
        let owner = instance
            .latest_requester()
            .filter(|_| state.is_active(instance));
        let Some(owner) = owner else {
            instance.respond(
                id,
                Ok(json!({"applied": false, "failureReason": "no requesting client"})),
            );
            return;
        };
        if state.replies.len() >= MAX_APPLY_EDITS {
            instance.respond(id, Ok(json!({"applied": false})));
            return;
        }
        state.sequence += 1;
        let token = format!("{}:{}", instance.serial, state.sequence);
        let _old = state.replies.insert(
            token.clone(),
            ReplyToken {
                instance: Arc::downgrade(instance),
                serial: instance.serial,
                owner,
                id,
                deadline: Instant::now() + EDIT_TIMEOUT,
            },
        );
        self.events.send_all(
            &[owner],
            &event(&instance.key, "workspace/applyEdit", params, Some(token)),
        );
    }

    fn all_openers(&self, instance: &Instance) -> Vec<ConnId> {
        let paths = self.paths(instance);
        paths
            .iter()
            .flat_map(|path| self.docs.openers(path))
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect()
    }

    fn paths(&self, instance: &Instance) -> Vec<PathBuf> {
        let state = self.state();
        if !state.is_active(instance) {
            return Vec::new();
        }
        state.paths_for(&instance.key)
    }

    fn broadcast(&self, instance: &Instance, method: &str, params: Value) {
        let connections = self.all_openers(instance);
        self.events
            .send_all(&connections, &event(&instance.key, method, params, None));
    }

    fn diagnostics(&self, instance: &Instance, mut params: Value) {
        let Some(path) = params.get("uri").and_then(Value::as_str).and_then(path_of) else {
            return;
        };
        let mut state = self.state();
        if !state.is_active(instance) {
            return;
        }
        let Some(doc) = state
            .documents
            .get_mut(&path)
            .filter(|doc| doc.key == instance.key)
        else {
            return;
        };
        if let Some(object) = params.as_object_mut() {
            let _uri = object.insert(
                "uri".into(),
                Value::String(file_uri(&path.to_string_lossy())),
            );
            if let Some(diagnostics) = object.get_mut("diagnostics").and_then(Value::as_array_mut) {
                diagnostics.truncate(1000);
            }
        }
        doc.diagnostics = Some(params.clone());
        // A connection attaching during publication can now replay the latest diagnostics.
        drop(state);
        let openers = self.docs.openers(&path);
        if self.state().is_active(instance) {
            self.events
                .send_all(&openers, &event(&instance.key, DIAGNOSTICS, params, None));
        }
    }
}

impl Hooks for Router {
    fn starting(&self, instance: &Arc<Instance>) {
        self.register(instance);
    }

    fn server_request(&self, instance: &Arc<Instance>, id: Value, method: &str, params: Value) {
        let response = match method {
            "workspace/applyEdit" => return self.apply_edit(instance, id, params),
            "workspace/configuration" => configuration(instance, &params),
            "window/workDoneProgress/create"
            | "client/registerCapability"
            | "client/unregisterCapability"
            | "window/showMessageRequest" => Value::Null,
            "workspace/workspaceFolders" => workspace_folders(&instance.key.root),
            "workspace/semanticTokens/refresh"
            | "workspace/inlayHint/refresh"
            | "workspace/codeLens/refresh"
            | "workspace/diagnostic/refresh" => {
                instance.respond(id, Ok(Value::Null));
                return self.broadcast(instance, method, params);
            }
            "window/showDocument" => json!({"success": false}),
            _ => {
                return instance.respond(
                    id,
                    Err(LspReplyError {
                        code: -32601,
                        message: "method not found".into(),
                    }),
                );
            }
        };
        instance.respond(id, Ok(response));
    }

    fn server_notification(&self, instance: &Arc<Instance>, method: &str, params: Value) {
        match method {
            DIAGNOSTICS => self.diagnostics(instance, params),
            "$/progress" | "window/showMessage" => self.broadcast(instance, method, params),
            _ => {}
        }
    }

    fn stopped(&self, instance: &Instance) {
        self.clear_diagnostics(instance);
    }

    fn documents(&self, instance: &Instance) -> Vec<Snapshot> {
        let paths: BTreeSet<_> = self.paths(instance).into_iter().collect();
        self.docs
            .open_paths()
            .into_iter()
            .filter(|path| paths.contains(path))
            .filter_map(|path| {
                let (version, text) = self.docs.text(&path)?;
                Some(Snapshot {
                    path,
                    version,
                    text,
                })
            })
            .collect()
    }
}

impl State {
    fn paths_for(&self, key: &InstanceKey) -> Vec<PathBuf> {
        self.documents
            .iter()
            .filter(|(_, doc)| &doc.key == key)
            .map(|(path, _)| path.clone())
            .collect()
    }

    fn is_registered(&self, instance: &Instance) -> bool {
        self.instances
            .get(&instance.key)
            .is_some_and(|registered| registered.serial == instance.serial)
    }

    fn is_active(&self, instance: &Instance) -> bool {
        self.instances
            .get(&instance.key)
            .is_some_and(|registered| registered.serial == instance.serial && !registered.retired)
    }
}

impl ReplyToken {
    fn respond(self, result: Result<Value, LspReplyError>) -> bool {
        if let Some(instance) = self
            .instance
            .upgrade()
            .filter(|instance| !instance.finished())
        {
            instance.respond(self.id, result);
            return true;
        }
        false
    }

    fn reject(self) {
        let _sent = self.respond(Ok(json!({"applied": false})));
    }
}

fn configuration(instance: &Instance, params: &Value) -> Value {
    Value::Array(
        params
            .get("items")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .map(|item| {
                configuration_item(
                    instance.settings.as_ref(),
                    item.get("section").and_then(Value::as_str),
                )
            })
            .collect(),
    )
}

fn event(key: &InstanceKey, method: &str, params: Value, token: Option<String>) -> Event {
    Event::Lsp {
        lang: key.lang.id().into(),
        root: key.root.to_string_lossy().into_owned(),
        method: method.into(),
        params,
        token,
    }
}

fn not_found() -> RpcError {
    RpcError {
        code: -32003,
        message: errors::NOT_FOUND.into(),
        data: None,
    }
}

#[cfg(test)]
pub(super) mod tests;
