//! Bounded child processes for version probes and updater runs.

use std::collections::VecDeque;
use std::ffi::OsStr;
use std::io::{self, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use super::git::{isolate, terminate};

/// Output kept from an updater run.
const OUTPUT_LIMIT: usize = 64 * 1024;
/// An updater silent this long is stopped.
const IDLE_LIMIT: Duration = Duration::from_mins(3);
/// No updater runs longer than this.
const TOTAL_LIMIT: Duration = Duration::from_mins(10);
const POLL: Duration = Duration::from_millis(50);
const READ_GRACE: Duration = Duration::from_secs(2);

/// How an updater run ended.
#[derive(Debug, Eq, PartialEq)]
pub struct Finished {
    /// Exit code, if the process exited normally.
    pub exit_code: Option<i32>,
    /// Whether the run was stopped for silence or length.
    pub timed_out: bool,
    /// Last 64 KiB of combined standard output and error.
    pub output: String,
}

#[derive(Default)]
struct Shared {
    tail: VecDeque<u8>,
    last: Option<Instant>,
}

impl Shared {
    fn push(&mut self, bytes: &[u8], limit: usize) {
        self.tail.extend(bytes);
        let excess = self.tail.len().saturating_sub(limit);
        drop(self.tail.drain(..excess));
        self.last = Some(Instant::now());
    }
}

/// Runs an agent's own updater with a total limit and an installer-specific silence limit.
///
/// # Errors
///
/// Returns an error if the process cannot start or be waited on.
pub fn run_updater(binary: &Path, args: &[String], path: &OsStr) -> io::Result<Finished> {
    let mut command = Command::new(binary);
    let _command = command.args(args).env("PATH", path);
    run(
        command,
        OUTPUT_LIMIT,
        idle_limit(binary, IDLE_LIMIT),
        TOTAL_LIMIT,
    )
}

/// Captures a short command's output, failing when it exceeds `timeout`.
///
/// # Errors
///
/// Returns an error if the process cannot start, or `TimedOut` when it runs too long.
pub fn capture(command: Command, timeout: Duration) -> io::Result<Vec<u8>> {
    let finished = run(command, OUTPUT_LIMIT, None, timeout)?;
    if finished.timed_out {
        return Err(io::Error::new(io::ErrorKind::TimedOut, "command timed out"));
    }
    Ok(finished.output.into_bytes())
}

/// Returns `idle`, or `None` when `binary` is installed under npm (`node_modules` or an npm shim).
pub fn idle_limit(binary: &Path, idle: Duration) -> Option<Duration> {
    let real = binary.canonicalize();
    let npm = real
        .as_deref()
        .unwrap_or(binary)
        .components()
        .any(|component| component.as_os_str().eq_ignore_ascii_case("node_modules"));
    #[cfg(windows)]
    let npm = npm || npm_shim(binary);
    (!npm).then_some(idle)
}

#[cfg(windows)]
fn npm_shim(binary: &Path) -> bool {
    let extension = binary.extension().and_then(OsStr::to_str);
    if !extension
        .is_some_and(|ext| ext.eq_ignore_ascii_case("cmd") || ext.eq_ignore_ascii_case("bat"))
    {
        return false;
    }
    let Ok(file) = std::fs::File::open(binary) else {
        return false;
    };
    let mut script = Vec::new();
    file.take(4096).read_to_end(&mut script).is_ok()
        && String::from_utf8_lossy(&script)
            .to_ascii_lowercase()
            .contains("node_modules")
}

/// Runs a command, keeping the last `limit` bytes of combined output.
///
/// The process is stopped after `idle` without output, when given, or `total` overall.
///
/// # Errors
///
/// Returns an error if the process cannot start or be waited on.
pub fn run(
    mut command: Command,
    limit: usize,
    idle: Option<Duration>,
    total: Duration,
) -> io::Result<Finished> {
    isolate(&mut command);
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let shared = Arc::new(Mutex::new(Shared::default()));
    let readers = [
        reader(child.stdout.take(), &shared, limit)?,
        reader(child.stderr.take(), &shared, limit)?,
    ];
    let started = Instant::now();
    let (status, timed_out) = wait(&mut child, &shared, started, idle, total)?;
    // A descendant may keep a pipe open; stop waiting for its output after a grace period.
    let grace = Instant::now();
    while readers.iter().any(|handle| !handle.is_finished()) && grace.elapsed() < READ_GRACE {
        thread::sleep(POLL);
    }
    for handle in readers {
        if handle.is_finished() {
            drop(handle.join());
        }
    }
    let tail = std::mem::take(&mut shared.lock().unwrap_or_else(PoisonError::into_inner).tail);
    Ok(Finished {
        exit_code: status.and_then(|status| status.code()),
        timed_out,
        output: String::from_utf8_lossy(&Vec::from(tail)).into_owned(),
    })
}

fn wait(
    child: &mut Child,
    shared: &Mutex<Shared>,
    started: Instant,
    idle: Option<Duration>,
    total: Duration,
) -> io::Result<(Option<std::process::ExitStatus>, bool)> {
    loop {
        if let Some(status) = child.try_wait()? {
            return Ok((Some(status), false));
        }
        let last = shared
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .last
            .unwrap_or(started);
        if started.elapsed() >= total || idle.is_some_and(|idle| last.elapsed() >= idle) {
            terminate(child);
            return Ok((None, true));
        }
        thread::sleep(POLL);
    }
}

fn reader(
    stream: Option<impl Read + Send + 'static>,
    shared: &Arc<Mutex<Shared>>,
    limit: usize,
) -> io::Result<JoinHandle<()>> {
    let mut stream = stream.ok_or_else(|| io::Error::other("missing child pipe"))?;
    let shared = Arc::clone(shared);
    thread::Builder::new()
        .name("core-agent-cli-output".into())
        .spawn(move || {
            let mut buffer = [0; 8192];
            while let Ok(read) = stream.read(&mut buffer) {
                let Some(bytes) = buffer.get(..read).filter(|bytes| !bytes.is_empty()) else {
                    break;
                };
                shared
                    .lock()
                    .unwrap_or_else(PoisonError::into_inner)
                    .push(bytes, limit);
            }
        })
}
