//! Agent CLI update checks and background updater runs.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::PathBuf;
#[cfg(unix)]
use std::sync::Condvar;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

use krill_ai::agent_cli;
use krill_protocol::agent_update::{AgentCli, CheckResult, RunOutcome, UpdateAgent, UpdatePlan};

use crate::runtime::{Runtime, diagnostic};
use crate::server::Server;

/// Published versions are looked up at most this often, as in orca.
const LATEST_TTL: Duration = Duration::from_hours(1);
/// Set to skip release lookups, for tests.
const OFFLINE: &str = "KRILL_AGENT_UPDATE_OFFLINE";
/// A failed lookup is retried sooner than a successful one is refreshed.
const FAILURE_TTL: Duration = Duration::from_mins(5);
#[cfg(unix)]
const FACTS_SHUTDOWN_TIMEOUT: Duration = Duration::from_secs(5);

/// Why an update run could not start.
#[derive(Debug, Eq, PartialEq)]
pub(crate) enum RunError {
    /// The CLI was not found on the search path.
    NotInstalled,
    /// A package manager owns the install; the user runs this command.
    Manual(String),
    /// Another agent CLI update is already running.
    Running,
    /// The daemon is shutting down or a thread could not start.
    Unavailable(String),
}

/// Shared state for checks and runs; runs outlive the request that started them.
pub(crate) struct AgentUpdates {
    inner: Arc<Inner>,
}

struct Inner {
    runtime: Weak<Runtime>,
    #[cfg(unix)]
    server: Weak<Server>,
    #[cfg(unix)]
    host_facts: FactsGate,
    state: Mutex<State>,
    probes: RwLock<()>,
}

#[derive(Default)]
struct State {
    running: Option<Box<AgentCli>>,
    last: BTreeMap<UpdateAgent, RunOutcome>,
    latest: BTreeMap<UpdateAgent, (Instant, Result<String, String>)>,
    #[cfg(unix)]
    installed: [Option<ObservedCli>; UpdateAgent::ALL.len()],
}

#[cfg(unix)]
#[derive(Default)]
struct FactsGate {
    state: Mutex<FactsState>,
    drained: Condvar,
}

#[cfg(unix)]
#[derive(Default)]
struct FactsState {
    active: usize,
    closed: bool,
}

#[cfg(unix)]
struct FactsWrite<'a>(&'a FactsGate);

#[cfg(unix)]
impl FactsGate {
    fn lock(&self) -> MutexGuard<'_, FactsState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn enter(&self) -> Option<FactsWrite<'_>> {
        let mut state = self.lock();
        if state.closed {
            return None;
        }
        state.active += 1;
        Some(FactsWrite(self))
    }

    fn close(&self, timeout: Duration) -> bool {
        let mut state = self.lock();
        state.closed = true;
        let (state, _) = self
            .drained
            .wait_timeout_while(state, timeout, |state| state.active != 0)
            .unwrap_or_else(PoisonError::into_inner);
        state.active == 0
    }
}

#[cfg(unix)]
impl Drop for FactsWrite<'_> {
    fn drop(&mut self) {
        let mut state = self.0.lock();
        state.active -= 1;
        if state.active == 0 {
            self.0.drained.notify_all();
        }
    }
}

/// An observed executable and its version, if the existing probe recognized it.
#[cfg(unix)]
#[derive(Clone, Copy)]
pub(crate) struct ObservedCli {
    version: [u8; 62],
    len: u8,
}

#[cfg(unix)]
impl ObservedCli {
    fn from_version(version: Option<&str>) -> Self {
        let mut record = Self {
            version: [0; 62],
            len: 0,
        };
        if let Some(version) = version
            && let Some(bytes) = record.version.get_mut(..version.len())
        {
            bytes.copy_from_slice(version.as_bytes());
            record.len = u8::try_from(bytes.len()).unwrap_or_default();
        }
        record
    }

    /// Returns the last known parsed version for this executable.
    pub(crate) fn version(&self) -> Option<&str> {
        let bytes = self.version.get(..usize::from(self.len))?;
        (!bytes.is_empty())
            .then(|| std::str::from_utf8(bytes).ok())
            .flatten()
    }
}

