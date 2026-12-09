//! Starts agent terminals for bots by running `krill agent launch` as a child process.
//!
//! Preparing an agent (hooks, private agent home, trust, captured shell environment) belongs
//! to the CLI, so the daemon reuses it instead of duplicating it.

use std::ffi::OsString;
use std::fmt;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStderr, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_core::bots::registry::BotAgent;
use serde_json::Value;

/// How long one launch may take before the child is killed.
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(30);
const POLL: Duration = Duration::from_millis(20);
/// Replaces the launcher binary in integration tests only; production never sets it.
const TEST_LAUNCHER: &str = "KRILL_TEST_LAUNCHER";
/// Snapshot variables that describe the shell's own krill terminal, not the new one.
const STALE_ENV: [&str; 3] = ["KRILL_TERMINAL_ID", "KRILL_WORKTREE", TEST_LAUNCHER];

static NEXT_PROMPT: AtomicU64 = AtomicU64::new(0);

/// What to launch for a bot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct LaunchSpec {
    /// Agent program.
    pub(crate) agent: BotAgent,
    /// Working directory of the new terminal, unless `worktree` is given.
    pub(crate) cwd: PathBuf,
    /// Managed worktree selector the CLI resolves into the working directory instead of `cwd`.
    pub(crate) worktree: Option<String>,
    /// Terminal label.
    pub(crate) label: String,
    /// Agent conversation to resume.
    pub(crate) resume: Option<String>,
    /// First prompt for the agent.
    pub(crate) prompt: Option<String>,
    /// Model override.
    pub(crate) model: Option<String>,
    /// Variables added after the bot's environment snapshot.
    pub(crate) extra_env: Vec<(String, String)>,
}

/// Why a launch failed.
#[derive(Debug)]
pub(crate) enum LaunchError {
    /// The bot has no captured shell environment.
    EnvMissing,
    /// The launcher could not be started.
    Spawn(io::Error),
    /// The launcher ran but did not report a terminal.
    Failed(String),
}

impl fmt::Display for LaunchError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EnvMissing => f.write_str("the bot has no captured shell environment"),
            Self::Spawn(error) => write!(f, "cannot start krill: {error}"),
            Self::Failed(message) => write!(f, "krill agent launch failed: {message}"),
        }
    }
}

/// Launches an agent terminal and returns its id.
///
/// The child runs with a cleared environment holding only `env` followed by
/// `spec.extra_env`, so launchd's narrow `PATH` never leaks into the agent.
///
/// # Errors
///
/// Returns [`LaunchError::EnvMissing`] for an empty `env`, [`LaunchError::Spawn`] when the
/// launcher or the prompt file cannot be created, and [`LaunchError::Failed`] when the launcher
/// fails, times out after 30 seconds, or prints no terminal id.
pub(crate) fn launch(spec: &LaunchSpec, env: &[(String, String)]) -> Result<i64, LaunchError> {
    if env.is_empty() {
        return Err(LaunchError::EnvMissing);
    }
    let program = program().map_err(LaunchError::Spawn)?;
    let prompt = spec
        .prompt
        .as_deref()
        .map(PromptFile::write)
        .transpose()
        .map_err(LaunchError::Spawn)?;
    let child = Command::new(program)
        .args(arguments(
            spec,
            prompt.as_ref().map(|file| file.0.as_path()),
        ))
        .env_clear()
        .envs(child_env(env, &spec.extra_env))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(LaunchError::Spawn)?;
    let output = finish(child)?;
    drop(prompt);
    terminal_id(&output)
}

/// Returns the snapshot without stale krill variables, followed by the extra variables.
fn child_env<'a>(
    env: &'a [(String, String)],
    extra: &'a [(String, String)],
) -> impl Iterator<Item = (&'a str, &'a str)> {
    env.iter()
        .filter(|(name, _)| !STALE_ENV.contains(&name.as_str()))
        .chain(extra)
        .map(|(name, value)| (name.as_str(), value.as_str()))
}

/// Returns the launcher: `krill` next to the daemon executable.
fn program() -> io::Result<PathBuf> {
    if let Some(path) = std::env::var_os(TEST_LAUNCHER).filter(|path| !path.is_empty()) {
        return Ok(PathBuf::from(path));
    }
    let executable = std::env::current_exe()?;
    let dir = executable
        .parent()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "daemon directory is unknown"))?;
    Ok(dir.join(format!("krill{}", std::env::consts::EXE_SUFFIX)))
}

/// Builds the `krill agent launch` arguments.
fn arguments(spec: &LaunchSpec, prompt_file: Option<&Path>) -> Vec<OsString> {
    let place: [OsString; 2] = match &spec.worktree {
        Some(selector) => ["--worktree".into(), selector.into()],
        None => ["--cwd".into(), spec.cwd.clone().into()],
    };
    let mut args: Vec<OsString> = vec![
        "agent".into(),
        "launch".into(),
        "--agent".into(),
        spec.agent.as_str().into(),
    ];
    args.extend(place);
    args.extend(["--label".into(), spec.label.clone().into()]);
    if let Some(session) = &spec.resume {
        args.extend(["--resume".into(), session.into()]);
    }
    if let Some(model) = &spec.model {
        args.extend(["--model".into(), model.into()]);
    }
    if let Some(path) = prompt_file {
        args.extend(["--prompt-file".into(), path.into()]);
    }
    args.push("--json".into());
    args
}

/// A prompt written to a private temporary file that is removed when dropped.
struct PromptFile(PathBuf);

