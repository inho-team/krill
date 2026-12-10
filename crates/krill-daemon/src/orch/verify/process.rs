//! Runs the coordinator's completion criteria with bounded output.

use std::collections::VecDeque;
use std::io::{self, PipeReader, Read};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

#[cfg(all(unix, test))]
mod tests;
#[cfg(unix)]
mod unix;
#[cfg(windows)]
mod windows;

/// Maximum runtime for each command.
pub const COMMAND_TIMEOUT: Duration = Duration::from_mins(10);
/// Maximum number of raw output bytes retained by a check.
pub const OUTPUT_TAIL: usize = 65_536;
/// Maximum number of output bytes included in a message.
pub const MESSAGE_TAIL: usize = 16_384;
/// Time allowed for Unix processes to respond to termination.
pub const KILL_GRACE: Duration = Duration::from_secs(5);

const POLL: Duration = Duration::from_millis(20);

/// Placement and limits of a coordinator-approved command.
pub struct CommandSpec<'a> {
    /// Shell command to run.
    pub command: &'a str,
    /// Worker worktree.
    pub cwd: &'a Path,
    /// Environment recorded at dispatch launch.
    pub env: &'a [(String, String)],
    /// Remaining time available for this command.
    pub timeout: Duration,
}

/// Exit status, timing, and combined output of one command.
pub struct CommandResult {
    /// Exit code if the shell exited normally.
    pub exit_code: Option<i32>,
    /// Whether the process tree exceeded the time limit.
    pub timed_out: bool,
    /// Time spent running and reaping the command.
    pub duration: Duration,
    /// Last 64 KiB of raw output, decoded with UTF-8 replacement.
    pub tail: String,
}

/// Runs the command with isolated environment and bounded output.
///
/// # Errors
///
/// Returns an error if the process or output pipe cannot be opened or monitored.
pub fn run(spec: &CommandSpec<'_>) -> io::Result<CommandResult> {
    run_cancellable(spec, &AtomicBool::new(false))
}

pub(super) fn run_cancellable(
    spec: &CommandSpec<'_>,
    cancelled: &AtomicBool,
) -> io::Result<CommandResult> {
    #[cfg(unix)]
    use unix as platform;
    #[cfg(windows)]
    use windows as platform;

    if cancelled.load(Ordering::Acquire) {
        return Err(io::ErrorKind::Interrupted.into());
    }
    let started = Instant::now();
    let (reader, writer) = io::pipe()?;
    platform::run(spec, reader, writer, started, cancelled)
}

fn record_environment(env: &[(String, String)]) -> impl Iterator<Item = (&str, &str)> {
    env.iter()
        .filter(|(name, _)| {
            !(name == "KRILL_TERMINAL_ID"
                || (cfg!(windows) && name.eq_ignore_ascii_case("KRILL_TERMINAL_ID")))
        })
        .map(|(name, value)| (name.as_str(), value.as_str()))
}

fn collect(
    reader: PipeReader,
    started: Instant,
    timeout: Duration,
    wait: impl FnOnce(Instant) -> io::Result<(Option<i32>, bool)>,
) -> io::Result<CommandResult> {
    let stop = AtomicBool::new(false);
    thread::scope(|scope| {
        let output = thread::Builder::new()
            .name("orch-check-output".into())
            .spawn_scoped(scope, || read_tail(reader, &stop))?;
        let status = wait(started + timeout.min(COMMAND_TIMEOUT));
        stop.store(true, Ordering::Release);
        let tail = output
            .join()
            .map_err(|_| io::Error::other("check output reader panicked"))?;
        let (exit_code, timed_out) = status?;
        Ok(CommandResult {
            exit_code,
            timed_out,
            duration: started.elapsed(),
            tail: tail?,
        })
    })
}

fn read_tail(mut reader: PipeReader, stop: &AtomicBool) -> io::Result<String> {
    let mut tail = VecDeque::with_capacity(OUTPUT_TAIL);
    let mut buffer = [0; 8192];
    let mut drain_deadline = None;
    loop {
        let stopping = stop.load(Ordering::Acquire);
        if stopping
            && Instant::now() >= *drain_deadline.get_or_insert_with(|| Instant::now() + POLL * 5)
        {
            break;
        }
        match reader.read(&mut buffer) {
            Ok(0) => break,
            Ok(count) => {
                let bytes = buffer.get(..count).ok_or(io::ErrorKind::InvalidData)?;
                let excess = (tail.len() + count).saturating_sub(OUTPUT_TAIL);
                drop(tail.drain(..excess));
                tail.extend(bytes);
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                if stopping {
                    break;
                }
                thread::sleep(POLL);
            }
            Err(error) => return Err(error),
        }
    }
    Ok(String::from_utf8_lossy(tail.make_contiguous()).into_owned())
}
