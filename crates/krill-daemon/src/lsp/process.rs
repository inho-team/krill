//! Language server process, error log, and on-demand memory measurement.

use std::fs::{File, OpenOptions, Permissions};
use std::io::{self, Read, Write};
use std::os::fd::AsFd;
use std::os::unix::{
    fs::{OpenOptionsExt as _, PermissionsExt as _},
    process::CommandExt as _,
};
use std::path::Path;
use std::process::{Child, ChildStdin, ChildStdout, Command, ExitStatus, Stdio};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::fs::{OFlags, fcntl_getfl, fcntl_setfl};
use rustix::process::{Pid, Signal, kill_process};

use crate::platform;
use crate::runtime::diagnostic;

const MAX_LOG_BYTES: usize = 1 << 20;
const PIPE_POLL: Duration = Duration::from_millis(10);

pub(crate) struct ServerProcess {
    child: Child,
    stderr_stop: Arc<AtomicBool>,
    stderr_worker: Option<JoinHandle<()>>,
}

pub(crate) fn spawn(
    argv: &[String],
    cwd: &Path,
    env: &[(String, String)],
    log: &Path,
) -> io::Result<(ServerProcess, ChildStdin, ChildStdout)> {
    let (program, arguments) = argv.split_first().ok_or(io::ErrorKind::InvalidInput)?;
    let log = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(log)?;
    log.set_permissions(Permissions::from_mode(0o600))?;
    let child = Command::new(program)
        .args(arguments)
        .current_dir(cwd)
        .process_group(0)
        .env_clear()
        .envs(env.iter().map(|(key, value)| (key, value)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut process = ServerProcess {
        child,
        stderr_stop: Arc::default(),
        stderr_worker: None,
    };
    let (stdin, stdout) = process.take_pipes(log)?;
    Ok((process, stdin, stdout))
}

impl ServerProcess {
    fn take_pipes(&mut self, log: File) -> io::Result<(ChildStdin, ChildStdout)> {
        let stdin = self.child.stdin.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let stdout = self.child.stdout.take().ok_or(io::ErrorKind::BrokenPipe)?;
        let stderr = self.child.stderr.take().ok_or(io::ErrorKind::BrokenPipe)?;
        set_nonblocking(&stderr)?;
        let stop = Arc::clone(&self.stderr_stop);
        self.stderr_worker = Some(thread::Builder::new().name("lsp-stderr".into()).spawn(
            move || {
                if let Err(error) = drain_stderr(stderr, log, &stop) {
                    diagnostic(format_args!("language server stderr: {error}"));
                }
            },
        )?);
        Ok((stdin, stdout))
    }

    pub(crate) fn pid(&self) -> u32 {
        self.child.id()
    }

    pub(crate) fn try_exit(&mut self) -> io::Result<Option<ExitStatus>> {
        self.child.try_wait()
    }

    #[cfg(test)]
    pub(crate) fn footprint_bytes(&self) -> u64 {
        footprint_bytes(self.pid())
    }

    pub(crate) fn terminate(&mut self, grace: Duration) {
        if self.try_exit().is_ok_and(|status| status.is_some()) {
            return;
        }
        if let Ok(raw) = i32::try_from(self.pid())
            && let Some(pid) = Pid::from_raw(raw)
        {
            let _signal = kill_process(pid, Signal::TERM);
        }
        let deadline = Instant::now() + grace;
        while Instant::now() < deadline {
            if self.try_exit().is_ok_and(|status| status.is_some()) {
                return;
            }
            thread::sleep(PIPE_POLL);
        }
        drop(self.child.kill());
        drop(self.child.wait());
    }
}

impl Drop for ServerProcess {
    fn drop(&mut self) {
        self.terminate(Duration::from_secs(2));
        self.stderr_stop.store(true, Ordering::Release);
        if let Some(worker) = self.stderr_worker.take() {
            drop(worker.join());
        }
    }
}

pub(crate) fn footprint_bytes(pid: u32) -> u64 {
    let members = platform::group_members(pid).unwrap_or_else(|_| vec![pid]);
    members
        .into_iter()
        .filter_map(|member| crate::memory::sample(member).ok())
        .map(|sample| {
            sample
                .footprint_kib
                .or(sample.pss_kib)
                .unwrap_or(sample.rss_kib)
        })
        .fold(0_u64, u64::saturating_add)
        .saturating_mul(1024)
}

pub(crate) fn set_nonblocking(fd: &impl AsFd) -> io::Result<()> {
    fcntl_setfl(fd, fcntl_getfl(fd)? | OFlags::NONBLOCK)?;
    Ok(())
}

pub(crate) fn wait_pipe(fd: &impl AsFd, flags: PollFlags, wait: Duration) -> io::Result<()> {
    let timeout = Timespec::try_from(wait).map_err(io::Error::other)?;
    match poll(&mut [PollFd::new(fd, flags)], Some(&timeout)) {
        Ok(_) | Err(rustix::io::Errno::INTR) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

fn drain_stderr(mut input: impl Read + AsFd, mut log: File, stop: &AtomicBool) -> io::Result<()> {
    let mut bytes = [0; 8192];
    let mut remaining = MAX_LOG_BYTES;
    loop {
        match input.read(&mut bytes) {
            Ok(0) => return Ok(()),
            Ok(size) => {
                let count = size.min(remaining);
                if let Some(bytes) = bytes.get(..count) {
                    // A failed log must not prevent the child from writing stderr.
                    remaining = log.write_all(bytes).map_or(0, |()| remaining - count);
                }
                if remaining == 0 && stop.load(Ordering::Acquire) {
                    return Ok(());
                }
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                if stop.load(Ordering::Acquire) {
                    return Ok(());
                }
                wait_pipe(&input, PollFlags::IN, Duration::from_millis(100))?;
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::os::unix::fs::PermissionsExt as _;
    use std::time::Duration;

    use super::{drain_stderr, set_nonblocking, spawn};
    use crate::lsp::tests::{Fixture, alive, until};
    use crate::platform::group_members;

    #[test]
    fn group_footprint_includes_children_and_reaps_server() {
        let fixture = Fixture::new();
        let (mut process, _stdin, _stdout) = spawn(
            &Fixture::argv(),
            &fixture.root,
            &fixture.env("child"),
            &fixture.stderr(),
        )
        .unwrap();
        let pid = process.pid();
        until(|| !fixture.log().is_empty());
        until(|| group_members(pid).unwrap().len() >= 2);
        let members = group_members(pid).unwrap();
        let child = members.into_iter().find(|member| *member != pid).unwrap();
        assert!(process.footprint_bytes() > 0);
        process.terminate(Duration::from_secs(2));
        assert!(!alive(pid));
        assert!(!alive(child));
    }

    #[test]
    fn stderr_already_buffered_is_kept_on_shutdown() {
        use std::io::Write as _;
        use std::os::unix::net::UnixStream;
        use std::sync::atomic::AtomicBool;

        let fixture = Fixture::new();
        let (reader, mut writer) = UnixStream::pair().unwrap();
        set_nonblocking(&reader).unwrap();
        writer.write_all(b"startup failed").unwrap();
        let log = fs::File::create(fixture.stderr()).unwrap();
        drain_stderr(reader, log, &AtomicBool::new(true)).unwrap();
        assert_eq!(fs::read(fixture.stderr()).unwrap(), b"startup failed");
    }

    #[test]
    fn stderr_log_is_capped() {
        let fixture = Fixture::new();
        let (mut process, _stdin, _stdout) = spawn(
            &Fixture::argv(),
            &fixture.root,
            &fixture.env("stderr"),
            &fixture.stderr(),
        )
        .unwrap();
        until(|| {
            fixture
                .log()
                .iter()
                .any(|message| message["stderr"] == "done")
        });
        until(|| fs::metadata(fixture.stderr()).unwrap().len() == 1 << 20);
        assert_eq!(
            fs::metadata(fixture.stderr()).unwrap().permissions().mode() & 0o777,
            0o600
        );
        process.terminate(Duration::from_secs(2));
    }

    #[test]
    fn env_is_exactly_the_given_env() {
        let fixture = Fixture::new();
        let (_process, _stdin, _stdout) = spawn(
            &Fixture::argv(),
            &fixture.root,
            &fixture.env("child,env"),
            &fixture.stderr(),
        )
        .unwrap();
        until(|| !fixture.log().is_empty());
        let log = fixture.log();
        assert_eq!(log[0]["env"]["FAKE_LSP_MODE"], "child,env");
        assert!(log[0]["env"].get("KRILL_HOME").is_none());
    }
}
