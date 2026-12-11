//! Workspace ownership, server limits, and the document observer.

use std::collections::{BTreeMap, HashMap, HashSet, VecDeque};
use std::fs;
use std::os::unix::fs::MetadataExt as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use krill_core::editor::file::hash;
use krill_core::lsp::{
    config::{self, LangConfig},
    discover::{Found, child_env, find, load_shell_env, path_var_of},
    root::workspace_root,
    servers::spec,
};
use krill_protocol::{
    errors,
    lsp::{
        Lang, LspReplyError, LspRequestParams, LspServer, LspState, LspStatusResult, LspTarget,
        lang_of, language_id,
    },
    rpc::RpcError,
    text::Change,
};
use serde_json::{Value, json};

use crate::{
    editor::{ConnId, docs::DocObserver},
    runtime::diagnostic,
    server::DeferredReply,
};

use super::{
    instance::{Hooks, Instance, InstanceKey, Snapshot, StartSpec, unavailable},
    routing::{DocSource, EventSink, Router},
};

#[cfg(test)]
mod tests;
mod timer;

const MAX_SERVERS: usize = 3;
const IDLE: Duration = Duration::from_mins(10);
const CRASH_WINDOW: Duration = Duration::from_mins(5);
const BACKOFF: [Duration; 3] = [
    Duration::from_secs(1),
    Duration::from_secs(5),
    Duration::from_secs(30),
];

pub(crate) struct LspPaths {
    pub(crate) config: Option<PathBuf>,
    pub(crate) shell_env: PathBuf,
    pub(crate) data: PathBuf,
    pub(crate) logs: PathBuf,
    pub(crate) home: PathBuf,
}

pub(crate) struct Manager {
    paths: LspPaths,
    state: Mutex<State>,
    hooks: Arc<Lifecycle>,
    timer: Arc<timer::Timer>,
}

struct Lifecycle {
    manager: Weak<Manager>,
    router: Arc<Router>,
}

#[derive(Default)]
struct State {
    slots: HashMap<InstanceKey, Slot>,
    doc_keys: BTreeMap<PathBuf, InstanceKey>,
    roots: HashMap<(PathBuf, Lang), PathBuf>,
    evicted: HashSet<InstanceKey>,
    retiring: Vec<Arc<Instance>>,
    stopping: bool,
}

struct Slot {
    name: String,
    phase: Phase,
    last_used: Instant,
    last_used_ms: i64,
    idle: Duration,
    crashes: VecDeque<Instant>,
    attempts: usize,
    running_since: Option<Instant>,
}

enum Phase {
    Live(Arc<Instance>),
    Restarting(Instant),
    Failed,
}