impl AgentUpdates {
    pub(crate) fn new(runtime: &Arc<Runtime>, server: &Weak<Server>) -> Self {
        #[cfg(not(unix))]
        let _ = server;
        Self {
            inner: Arc::new(Inner {
                runtime: Arc::downgrade(runtime),
                #[cfg(unix)]
                server: server.clone(),
                #[cfg(unix)]
                host_facts: FactsGate::default(),
                state: Mutex::default(),
                probes: RwLock::default(),
            }),
        }
    }

    /// Describes every supported agent, probing them in parallel.
    pub(crate) fn check(&self, path: Option<&str>) -> CheckResult {
        let path = search_path(path);
        let probes = self
            .inner
            .probes
            .read()
            .unwrap_or_else(PoisonError::into_inner);
        let agents = thread::scope(|scope| {
            let probes: Vec<_> = UpdateAgent::ALL
                .iter()
                .map(|&agent| {
                    let path = &path;
                    scope.spawn(move || self.inner.check_one(agent, path))
                })
                .collect();
            probes
                .into_iter()
                .zip(UpdateAgent::ALL)
                .map(|(probe, agent)| {
                    probe
                        .join()
                        .unwrap_or_else(|_| self.inner.failed(agent, "version probe panicked"))
                })
                .collect()
        });
        drop(probes);
        #[cfg(unix)]
        self.inner.refresh_host_facts();
        CheckResult { agents }
    }

    /// Reads existing probe observations without inspecting the filesystem or starting a process.
    #[cfg(unix)]
    pub(crate) fn known_installed(&self) -> impl Iterator<Item = (UpdateAgent, ObservedCli)> {
        self.inner.known_installed()
    }

    /// Closes the facts gate and gives in-flight writes time to finish before shutdown.
    #[cfg(unix)]
    pub(crate) fn stop_host_facts(&self) {
        if !self.inner.host_facts.close(FACTS_SHUTDOWN_TIMEOUT) {
            diagnostic(format_args!(
                "timed out waiting for agent update host facts at shutdown"
            ));
        }
    }

    /// Starts an agent's own updater and returns its state with `running` set.
    pub(crate) fn run(
        &self,
        agent: UpdateAgent,
        path: Option<String>,
    ) -> Result<AgentCli, RunError> {
        // An installer can only reserve the gate after the existing probes finish.
        let _probes = self
            .inner
            .probes
            .write()
            .unwrap_or_else(PoisonError::into_inner);
        if self.inner.lock().running.is_some() {
            return Err(RunError::Running);
        }
        let initial_path = search_path(path.as_deref());
        let mut described = self.inner.describe(agent, &initial_path);
        let binary = described.binary.clone().ok_or(RunError::NotInstalled)?;
        let args = match &described.plan {
            Some(UpdatePlan::Run { args }) => args.clone(),
            Some(UpdatePlan::Manual { command }) => return Err(RunError::Manual(command.clone())),
            None => return Err(RunError::NotInstalled),
        };
        described.running = true;
        // Completed output is already retained in State::last.
        let last_run = described.last_run.take();
        self.inner.lock().running = Some(Box::new(described.clone()));
        described.last_run = last_run;
        self.inner.changed(agent, true);
        let inner = Arc::clone(&self.inner);
        let started = thread::Builder::new()
            .name("core-agent-update".into())
            .spawn(move || inner.update(agent, &binary, &args, &initial_path, path.as_deref()));
        if let Err(error) = started {
            self.inner.lock().running = None;
            self.inner.changed(agent, false);
            return Err(RunError::Unavailable(error.to_string()));
        }
        Ok(described)
    }
}

impl Inner {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn changed(&self, agent: UpdateAgent, running: bool) {
        if let Some(runtime) = self.runtime.upgrade() {
            runtime.agent_update_changed(agent, running);
        }
    }

    #[cfg(unix)]
    fn known_installed(&self) -> impl Iterator<Item = (UpdateAgent, ObservedCli)> + use<> {
        let installed = self.lock().installed;
        UpdateAgent::ALL
            .into_iter()
            .zip(installed)
            .filter_map(|(agent, observation)| observation.map(|observation| (agent, observation)))
    }

