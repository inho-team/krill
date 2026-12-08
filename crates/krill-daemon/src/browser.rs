//! Runs and reaps the helper commands for terminal-scoped browser sessions.

use std::collections::HashMap;
use std::env;
use std::ffi::OsString;
use std::io;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use krill_core::browser::{
    batch_annotates, command_error, command_tokens, isolated_environment, parse_batch, profile_key,
};
use krill_protocol::api::{Empty, TermId};
use krill_protocol::browser::{
    BrowserCloseParams, BrowserExecParams, BrowserExecResult, TIMEOUT_MS,
};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::paths::SessionPaths;
use crate::platform;
use crate::runtime::{Runtime, TermId as RuntimeTermId, diagnostic};

mod process;

const ADMIN_TIMEOUT: Duration = Duration::from_secs(5);
const SESSION_PREFIX: &str = "krill-t-";
type Sessions = HashMap<TermId, Arc<Mutex<u8>>>;

pub(crate) struct Browser {
    root: PathBuf,
    sockets: PathBuf,
    profiles: PathBuf,
    executable: OsString,
    compatible: OnceLock<Result<bool, io::Error>>,
    sessions: Mutex<Sessions>,
}

impl Browser {
    pub(crate) fn start(paths: &SessionPaths, runtime: &Runtime) -> Self {
        let root = std::path::absolute(&paths.root).unwrap_or_else(|_| paths.root.clone());
        let root = root.ancestors().nth(2).unwrap_or(&root).join("browser");
        let session = paths.root.file_name().unwrap_or_default();
        let browser = Self {
            sockets: root.join("sockets").join(session),
            profiles: root.join("profiles").join(session),
            root,
            executable: env::var_os("KRILL_AGENT_BROWSER")
                .unwrap_or_else(|| "agent-browser".into()),
            compatible: OnceLock::new(),
            sessions: Mutex::default(),
        };
        browser.sweep(|id| runtime.terminal(RuntimeTermId(id)).is_ok());
        browser
    }

    pub(crate) fn exec(
        &self,
        runtime: &Runtime,
        params: BrowserExecParams,
    ) -> Result<BrowserExecResult, RpcError> {
        let BrowserExecParams {
            terminal,
            commands,
            timeout_ms,
        } = params;
        let slot = self.session(runtime, terminal)?;
        let mut timeouts = lock(&slot);
        let _term = runtime
            .terminal(RuntimeTermId(terminal))
            .map_err(RpcError::from)?;
        self.execute(terminal, commands, timeout_ms, &mut timeouts)
    }

    fn execute(
        &self,
        terminal: TermId,
        commands: Vec<Vec<String>>,
        timeout_ms: Option<u64>,
        timeouts: &mut u8,
    ) -> Result<BrowserExecResult, RpcError> {
        let mut commands: Vec<_> = commands
            .into_iter()
            .map(|tokens| {
                let mut tokens = tokens.into_iter();
                tokens.next().map_or_else(Vec::new, |command| {
                    command_tokens(&command, tokens.collect())
                })
            })
            .collect();
        if commands.is_empty() || commands.iter().any(Vec::is_empty) || timeout_ms == Some(0) {
            return Err(RpcError::with_next(
                -32602,
                errors::INVALID_PARAMS,
                "krill browser --help",
            ));
        }
        self.ensure_compatible()?;
        let profile = self.profiles.join(profile_key(terminal));
        platform::private_dir(&profile).map_err(|error| command_error(&error.to_string()))?;
        let session = session_name(terminal);
        let mut command = self.command();
        let _command = command
            .args(["--session", &session, "--profile"])
            .arg(profile);
        if batch_annotates(&mut commands) {
            let _command = command.arg("--annotate");
        }
        let _command = command.args(["batch", "--json"]);
        let input =
            serde_json::to_vec(&commands).map_err(|error| command_error(&error.to_string()))?;
        let timeout = Duration::from_millis(timeout_ms.unwrap_or(TIMEOUT_MS).min(TIMEOUT_MS));
        let output = process::run(&mut command, &input, timeout);
        if output
            .as_ref()
            .is_err_and(|error| error.kind() == io::ErrorKind::TimedOut)
        {
            *timeouts += 1;
            if *timeouts == 3 {
                *timeouts = 0;
                self.close_best_effort(terminal);
            }
            return Err(RpcError::with_next(
                -32003,
                errors::TIMEOUT,
                "krill browser snapshot",
            ));
        }
        *timeouts = 0;
        let output = output.map_err(|error| command_error(&error.to_string()))?;
        let results = parse_batch(&output.stdout, &output.stderr)?;
        if results.len() != commands.len() {
            return Err(command_error(
                "agent-browser returned the wrong number of batch results",
            ));
        }
        Ok(BrowserExecResult { results })
    }