impl Manager {
    pub(crate) fn new(
        paths: LspPaths,
        docs: Arc<dyn DocSource>,
        events: Arc<dyn EventSink>,
    ) -> Arc<Self> {
        let router = Router::new(docs, events);
        Arc::new_cyclic(|manager| Self {
            paths,
            state: Mutex::default(),
            hooks: Arc::new(Lifecycle {
                manager: manager.clone(),
                router,
            }),
            timer: Arc::default(),
        })
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wake(&self) {
        self.timer.notify();
    }

    fn timer_needed(&self) -> bool {
        let state = self.state();
        !state.slots.is_empty() || !state.retiring.is_empty()
    }

    pub(crate) fn request(&self, conn: ConnId, request: LspRequestParams, reply: DeferredReply) {
        let LspRequestParams {
            request_id,
            target,
            method,
            params,
        } = request;
        let mut state = self.state();
        if state
            .slots
            .values()
            .filter_map(Slot::live)
            .any(|instance| instance.has_request(conn, &request_id))
        {
            reply.send(Err(error(errors::REQUEST_CONFLICT, None)));
            return;
        }
        let outcome = state
            .target_key(&target)
            .and_then(|key| self.ensure(&mut state, &key, None));
        match outcome {
            Ok(instance) => {
                if let Some(slot) = state.slots.get_mut(&instance.key) {
                    slot.touch();
                }
                instance.request(conn, &request_id, &method, params, reply);
                self.wake();
            }
            Err(error) => reply.send(Err(error)),
        }
    }

    pub(crate) fn conn_has_doc_in(&self, conn: ConnId, lang: Lang, root: &Path) -> bool {
        let key = InstanceKey {
            lang: lang.server_lang(),
            root: root.into(),
        };
        let paths = self.state().paths_for(&key);
        paths
            .iter()
            .any(|path| self.hooks.router.docs.openers(path).contains(&conn))
    }

    pub(crate) fn cancel(&self, conn: ConnId, request_id: &str) {
        let state = self.state();
        let _cancelled = state
            .slots
            .values()
            .filter_map(Slot::live)
            .any(|instance| instance.cancel(conn, request_id));
    }

    pub(crate) fn notify(
        &self,
        target: &LspTarget,
        method: &str,
        params: Value,
    ) -> Result<(), RpcError> {
        if matches!(
            method,
            "$/cancelRequest" | "initialize" | "initialized" | "shutdown" | "exit"
        ) || method.starts_with("textDocument/did")
        {
            return Err(error(errors::INVALID_PARAMS, None));
        }
        let state = self.state();
        let key = state.target_key(target)?;
        if let Some(instance) = state.slots.get(&key).and_then(Slot::live) {
            instance.notify(method, params);
        }
        Ok(())
    }

    pub(crate) fn reply(
        &self,
        conn: ConnId,
        token: &str,
        result: Option<Value>,
        error: Option<LspReplyError>,
    ) -> Result<(), RpcError> {
        self.hooks.router.reply(conn, token, result, error)
    }

    pub(crate) fn status(&self) -> LspStatusResult {
        let mut servers: Vec<_> = self
            .state()
            .slots
            .iter()
            .map(|(key, slot)| (slot.describe(key), slot.live().cloned()))
            .collect();
        servers.sort_by(|(a, _), (b, _)| (&a.root, &a.lang).cmp(&(&b.root, &b.lang)));
        let servers = servers
            .into_iter()
            .map(|(mut status, instance)| {
                if let Some(instance) = instance {
                    status.footprint_bytes = instance.footprint_bytes();
                }
                status
            })
            .collect();
        LspStatusResult { servers }
    }

    pub(crate) fn stop(&self, lang: Lang, root: &Path) -> Result<(), RpcError> {
        let key = InstanceKey {
            lang: lang.server_lang(),
            root: root.into(),
        };
        let mut state = self.state();
        let _evicted = state.evicted.remove(&key);
        let slot = state
            .slots
            .remove(&key)
            .ok_or_else(|| error(errors::NOT_FOUND, None))?;
        let instance = self.retire(&mut state, slot);
        drop(state);
        if let Some(instance) = instance {
            instance.shutdown();
        }
        self.wake();
        Ok(())
    }

    pub(crate) fn conn_closed(&self, conn: ConnId) {
        let state = self.state();
        for instance in state.slots.values().filter_map(Slot::live) {
            instance.cancel_conn(conn);
        }
        drop(state);
        self.hooks.router.conn_closed(conn);
        self.wake();
    }

    pub(crate) fn stop_all(&self) {
        let mut state = self.state();
        state.stopping = true;
        for (_, slot) in std::mem::take(&mut state.slots) {
            let _stopping = self.retire(&mut state, slot);
        }
        let instances = std::mem::take(&mut state.retiring);
        drop(state);
        for instance in instances {
            instance.shutdown();
        }
        self.wake();
    }

    fn retire(&self, state: &mut State, slot: Slot) -> Option<Arc<Instance>> {
        let Phase::Live(instance) = slot.phase else {
            return None;
        };
        instance.begin_shutdown();
        self.hooks.router.retired(&instance);
        state.retiring.push(instance.clone());
        Some(instance)
    }

    pub(crate) fn tick(&self, now: Instant) -> Option<Instant> {
        let mut state = self.state();
        state.retiring.retain(|instance| !instance.finished());
        let mut next = self.hooks.router.sweep(now);
        let keys: Vec<_> = state.slots.keys().cloned().collect();
        for key in keys {
            next = earlier(next, self.tick_slot(&mut state, &key, now));
        }
        next
    }

    fn tick_slot(&self, state: &mut State, key: &InstanceKey, now: Instant) -> Option<Instant> {
        let open = state.has_documents(key);
        let slot = state.slots.get_mut(key)?;
        let stable = slot.reset_if_stable(now);
        let pending = slot.live().and_then(|instance| instance.sweep(now));
        if !open && slot.live().is_none_or(|instance| !instance.has_pending()) {
            let idle = slot.idle_deadline();
            if now >= idle {
                let slot = state.slots.remove(key)?;
                let _retired = self.retire(state, slot);
                return None;
            }
            return earlier(earlier(pending, stable), Some(idle));
        }
        if let Phase::Restarting(when) = slot.phase {
            if now < when {
                return Some(when);
            }
            let _restarted = self.restart(state, key, now);
        }
        earlier(pending, stable)
    }

    fn ensure(
        &self,
        state: &mut State,
        key: &InstanceKey,
        fresh: Option<&Path>,
    ) -> Result<Arc<Instance>, RpcError> {
        if state.stopping {
            return Err(unavailable("stopping"));
        }
        if let Some(slot) = state.slots.get(key) {
            let now = Instant::now();
            return match &slot.phase {
                Phase::Live(instance) if !instance.finished() => Ok(Arc::clone(instance)),
                Phase::Restarting(when) if now >= *when => self.restart(state, key, now),
                Phase::Live(_) | Phase::Restarting(_) => Err(unavailable("restarting")),
                Phase::Failed => Err(unavailable("failed")),
            };
        }
        self.launch(state, key, fresh)
    }

    fn launch(
        &self,
        state: &mut State,
        key: &InstanceKey,
        skip: Option<&Path>,
    ) -> Result<Arc<Instance>, RpcError> {
        let config = config::load(self.paths.config.as_deref())
            .map_err(|err| reason_detail("config_invalid", &err))?;
        let start = self.start_spec(
            key,
            config.langs.get(&key.lang).or_else(|| {
                (key.lang == Lang::Typescript)
                    .then(|| config.langs.get(&Lang::Javascript))
                    .flatten()
            }),
        )?;
        state.retiring.retain(|instance| !instance.finished());
        let limit = config.max_servers.min(MAX_SERVERS);
        while state.slots.len() >= limit {
            let Some(oldest) = state
                .slots
                .iter()
                .min_by_key(|(key, slot)| {
                    let busy = state.has_documents(key)
                        || slot.live().is_some_and(|instance| instance.has_pending());
                    (busy, slot.last_used)
                })
                .map(|(key, _)| key.clone())
            else {
                break;
            };
            let Some(slot) = state.slots.remove(&oldest) else {
                break;
            };
            if state.has_documents(&oldest) {
                let _recorded = state.evicted.insert(oldest);
            }
            let _evicted = self.retire(state, slot);
        }
        let instance = Instance::start_after(
            key.clone(),
            start,
            self.hooks.clone(),
            state.retiring.clone(),
        )
        .map_err(|err| reason_detail("spawn_failed", &err))?;
        for path in state
            .paths_for(key)
            .into_iter()
            .filter(|path| Some(path.as_path()) != skip)
        {
            self.open_current(&instance, &path);
        }
        let slot = Slot::new(&instance, config.idle.min(IDLE));
        let _old = state.slots.insert(key.clone(), slot);
        let _evicted = state.evicted.remove(key);
        self.timer.start(&self.hooks.manager);
        Ok(instance)
    }

    fn start_spec(
        &self,
        key: &InstanceKey,
        config: Option<&LangConfig>,
    ) -> Result<StartSpec, RpcError> {
        let snapshot = load_shell_env(&self.paths.shell_env).unwrap_or_else(|err| {
            diagnostic(format_args!(
                "cannot read language server shell environment: {err}"
            ));
            None
        });
        let daemon: Vec<_> = std::env::vars_os()
            .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)))
            .collect();
        let env = child_env(snapshot.as_deref(), &daemon, &self.paths.home);
        let command = config.and_then(|lang| lang.command.as_deref());
        let server = spec(key.lang);
        let (argv, name) = match find(server, command, path_var_of(&env)) {
            Found::Command { argv, name } => (argv, name),
            Found::NotInstalled { hint, tried } => return Err(not_installed(&hint, &tried)),
        };
        if command.is_none()
            && key.lang == Lang::Rust
            && let Some(program) = argv.first()
            && rustup_proxy_missing(Path::new(program), &key.root, &env)
        {
            return Err(not_installed(server.install_hint, &[name]));
        }
        let digest = hash(key.root.as_os_str().as_encoded_bytes());
        let short = digest.get(..12).unwrap_or(&digest);
        let tag = format!("{}-{short}", key.lang.id());
        let log = self.paths.logs.join(format!("{tag}.log"));
        let data = self.paths.data.join(tag);
        let argv = argv
            .into_iter()
            .map(|arg| match arg.as_str() {
                "{data}" => data.to_string_lossy().into_owned(),
                "{logs}" => self.paths.logs.to_string_lossy().into_owned(),
                _ => arg,
            })
            .collect();
        fs::create_dir_all(&data)
            .and_then(|()| fs::create_dir_all(&self.paths.logs))
            .map_err(|err| reason_detail("spawn_failed", &err))?;
        Ok(StartSpec {
            argv,
            name,
            env,
            init_options: config.and_then(|lang| lang.init_options.clone()),
            settings: config.and_then(|lang| lang.settings.clone()),
            log,
        })
    }

    fn restart(
        &self,
        state: &mut State,
        key: &InstanceKey,
        now: Instant,
    ) -> Result<Arc<Instance>, RpcError> {
        let mut slot = state
            .slots
            .remove(key)
            .ok_or_else(|| unavailable("restarting"))?;
        let attempts = slot.attempts;
        let crashes = std::mem::take(&mut slot.crashes);
        match self.launch(state, key, None) {
            Ok(instance) => {
                if let Some(new) = state.slots.get_mut(key) {
                    new.crashes = crashes;
                    new.attempts = attempts;
                }
                Ok(instance)
            }
            Err(err) => {
                diagnostic(format_args!(
                    "cannot restart language server: {}",
                    err.message
                ));
                slot.crashes = crashes;
                slot.failed(now);
                let _old = state.slots.insert(key.clone(), slot);
                self.wake();
                Err(err)
            }
        }
    }

    fn on_exit(&self, instance: &Instance) {
        let mut state = self.state();
        let key = &instance.key;
        let slot = state.slots.get_mut(key).filter(|slot| slot.owns(instance));
        if let Some(slot) = slot {
            slot.failed(Instant::now());
        }
        self.wake();
    }

    fn opened_document(&self, path: &Path, text: Option<(i64, &str)>) {
        let Some(lang) = lang_of(&path.to_string_lossy()).map(Lang::server_lang) else {
            return;
        };
        let mut state = self.state();
        if state.stopping {
            return;
        }
        let folder = path.parent().unwrap_or(path).to_path_buf();
        let root = state
            .roots
            .entry((folder, lang))
            .or_insert_with(|| workspace_root(path, lang, &self.paths.home))
            .clone();
        let key = InstanceKey { root, lang };
        let _old = state.doc_keys.insert(path.into(), key.clone());
        self.hooks.router.track(path, &key);
        if state
            .slots
            .get(&key)
            .is_some_and(|slot| matches!(slot.phase, Phase::Failed))
        {
            let _failed = state.slots.remove(&key);
        }
        match self.ensure(&mut state, &key, Some(path)) {
            Ok(instance) => {
                if let Some(slot) = state.slots.get_mut(&key) {
                    slot.touch();
                }
                if let Some((version, text)) = text
                    && let Some(language) = language_id(&path.to_string_lossy())
                {
                    instance.did_open(path, language, version, text);
                } else {
                    self.open_current(&instance, path);
                }
            }
            Err(error) => diagnostic(format_args!(
                "language server {}: {}",
                lang.id(),
                error.message
            )),
        }
    }

    fn open_current(&self, instance: &Instance, path: &Path) {
        let docs = self.hooks.router.docs.clone();
        let snapshot = path.to_path_buf();
        instance.did_open_current(path, move || docs.text(&snapshot));
    }
}

