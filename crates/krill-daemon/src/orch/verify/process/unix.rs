use std::io::{self, PipeReader, PipeWriter};
use std::os::unix::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Instant;

use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};
use rustix::process::{Pid, Signal, WaitId, WaitIdOptions, kill_process_group, waitid};

use super::{CommandResult, CommandSpec, KILL_GRACE, POLL, collect, record_environment};

pub(super) fn run(
    spec: &CommandSpec<'_>,
    reader: PipeReader,
    writer: PipeWriter,
    started: Instant,
    cancelled: &AtomicBool,
) -> io::Result<CommandResult> {
    fcntl_setfl(&reader, fcntl_getfl(&reader)? | OFlags::NONBLOCK)?;
    let mut env: Vec<_> = record_environment(spec.env)
        .map(|(key, value)| (key.to_owned(), value.to_owned()))
        .collect();
    crate::platform::fill_child_base_env(&mut env);
    let mut command = Command::new("/bin/sh");
    let mut child = command
        .args(["-c", spec.command])
        .current_dir(spec.cwd)
        .env_clear()
        .envs(env)
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(writer.try_clone()?)
        .stderr(writer)
        .spawn()?;
    drop(command);
    let mut waited = false;
    let result = collect(reader, started, spec.timeout, |deadline| {
        let result = wait(&mut child, deadline, cancelled);
        if result.is_err() {
            reap(&mut child);
        }
        waited = true;
        result
    });
    if !waited {
        reap(&mut child);
    }
    result
}

fn wait(
    child: &mut Child,
    deadline: Instant,
    cancelled: &AtomicBool,
) -> io::Result<(Option<i32>, bool)> {
    let mut force_at = None;
    loop {
        let now = Instant::now();
        if finished(child)? {
            return Ok((child.wait()?.code(), force_at.is_some()));
        }
        if cancelled.load(Ordering::Acquire) {
            signal(child, Signal::KILL)?;
            return Ok((child.wait()?.code(), true));
        }
        if let Some(force_at) = force_at {
            if now >= force_at {
                signal(child, Signal::KILL)?;
                return Ok((child.wait()?.code(), true));
            }
        } else if now >= deadline {
            signal(child, Signal::TERM)?;
            force_at = Some(now + KILL_GRACE);
        }
        thread::sleep(POLL.min(force_at.unwrap_or(deadline).saturating_duration_since(now)));
    }
}

fn finished(child: &Child) -> io::Result<bool> {
    // Keep the leader waitable so its process group cannot be reused before signaling it.
    let options = WaitIdOptions::EXITED | WaitIdOptions::NOHANG | WaitIdOptions::NOWAIT;
    match waitid(WaitId::Pid(Pid::from_child(child)), options) {
        Ok(Some(_)) => Ok(crate::platform::group_members(child.id())?
            .iter()
            .all(|&pid| pid == child.id())),
        Ok(None) | Err(rustix::io::Errno::INTR) => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn signal(child: &Child, signal: Signal) -> io::Result<()> {
    match kill_process_group(Pid::from_child(child), signal) {
        Ok(()) | Err(rustix::io::Errno::SRCH) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn reap(child: &mut Child) {
    drop(signal(child, Signal::KILL));
    drop(child.wait());
}
