//! Agent CLI update checks and background updater runs.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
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
    /// An update of the same agent is already running.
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
}

#[derive(Default)]
struct State {
    running: BTreeSet<UpdateAgent>,
    last: BTreeMap<UpdateAgent, RunOutcome>,
    latest: BTreeMap<UpdateAgent, (Instant, Result<String, String>)>,
}

impl AgentUpdates {
    pub(crate) fn new(runtime: &Arc<Runtime>) -> Self {
        Self {
            inner: Arc::new(Inner {
                runtime: Arc::downgrade(runtime),
                state: Mutex::default(),
            }),
        }
    }

    /// Describes every supported agent, probing them in parallel.
    pub(crate) fn check(&self, path: Option<String>) -> CheckResult {
        let path = search_path(path);
        let agents = thread::scope(|scope| {
            let probes: Vec<_> = UpdateAgent::ALL
                .iter()
                .map(|&agent| {
                    let path = &path;
                    scope.spawn(move || self.inner.describe(agent, path))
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
        let path = search_path(path);
        let mut described = self.inner.describe(agent, &path);
        let binary = described.binary.clone().ok_or(RunError::NotInstalled)?;
        let args = match &described.plan {
            Some(UpdatePlan::Run { args }) => args.clone(),
            Some(UpdatePlan::Manual { command }) => return Err(RunError::Manual(command.clone())),
            None => return Err(RunError::NotInstalled),
        };
        if !self.inner.lock().running.insert(agent) {
            return Err(RunError::Running);
        }
        let inner = Arc::clone(&self.inner);
        let before = described.installed.clone();
        let started = thread::Builder::new()
            .name("core-agent-update".into())
            .spawn(move || inner.update(agent, &binary, &args, &path, before));
        if let Err(error) = started {
            let _removed = self.inner.lock().running.remove(&agent);
            return Err(RunError::Unavailable(error.to_string()));
        }
        self.inner.changed(agent, true);
        described.running = true;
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
            running: state.running.contains(&agent),
            last_run: state.last.get(&agent).cloned(),
            error: Some(error.to_owned()),
        }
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
            running: state.running.contains(&agent),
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
        before: Option<String>,
    ) {
        let finished = agent_cli::run_updater(binary, args, path);
        let after = agent_cli::probe_version(binary, path).ok();
        let updated = matches!((&after, &before), (Some(after), Some(before)) if agent_cli::newer(after, before));
        let outcome = match finished {
            Ok(finished) => RunOutcome {
                before,
                after,
                updated,
                exit_code: finished.exit_code,
                timed_out: finished.timed_out,
                output: finished.output,
                finished_ms: crate::runtime::now_ms(),
            },
            Err(error) => {
                diagnostic(format_args!(
                    "cannot run {} updater: {error}",
                    agent.command()
                ));
                RunOutcome {
                    before,
                    after,
                    updated: false,
                    exit_code: None,
                    timed_out: false,
                    output: error.to_string(),
                    finished_ms: crate::runtime::now_ms(),
                }
            }
        };
        {
            let mut state = self.lock();
            let _running = state.running.remove(&agent);
            let _previous = state.last.insert(agent, outcome);
        }
        self.changed(agent, false);
    }
}

fn search_path(path: Option<String>) -> OsString {
    path.map(OsString::from)
        .or_else(agent_cli::login_path)
        .or_else(|| std::env::var_os("PATH"))
        .unwrap_or_default()
}

fn claude_config() -> PathBuf {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".claude")))
        .unwrap_or_default()
}