    pub(crate) fn close(
        &self,
        runtime: &Runtime,
        params: BrowserCloseParams,
    ) -> Result<Empty, RpcError> {
        let slot = self.session(runtime, params.terminal)?;
        let mut timeouts = lock(&slot);
        let _term = runtime
            .terminal(RuntimeTermId(params.terminal))
            .map_err(RpcError::from)?;
        self.ensure_compatible()?;
        self.close_session(&session_name(params.terminal))?;
        *timeouts = 0;
        Ok(Empty {})
    }

    pub(crate) fn terminal_removed(&self, terminal: TermId) {
        let slot = lock(&self.sessions).remove(&terminal);
        let _guard = slot.as_deref().map(lock);
        if self.sockets.is_dir() && (slot.is_some() || self.list_sessions().contains(&terminal)) {
            self.close_best_effort(terminal);
        }
    }

    fn session(&self, runtime: &Runtime, terminal: TermId) -> Result<Arc<Mutex<u8>>, RpcError> {
        let mut sessions = lock(&self.sessions);
        let _term = runtime
            .terminal(RuntimeTermId(terminal))
            .map_err(RpcError::from)?;
        Ok(Arc::clone(sessions.entry(terminal).or_default()))
    }

    fn command(&self) -> Command {
        let config = self.sockets.join("config.json");
        let mut command = Command::new(&self.executable);
        let _command =
            command
                .env_clear()
                .envs(isolated_environment(env::vars_os(), &config, &self.sockets));
        command
    }

    fn prepare(&self) -> io::Result<()> {
        platform::private_dir(&self.root)?;
        platform::private_dir(&self.sockets)?;
        std::fs::write(self.sockets.join("config.json"), "{}")
    }

    fn ensure_compatible(&self) -> Result<(), RpcError> {
        let compatible = self.compatible.get_or_init(|| {
            self.prepare()?;
            Ok(self.admin(&["--version"]).is_ok_and(|output| {
                output.success && supported_version(&String::from_utf8_lossy(&output.stdout))
            }))
        });
        if *compatible
            .as_ref()
            .map_err(|error| command_error(&error.to_string()))?
        {
            Ok(())
        } else {
            Err(RpcError::with_next(
                -32003,
                errors::BROWSER_UNAVAILABLE,
                "npm install -g agent-browser@0.43",
            ))
        }
    }

    fn admin(&self, args: &[&str]) -> io::Result<process::Output> {
        process::run(self.command().args(args), &[], ADMIN_TIMEOUT)
    }

    fn sweep(&self, is_live: impl Fn(TermId) -> bool) {
        if !self.sockets.is_dir() || self.prepare().is_err() {
            return;
        }
        for terminal in self.list_sessions() {
            if !is_live(terminal) {
                self.close_best_effort(terminal);
            }
        }
    }

    fn list_sessions(&self) -> Vec<TermId> {
        let Ok(output) = self.admin(&["session", "list", "--json"]) else {
            return Vec::new();
        };
        if !output.success {
            return Vec::new();
        }
        let envelope = serde_json::from_slice::<Value>(&output.stdout).unwrap_or_default();
        envelope
            .pointer("/data/sessions")
            .and_then(Value::as_array)
            .into_iter()
            .flatten()
            .filter_map(|name| {
                let name = name.as_str()?;
                let terminal = name.strip_prefix(SESSION_PREFIX)?.parse().ok()?;
                (name == session_name(terminal)).then_some(terminal)
            })
            .collect()
    }

    fn close_best_effort(&self, terminal: TermId) {
        if let Err(error) = self.close_session(&session_name(terminal)) {
            diagnostic(format_args!(
                "cannot close browser session for terminal {terminal}: {}",
                error.message
            ));
        }
    }

    fn close_session(&self, session: &str) -> Result<(), RpcError> {
        let output = self
            .admin(&["--session", session, "close", "--json"])
            .map_err(|error| command_error(&error.to_string()))?;
        if output.success {
            return Ok(());
        }
        parse_batch(&output.stdout, &output.stderr).map(|_| ())
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn session_name(terminal: TermId) -> String {
    format!("{SESSION_PREFIX}{terminal}")
}

fn supported_version(version: &str) -> bool {
    version
        .trim()
        .strip_prefix("agent-browser 0.43.")
        .is_some_and(|patch| !patch.is_empty() && patch.bytes().all(|byte| byte.is_ascii_digit()))
}