    #[cfg(unix)]
    fn refresh_host_facts(&self) {
        let Some(_write) = self.host_facts.enter() else {
            return;
        };
        let writer = self
            .server
            .upgrade()
            .as_deref()
            .map(crate::share::host_ref::FactsWriter::new);
        if let Some(writer) = writer {
            writer.write(self.known_installed());
        }
    }

    fn failed(&self, agent: UpdateAgent, error: &str) -> AgentCli {
        let state = self.lock();
        AgentCli {
            agent,
            binary: None,
            installed: None,
            latest: None,
            update_available: false,
            plan: None,
            running: false,
            last_run: state.last.get(&agent).cloned(),
            error: Some(error.to_owned()),
        }
    }

    fn check_one(&self, agent: UpdateAgent, path: &OsString) -> AgentCli {
        let state = self.lock();
        if let Some(running) = &state.running {
            let binary = agent_cli::find(agent, path);
            if running.agent == agent && running.binary == binary {
                let mut current = (**running).clone();
                current.last_run = state.last.get(&agent).cloned();
                return current;
            }
            return AgentCli {
                agent,
                binary,
                installed: None,
                latest: state
                    .latest
                    .get(&agent)
                    .and_then(|(_, version)| version.as_ref().ok())
                    .cloned(),
                update_available: false,
                plan: None,
                running: running.agent == agent,
                last_run: state.last.get(&agent).cloned(),
                error: Some("version probe deferred while an updater is running".to_owned()),
            };
        }
        drop(state);
        self.describe(agent, path)
    }

    fn describe(&self, agent: UpdateAgent, path: &OsString) -> AgentCli {
        let Some(binary) = agent_cli::find(agent, path) else {
            #[cfg(unix)]
            self.lock().observe(agent, None);
            let mut absent = self.failed(agent, "");
            absent.error = None;
            return absent;
        };
        let version = agent_cli::probe_version(&binary, path);
        let real = binary.canonicalize().unwrap_or_else(|_| binary.clone());
        let installed = version.as_ref().ok().cloned();
        let latest = self.latest(agent);
        let plan = agent_cli::plan(agent, installed.as_deref(), &real);
        let update_available = matches!((&latest, &installed), (Ok(latest), Some(installed)) if agent_cli::newer(latest, installed));
        let error = version.err().or_else(|| latest.as_ref().err().cloned());
        let state = self.lock();
        #[cfg(unix)]
        let mut state = state;
        #[cfg(unix)]
        state.observe(agent, Some(ObservedCli::from_version(installed.as_deref())));
        AgentCli {
            agent,
            binary: Some(binary),
            installed,
            latest: latest.ok(),
            update_available,
            plan: Some(plan),
            running: false,
            last_run: state.last.get(&agent).cloned(),
            error,
        }
    }

    fn latest(&self, agent: UpdateAgent) -> Result<String, String> {
        if let Some((at, result)) = self.lock().latest.get(&agent) {
            let ttl = if result.is_ok() {
                LATEST_TTL
            } else {
                FAILURE_TTL
            };
            if at.elapsed() < ttl {
                return result.clone();
            }
        }
        // Tests run offline; release lookups would otherwise reach the network.
        let result = if std::env::var_os(OFFLINE).is_some() {
            Err("release lookup disabled".to_owned())
        } else {
            agent_cli::latest(agent, &claude_config())
        };
        let _previous = self
            .lock()
            .latest
            .insert(agent, (Instant::now(), result.clone()));
        result
    }