fn not_installed(hint: &str, tried: &[String]) -> RpcError {
    error(
        errors::LSP_NOT_INSTALLED,
        Some(json!({"install": hint, "tried": tried})),
    )
}

fn rustup_proxy_missing(program: &Path, root: &Path, env: &[(String, String)]) -> bool {
    let rustup = program.with_file_name("rustup");
    let (Ok(analyzer), Ok(manager)) = (fs::metadata(program), fs::metadata(&rustup)) else {
        return false;
    };
    if (analyzer.dev(), analyzer.ino()) != (manager.dev(), manager.ino()) {
        return false;
    }
    // Rustup's proxy can exist without a component for the workspace's selected toolchain.
    Command::new(rustup)
        .args(["which", "rust-analyzer"])
        .current_dir(root)
        .env_clear()
        .envs(env.iter().map(|(key, value)| (key, value)))
        .env("RUSTUP_AUTO_INSTALL", "0")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|status| !status.success())
}

impl DocObserver for Manager {
    fn opened(&self, path: &Path, version: i64, text: &str) {
        self.opened_document(path, Some((version, text)));
    }

    fn changed(&self, path: &Path, version: i64, changes: &[Change]) {
        let mut state = self.state();
        let Some(key) = state.doc_keys.get(path).cloned() else {
            return;
        };
        if state.evicted.contains(&key) {
            // Opening from the store includes this edit and any others made before launch.
            if let Err(error) = self.ensure(&mut state, &key, None) {
                diagnostic(format_args!(
                    "language server {}: {}",
                    key.lang.id(),
                    error.message
                ));
            }
            return;
        }
        if let Some(slot) = state.slots.get_mut(&key) {
            slot.touch();
            if let Some(instance) = slot.live() {
                let docs = self.hooks.router.docs.clone();
                let snapshot = path.to_path_buf();
                instance.did_change(path, version, changes, move || docs.text(&snapshot));
            }
        }
    }