impl PromptFile {
    fn write(prompt: &str) -> io::Result<Self> {
        let path = std::env::temp_dir().join(format!(
            "krill-prompt-{}-{}.txt",
            std::process::id(),
            NEXT_PROMPT.fetch_add(1, Ordering::Relaxed)
        ));
        let mut options = fs::OpenOptions::new();
        let _options = options.write(true).create_new(true);
        #[cfg(unix)]
        let _options = std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        io::Write::write_all(&mut options.open(&path)?, prompt.as_bytes())?;
        Ok(Self(path))
    }
}

impl Drop for PromptFile {
    fn drop(&mut self) {
        drop(fs::remove_file(&self.0));
    }
}

struct Output {
    success: bool,
    stdout: String,
    stderr: String,
}

/// Waits for the launcher within the time limit while draining its pipes.
fn finish(mut child: Child) -> Result<Output, LaunchError> {
    let stdout = drain(child.stdout.take());
    let stderr = drain(child.stderr.take());
    let deadline = Instant::now() + LAUNCH_TIMEOUT;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if Instant::now() < deadline => thread::sleep(POLL),
            Ok(None) | Err(_) => {
                drop(child.kill());
                drop(child.wait());
                break None;
            }
        }
    };
    let stdout = joined(stdout);
    let stderr = joined(stderr);
    let Some(status) = status else {
        return Err(LaunchError::Failed("timed out after 30 seconds".into()));
    };
    Ok(Output {
        success: status.success(),
        stdout,
        stderr,
    })
}

trait Pipe: Read + Send + 'static {}
impl Pipe for ChildStdout {}
impl Pipe for ChildStderr {}

fn drain(pipe: Option<impl Pipe>) -> Option<JoinHandle<String>> {
    let mut pipe = pipe?;
    thread::Builder::new()
        .name("bot-launch-pipe".into())
        .spawn(move || {
            let mut bytes = Vec::new();
            drop(pipe.read_to_end(&mut bytes));
            String::from_utf8_lossy(&bytes).into_owned()
        })
        .ok()
}

fn joined(handle: Option<JoinHandle<String>>) -> String {
    handle
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default()
}

/// Reads the terminal id from the `--json` result, or the launcher's error message.
fn terminal_id(output: &Output) -> Result<i64, LaunchError> {
    let value: Option<Value> = serde_json::from_str(output.stdout.trim()).ok();
    if output.success
        && let Some(id) = value
            .as_ref()
            .and_then(|value| value.get("result"))
            .and_then(|result| result.get("id"))
            .and_then(Value::as_i64)
    {
        return Ok(id);
    }
    let message = value
        .as_ref()
        .and_then(|value| value.pointer("/error/message"))
        .and_then(Value::as_str)
        .map_or_else(|| output.stderr.trim().to_owned(), str::to_owned);
    Err(LaunchError::Failed(if message.is_empty() {
        "no terminal id was reported".into()
    } else {
        message
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn spec() -> LaunchSpec {
        LaunchSpec {
            agent: BotAgent::Codex,
            cwd: PathBuf::from("/home/bots/web"),
            worktree: None,
            label: "bot:web".into(),
            resume: Some("abc".into()),
            prompt: None,
            model: Some("m".into()),
            extra_env: Vec::new(),
        }
    }

    #[test]
    fn launch_requires_env_snapshot() {
        assert!(matches!(launch(&spec(), &[]), Err(LaunchError::EnvMissing)));
    }

    #[test]
    fn arguments_carry_label_resume_model_and_prompt_file() {
        let args = arguments(&spec(), Some(Path::new("/tmp/p")));
        let args: Vec<_> = args.iter().map(|arg| arg.to_str().unwrap()).collect();
        assert_eq!(
            args,
            [
                "agent",
                "launch",
                "--agent",
                "codex",
                "--cwd",
                "/home/bots/web",
                "--label",
                "bot:web",
                "--resume",
                "abc",
                "--model",
                "m",
                "--prompt-file",
                "/tmp/p",
                "--json"
            ]
        );
    }

    #[test]
    fn worktree_selector_replaces_cwd() {
        let spec = LaunchSpec {
            worktree: Some("branch:fix".into()),
            resume: None,
            model: None,
            ..spec()
        };
        let args = arguments(&spec, None);
        let args: Vec<_> = args.iter().map(|arg| arg.to_str().unwrap()).collect();
        assert_eq!(
            args,
            [
                "agent",
                "launch",
                "--agent",
                "codex",
                "--worktree",
                "branch:fix",
                "--label",
                "bot:web",
                "--json"
            ]
        );
    }

    #[test]
    fn child_env_drops_stale_krill_variables() {
        let pair = |name: &str| (name.to_owned(), "v".to_owned());
        let env = [
            pair("PATH"),
            pair("KRILL_TERMINAL_ID"),
            pair("KRILL_WORKTREE"),
            pair("KRILL_TEST_LAUNCHER"),
        ];
        let extra = [pair("KRILL_HOME")];
        let names: Vec<_> = child_env(&env, &extra).map(|(name, _)| name).collect();
        assert_eq!(names, ["PATH", "KRILL_HOME"]);
    }

    #[test]
    fn terminal_id_reads_json_result_or_error() {
        let ok = Output {
            success: true,
            stdout: "{\"ok\":true,\"result\":{\"id\":7}}\n".into(),
            stderr: String::new(),
        };
        assert_eq!(terminal_id(&ok).unwrap(), 7);
        let failed = Output {
            success: false,
            stdout: "{\"ok\":false,\"error\":{\"message\":\"boom\"}}".into(),
            stderr: String::new(),
        };
        assert!(matches!(terminal_id(&failed), Err(LaunchError::Failed(m)) if m == "boom"));
    }

    #[test]
    fn prompt_file_is_removed_on_drop() {
        let file = PromptFile::write("hello").unwrap();
        let path = file.0.clone();
        assert_eq!(fs::read_to_string(&path).unwrap(), "hello");
        drop(file);
        assert!(!path.exists());
    }
}
