//! Agent CLI update checks and background updater runs.

use std::collections::BTreeMap;
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock, Weak};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::agent_cli;
use krill_protocol::agent_update::{AgentCli, CheckResult, RunOutcome, UpdateAgent, UpdatePlan};

use crate::runtime::{Runtime, diagnostic};

/// Published versions are looked up at most this often, as in orca.
const LATEST_TTL: Duration = Duration::from_hours(1);
/// Set to skip release lookups, for tests.
const OFFLINE: &str = "KRILL_AGENT_UPDATE_OFFLINE";
/// A failed lookup is retried sooner than a successful one is refreshed.
const FAILURE_TTL: Duration = Duration::from_mins(5);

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
    state: Mutex<State>,
    probes: RwLock<()>,
}

#[derive(Default)]
struct State {
    running: Option<Box<AgentCli>>,
    last: BTreeMap<UpdateAgent, RunOutcome>,
    latest: BTreeMap<UpdateAgent, (Instant, Result<String, String>)>,
}

impl AgentUpdates {
    pub(crate) fn new(runtime: &Arc<Runtime>) -> Self {
        Self {
            inner: Arc::new(Inner {
                runtime: Arc::downgrade(runtime),
                state: Mutex::default(),
                probes: RwLock::default(),
            }),
        }
    }

    /// Describes every supported agent, probing them in parallel.
    pub(crate) fn check(&self, path: Option<&str>) -> CheckResult {
        let path = search_path(path);
        let _probes = self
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
        CheckResult { agents }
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
        let observed = agent_cli::find(agent, &path)
            .ok_or_else(|| format!("{} is missing from PATH after updating", agent.command()))
            .and_then(|binary| agent_cli::probe_version(&binary, &path));
        {
            let mut state = self.lock();
            let Some(started) = state.running.take() else {
                return;
            };
            let outcome = outcome(started.installed, started.latest, observed, finished);
            let _previous = state.last.insert(agent, outcome);
            self.changed(agent, false);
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