    fn closed(&self, path: &Path) {
        let mut state = self.state();
        let Some(key) = state.doc_keys.remove(path) else {
            return;
        };
        self.hooks.router.doc_closed(path);
        if !state.has_documents(&key) {
            let _evicted = state.evicted.remove(&key);
        }
        if let Some(parent) = path.parent()
            && !state
                .doc_keys
                .iter()
                .any(|(doc, other)| doc.parent() == Some(parent) && key.lang == other.lang)
        {
            let _root = state.roots.remove(&(parent.to_path_buf(), key.lang));
        }
        if let Some(slot) = state.slots.get_mut(&key) {
            slot.touch();
            if let Some(instance) = slot.live() {
                instance.did_close(path);
            }
        }
        self.wake();
    }

    fn saved(&self, path: &Path) {
        let state = self.state();
        if let Some(instance) = state
            .doc_keys
            .get(path)
            .and_then(|key| state.slots.get(key))
            .and_then(Slot::live)
        {
            instance.did_save(path);
        }
    }

    fn renamed(&self, from: &Path, to: &Path) {
        self.closed(from);
        self.opened_document(to, None);
    }

    fn attached(&self, path: &Path, conn: ConnId) {
        self.hooks.router.attached(path, conn);
    }
}

impl Hooks for Lifecycle {
    fn starting(&self, instance: &Arc<Instance>) {
        self.router.starting(instance);
    }