    fn update(
        &self,
        agent: UpdateAgent,
        binary: &std::path::Path,
        args: &[String],
        path: &OsString,
        explicit_path: Option<&str>,
    ) {
        let finished = agent_cli::run_updater(binary, args, path);
        let path = search_path(explicit_path);
        let found = agent_cli::find(agent, &path);
        let observed = found
            .as_ref()
            .ok_or_else(|| format!("{} is missing from PATH after updating", agent.command()))
            .and_then(|binary| agent_cli::probe_version(binary, &path));
        {
            let mut state = self.lock();
            let Some(started) = state.running.take() else {
                return;
            };
            #[cfg(unix)]
            state.observe(
                agent,
                found
                    .as_ref()
                    .map(|_| ObservedCli::from_version(observed.as_ref().ok().map(String::as_str))),
            );
            let outcome = outcome(started.installed, started.latest, observed, finished);
            let _previous = state.last.insert(agent, outcome);
            self.changed(agent, false);
        }
        #[cfg(unix)]
        self.refresh_host_facts();
    }
}

#[cfg(unix)]
impl State {
    fn observe(&mut self, agent: UpdateAgent, value: Option<ObservedCli>) {
        if let Some(slot) = UpdateAgent::ALL
            .iter()
            .zip(&mut self.installed)
            .find_map(|(&candidate, slot)| (candidate == agent).then_some(slot))
        {
            *slot = value;
        }
    }
}

fn outcome(
    before: Option<String>,
    target: Option<String>,
    observed: Result<String, String>,
    finished: std::io::Result<agent_cli::Finished>,
) -> RunOutcome {
    let (exit_code, timed_out, output) = match finished {
        Ok(finished) => (finished.exit_code, finished.timed_out, finished.output),
        Err(error) => {
            diagnostic(format_args!("cannot run agent updater: {error}"));
            (None, false, error.to_string())
        }
    };
    let (after, verification_error) = match (observed, &target) {
        (Ok(after), Some(expected)) if &after == expected => (Some(after), None),
        (Ok(after), Some(expected)) => {
            let message = format!("expected version {expected}, found {after} on PATH");
            (Some(after), Some(message))
        }
        (Ok(after), None) => (Some(after), Some("target version is unknown".to_owned())),
        (Err(error), _) => (None, Some(error)),
    };
    let updated = !timed_out
        && exit_code == Some(0)
        && verification_error.is_none()
        && matches!((&after, &before), (Some(after), Some(before)) if agent_cli::newer(after, before));
    RunOutcome {
        before,
        after,
        target,
        verification_error,
        updated,
        exit_code,
        timed_out,
        output,
        finished_ms: crate::runtime::now_ms(),
    }
}

fn search_path(path: Option<&str>) -> OsString {
    path.map(OsString::from)
        .or_else(krill_core::platform::login_path)
        .or_else(|| std::env::var_os("PATH"))
        .unwrap_or_default()
}

fn claude_config() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".claude")))
        .unwrap_or_default()
}

#[cfg(all(unix, test))]
mod host_facts_tests {
    use std::collections::BTreeMap;
    use std::mem::size_of;
    use std::sync::{Mutex, RwLock, Weak};
    use std::time::{Duration, Instant};

    use krill_protocol::agent_update::{AgentCli, RunOutcome, UpdateAgent};

    use super::{FactsGate, Inner, ObservedCli};
    use crate::runtime::Runtime;

    #[test]
    fn facts_shutdown_deadline_rejects_new_writes() {
        let gate = FactsGate::default();
        let progressing = gate.enter().unwrap();
        assert!(!gate.close(Duration::from_millis(10)));
        assert!(gate.enter().is_none());
        drop(progressing);
        assert!(gate.close(Duration::ZERO));
    }

    #[test]
    fn facts_bookkeeping_has_a_fixed_allocation_budget() {
        struct PreviousState {
            _running: Option<Box<AgentCli>>,
            _last: BTreeMap<UpdateAgent, RunOutcome>,
            _latest: BTreeMap<UpdateAgent, (Instant, Result<String, String>)>,
        }
        struct PreviousInner {
            _runtime: Weak<Runtime>,
            _state: Mutex<PreviousState>,
            _probes: RwLock<()>,
        }
        let before = size_of::<PreviousInner>();
        let after = size_of::<Inner>();
        assert_eq!(
            size_of::<[Option<ObservedCli>; UpdateAgent::ALL.len()]>(),
            192
        );
        assert!(
            after - before <= 256,
            "agent update allocation grew from {before} to {after} bytes"
        );
        eprintln!("agent update allocation before={before} bytes after={after} bytes");
    }
}