    fn server_request(&self, instance: &Arc<Instance>, id: Value, method: &str, params: Value) {
        self.router.server_request(instance, id, method, params);
        if let Some(manager) = self.manager.upgrade() {
            manager.wake();
        }
    }

    fn server_notification(&self, instance: &Arc<Instance>, method: &str, params: Value) {
        self.router.server_notification(instance, method, params);
    }

    fn ready(&self, instance: &Instance) {
        if let Some(manager) = self.manager.upgrade() {
            let mut state = manager.state();
            if let Some(slot) = state
                .slots
                .get_mut(&instance.key)
                .filter(|slot| slot.owns(instance))
            {
                slot.running_since = Some(Instant::now());
            }
            manager.wake();
        }
    }

    fn stopped(&self, instance: &Instance) {
        self.router.stopped(instance);
    }

    fn exited(&self, instance: &Arc<Instance>, _during_init: bool) {
        if let Some(manager) = self.manager.upgrade() {
            manager.on_exit(instance);
        }
    }

    fn documents(&self, instance: &Instance) -> Vec<Snapshot> {
        self.router.documents(instance)
    }
}

impl State {
    fn has_documents(&self, key: &InstanceKey) -> bool {
        self.doc_keys.values().any(|doc_key| doc_key == key)
    }

    fn paths_for(&self, key: &InstanceKey) -> Vec<PathBuf> {
        self.doc_keys
            .iter()
            .filter(|(_, doc_key)| *doc_key == key)
            .map(|(path, _)| path.clone())
            .collect()
    }

    fn target_key(&self, target: &LspTarget) -> Result<InstanceKey, RpcError> {
        match target {
            LspTarget::Path { path } => {
                if lang_of(path).is_none() {
                    return Err(unavailable("unsupported_language"));
                }
                self.doc_keys
                    .get(Path::new(path))
                    .cloned()
                    .ok_or_else(|| error(errors::DOC_NOT_OPEN, None))
            }
            LspTarget::Workspace { lang, root } => {
                let lang = lang
                    .parse::<Lang>()
                    .map_err(|()| error(errors::INVALID_PARAMS, None))?
                    .server_lang();
                Ok(InstanceKey {
                    root: root.into(),
                    lang,
                })
            }
        }
    }
}

impl Slot {
    fn new(instance: &Arc<Instance>, idle: Duration) -> Self {
        Self {
            name: instance.server_name().into(),
            phase: Phase::Live(instance.clone()),
            idle,
            last_used: Instant::now(),
            last_used_ms: unix_ms(),
            crashes: VecDeque::new(),
            attempts: 0,
            running_since: None,
        }
    }

    fn live(&self) -> Option<&Arc<Instance>> {
        match &self.phase {
            Phase::Live(instance) => Some(instance),
            Phase::Restarting(_) | Phase::Failed => None,
        }
    }

    fn owns(&self, instance: &Instance) -> bool {
        self.live()
            .is_some_and(|live| live.serial == instance.serial)
    }

    fn idle_deadline(&self) -> Instant {
        let idle = self.last_used + self.idle;
        if self.live().is_none()
            && let Some(crashed) = self.crashes.back()
        {
            return idle.max(*crashed + CRASH_WINDOW);
        }
        idle
    }

    fn reset_if_stable(&mut self, now: Instant) -> Option<Instant> {
        let deadline = self.running_since? + CRASH_WINDOW;
        if self.attempts == 0 {
            return None;
        }
        if now < deadline {
            return Some(deadline);
        }
        self.attempts = 0;
        self.crashes.clear();
        None
    }

    fn touch(&mut self) {
        self.last_used = Instant::now();
        self.last_used_ms = unix_ms();
    }

    fn failed(&mut self, now: Instant) {
        let _stable = self.reset_if_stable(now);
        self.running_since = None;
        self.crashes
            .retain(|time| now.saturating_duration_since(*time) < CRASH_WINDOW);
        self.crashes.push_back(now);
        self.phase = if self.crashes.len() >= 3 {
            Phase::Failed
        } else {
            let delay = BACKOFF
                .get(self.attempts)
                .copied()
                .unwrap_or(Duration::from_secs(30));
            self.attempts = self.attempts.saturating_add(1);
            Phase::Restarting(now + delay)
        };
    }

    fn describe(&self, key: &InstanceKey) -> LspServer {
        let (state, pid, capabilities) = match &self.phase {
            Phase::Live(instance) => (instance.state(), instance.pid(), instance.capabilities()),
            Phase::Restarting(_) => (LspState::Restarting, None, None),
            Phase::Failed => (LspState::Failed, None, None),
        };
        LspServer {
            lang: key.lang.id().into(),
            root: key.root.to_string_lossy().into_owned(),
            server: self.name.clone(),
            pid,
            footprint_bytes: 0,
            state,
            last_used: self.last_used_ms,
            capabilities,
        }
    }
}

fn unix_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

fn earlier(a: Option<Instant>, b: Option<Instant>) -> Option<Instant> {
    a.into_iter().chain(b).min()
}

fn error(message: &str, data: Option<Value>) -> RpcError {
    let code = match message {
        errors::INVALID_PARAMS => -32602,
        errors::DOC_NOT_OPEN | errors::NOT_FOUND | errors::REQUEST_CONFLICT => -32003,
        _ => -32000,
    };
    RpcError {
        code,
        message: message.into(),
        data,
    }
}

fn reason_detail(reason: &str, detail: &impl std::fmt::Display) -> RpcError {
    error(
        errors::LSP_UNAVAILABLE,
        Some(json!({"reason": reason, "detail": detail.to_string()})),
    )
}
