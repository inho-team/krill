#![expect(unsafe_code, reason = "Unix child setup needs pre_exec and TIOCSCTTY")]
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/unix.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/unix_login.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/locale.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/sweep.rs, Apache-2.0.

use std::fs::{self, File, Permissions};
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::{UnixListener, UnixStream};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::path::Path;
use std::process::{self, Command, Stdio};
use std::sync::Mutex;

use nix::fcntl::{FcntlArg, FdFlag, OFlag, fcntl};
use nix::libc;
use nix::pty::{OpenptyResult, Winsize, openpty};
use nix::sys::signal::{Signal, killpg};
use nix::unistd::{Pid, setsid};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::termios::tcsetwinsize;

use super::{ExitInfo, MASTER_HANGUP_IS_EIO, PlatformError, SpawnSpec};

// Prevent concurrent PTY spawns from inheriting descriptors between openpty and fcntl.
static PTY_SPAWN: Mutex<()> = Mutex::new(());

pub(crate) const KILL: i32 = libc::SIGKILL;

/// A listener for local stream connections.
pub struct Listener {
    socket: UnixListener,
    wake_read: UnixStream,
    wake_write: UnixStream,
}

impl Listener {
    /// Binds a local socket with mode `0600`.
    ///
    /// # Errors
    ///
    /// Returns an error if binding or setting the socket permissions fails.
    pub fn bind(path: &Path) -> Result<Self, PlatformError> {
        let (wake_read, wake_write) = UnixStream::pair()?;
        let socket = UnixListener::bind(path)?;
        if let Err(error) = fs::set_permissions(path, Permissions::from_mode(0o600)) {
            drop(fs::remove_file(path));
            return Err(error.into());
        }
        Ok(Self {
            socket,
            wake_read,
            wake_write,
        })
    }

    /// Waits for a connection to the socket.
    ///
    /// # Errors
    ///
    /// Returns an error if the operating system cannot accept the connection.
    pub fn accept(&self) -> Result<Stream, PlatformError> {
        let mut fds = [
            PollFd::new(&self.wake_read, PollFlags::IN),
            PollFd::new(&self.socket, PollFlags::IN),
        ];
        let _ready = poll(&mut fds, None).map_err(io::Error::from)?;
        let socket_ready = fds
            .get(1)
            .is_some_and(|fd| fd.revents().contains(PollFlags::IN));
        if !socket_ready && fds.first().is_some_and(|fd| !fd.revents().is_empty()) {
            return Err(io::Error::from(io::ErrorKind::Interrupted).into());
        }
        self.socket
            .accept()
            .map(|(stream, _)| Stream(stream))
            .map_err(Into::into)
    }

    pub(crate) fn wake(&self) {
        drop(self.wake_write.shutdown(Shutdown::Write));
    }
}

pub(crate) fn accept_retryable(error: &PlatformError) -> bool {
    let PlatformError::Io(error) = error else {
        return false;
    };
    matches!(
        error.kind(),
        io::ErrorKind::ConnectionAborted | io::ErrorKind::WouldBlock
    ) || matches!(
        error.raw_os_error(),
        Some(libc::EMFILE | libc::ENFILE | libc::ENOMEM | libc::ENOBUFS)
    )
}

/// A connected local byte stream.
pub struct Stream(UnixStream);

impl Stream {
    /// Connects to a local socket.
    ///
    /// # Errors
    ///
    /// Returns an error if the path is invalid or cannot accept a connection.
    pub fn connect(path: &Path) -> Result<Self, PlatformError> {
        Ok(Self(UnixStream::connect(path)?))
    }

    /// Duplicates the descriptor for the same connection.
    ///
    /// # Errors
    ///
    /// Returns an error if the descriptor cannot be duplicated.
    pub fn try_clone(&self) -> Result<Self, PlatformError> {
        Ok(Self(self.0.try_clone()?))
    }

    /// Closes both directions of the connection, including on duplicate descriptors.
    pub fn shutdown(&self) {
        drop(self.0.shutdown(Shutdown::Both));
    }

    pub(crate) fn set_read_timeout(&self, timeout: std::time::Duration) -> io::Result<()> {
        self.0.set_read_timeout(Some(timeout))
    }
}

impl Read for Stream {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        self.0.read(buf)
    }
}

impl Write for Stream {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0.write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.0.flush()
    }
}

pub(crate) fn start_detached(exe: &Path) -> Result<process::Child, PlatformError> {
    let mut cmd = Command::new(exe);
    let _command = cmd
        .arg("serve")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    spawn_detached(cmd)
}

/// Starts a command in a new Unix session without a controlling terminal.
///
/// Configure its arguments, environment, and standard streams before calling.
///
/// # Errors
///
/// Returns an error if child creation, session setup, or descriptor coordination fails.
pub fn spawn_detached(mut cmd: Command) -> Result<process::Child, PlatformError> {
    // SAFETY: This hook only calls setsid and propagates an OS error without allocation.
    let _command = unsafe { cmd.pre_exec(|| setsid().map(drop).map_err(io::Error::from)) };
    let _spawn = PTY_SPAWN
        .lock()
        .map_err(|_| PlatformError::Sys("PTY spawn lock poisoned".into()))?;
    Ok(cmd.spawn()?)
}

/// The master end of a Unix pseudo-terminal.
pub struct Pty(File);

/// A blocking reader for the master end of a Unix pseudo-terminal.
pub struct PtyReader(File);

impl PtyReader {
    pub(crate) fn wait_readable(&self) -> io::Result<bool> {
        wait_for_pty(&self.0, PollFlags::IN)
    }
}

fn wait_for_pty(master: &File, flags: PollFlags) -> io::Result<bool> {
    let mut fds = [PollFd::new(master, flags)];
    let timeout = Timespec {
        tv_sec: 0,
        tv_nsec: 100_000_000,
    };
    poll(&mut fds, Some(&timeout))
        .map(|ready| ready != 0)
        .map_err(Into::into)
}

impl Read for PtyReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self.0.read(buf) {
            Err(error) if MASTER_HANGUP_IS_EIO && error.raw_os_error() == Some(libc::EIO) => Ok(0),
            result => result,
        }
    }
}

impl Pty {
    pub(crate) fn enable_nonblocking(&self) -> Result<(), PlatformError> {
        let current = fcntl(&self.0, FcntlArg::F_GETFL).map_err(io::Error::from)?;
        let flags = OFlag::from_bits_retain(current) | OFlag::O_NONBLOCK;
        let _result = fcntl(&self.0, FcntlArg::F_SETFL(flags)).map_err(io::Error::from)?;
        Ok(())
    }

    pub(crate) fn write_available(&self, bytes: &[u8]) -> io::Result<usize> {
        if wait_for_pty(&self.0, PollFlags::OUT)? {
            return (&self.0).write(bytes);
        }
        Ok(0)
    }

    /// Starts a program in a new session with its own controlling terminal.
    ///
    /// # Errors
    ///
    /// Returns an error if the executable is missing from `argv` or terminal
    /// setup or program execution fails.
    pub fn spawn(req: &SpawnSpec) -> Result<(Self, Child), PlatformError> {
        let Some((program, args)) = req.argv.split_first() else {
            return Err(PlatformError::Sys("empty argv".into()));
        };
        let mut command = Command::new(program);
        let _command = command
            .args(args)
            .current_dir(&req.cwd)
            .env_clear()
            .envs(req.env.iter().map(|(key, value)| (key, value)));
        let has_locale = command.get_envs().any(|(key, value)| {
            (key == "LANG" || key == "LC_ALL" || key == "LC_CTYPE")
                && value.is_some_and(|value| !value.is_empty())
        });
        if !has_locale {
            let _command = command.env("LANG", "en_US.UTF-8");
        }

        let _spawn = PTY_SPAWN
            .lock()
            .map_err(|_| PlatformError::Sys("PTY spawn lock poisoned".into()))?;
        let size = Winsize {
            ws_row: req.rows,
            ws_col: req.cols,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        let OpenptyResult { master, slave } = openpty(&size, None).map_err(io::Error::from)?;
        for fd in [&master, &slave] {
            let _previous =
                fcntl(fd, FcntlArg::F_SETFD(FdFlag::FD_CLOEXEC)).map_err(io::Error::from)?;
        }
        let slave = File::from(slave);
        let _command = command
            .stdin(Stdio::from(slave.try_clone()?))
            .stdout(Stdio::from(slave.try_clone()?))
            .stderr(Stdio::from(slave));
        // SAFETY: The hook calls only low-level syscalls and creates OS errors
        // without allocation. It captures no state from the parent.
        let _command = unsafe { command.pre_exec(claim_terminal) };
        let process = command.spawn()?;
        let child = Child {
            pid: process.id(),
            state: Mutex::new(ChildState::Running(process)),
        };
        Ok((Self(File::from(master)), child))
    }

    /// Opens a blocking reader for the terminal output.
    ///
    /// # Errors
    ///
    /// Returns an error if the master descriptor cannot be duplicated.
    pub fn reader(&self) -> Result<PtyReader, PlatformError> {
        Ok(PtyReader(self.0.try_clone()?))
    }

    /// Writes bytes to the terminal input.
    ///
    /// # Errors
    ///
    /// Returns an error if the master descriptor cannot accept the input.
    pub fn write_all(&self, bytes: &[u8]) -> Result<(), PlatformError> {
        Ok((&self.0).write_all(bytes)?)
    }

    /// Sets the terminal dimensions in columns and rows.
    ///
    /// # Errors
    ///
    /// Returns an error if the kernel rejects the resize.
    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), PlatformError> {
        let size = rustix::termios::Winsize {
            ws_row: rows,
            ws_col: cols,
            ws_xpixel: 0,
            ws_ypixel: 0,
        };
        Ok(tcsetwinsize(&self.0, size).map_err(io::Error::from)?)
    }
}

fn claim_terminal() -> io::Result<()> {
    nix::ioctl_write_int_bad!(set_controlling_terminal, libc::TIOCSCTTY);

    let _session = setsid().map_err(io::Error::from)?;
    // SAFETY: Command has installed the PTY slave as stdin. The integer zero
    // requests normal acquisition of the controlling terminal on Darwin and Linux.
    unsafe { set_controlling_terminal(libc::STDIN_FILENO, 0) }
        .map(drop)
        .map_err(io::Error::from)
}

enum ChildState {
    Running(process::Child),
    Exited(ExitInfo),
}

/// The leader of a spawned terminal session and process group.
///
/// Poll [`Self::try_wait`] through exit to reap the child.
pub struct Child {
    /// Process ID assigned at spawn.
    pub pid: u32,
    state: Mutex<ChildState>,
}

impl Child {
    /// Signals the child's original process group before the leader is reaped.
    ///
    /// # Errors
    ///
    /// Returns an error for an invalid signal, a reaped child, or a failed
    /// group signal.
    pub fn signal_group(&self, signal: i32) -> Result<(), PlatformError> {
        let signal = Signal::try_from(signal).map_err(io::Error::from)?;
        let state = self
            .state
            .lock()
            .map_err(|_| PlatformError::Sys("PTY child lock poisoned".into()))?;
        let ChildState::Running(child) = &*state else {
            return Err(PlatformError::Sys("PTY child already reaped".into()));
        };
        // The unreaped child reserves this ID. Use the ID owned by the process
        // handle so changes to the public PID cannot redirect the signal.
        let pid = i32::try_from(child.id())
            .map_err(|_| PlatformError::Sys("invalid PTY child PID".into()))?;
        Ok(killpg(Pid::from_raw(pid), signal).map_err(io::Error::from)?)
    }

    /// Reaps an exited child without blocking and retains its exit information.
    ///
    /// # Errors
    ///
    /// Returns an error if the process status cannot be obtained.
    pub fn try_wait(&self) -> Result<Option<ExitInfo>, PlatformError> {
        let mut state = self
            .state
            .lock()
            .map_err(|_| PlatformError::Sys("PTY child lock poisoned".into()))?;
        let child = match &mut *state {
            ChildState::Running(child) => child,
            ChildState::Exited(exit) => return Ok(Some(*exit)),
        };
        let Some(status) = child.try_wait()? else {
            return Ok(None);
        };
        let exit = ExitInfo {
            code: status.code(),
            signal: status.signal(),
        };
        *state = ChildState::Exited(exit);
        Ok(Some(exit))
    }
}

/// Attempts to acquire an exclusive flock on this open file description.
///
/// The lock lasts until the file and all its descriptor duplicates close.
/// Separate opens of the same path contend even within a single process.
///
/// # Errors
///
/// Returns an error if the operating system cannot perform the lock operation.
pub fn try_flock(file: &File) -> Result<bool, PlatformError> {
    match file.try_lock() {
        Ok(()) => Ok(true),
        Err(fs::TryLockError::WouldBlock) => Ok(false),
        Err(fs::TryLockError::Error(error)) => Err(error.into()),
    }
}

#[cfg(test)]
mod tests {
    use std::fs::{self, Permissions};
    use std::io::{Read, Write};
    use std::os::unix::fs::PermissionsExt;
    use std::os::unix::net::UnixStream;
    use std::path::{Path, PathBuf};
    use std::sync::mpsc;
    use std::thread;
    use std::time::{Duration, Instant, SystemTime};

    use krill_protocol::holder::{CoreHello, Msg, Reader, SpawnReq, VERSION, encode};

    use crate::holder::{HolderConfig, HolderExit, run};

    use super::Listener;

    const GRACE: Duration = Duration::from_millis(200);
    const TIMEOUT: Duration = Duration::from_secs(5);

    struct RestartFixture {
        dir: PathBuf,
        socket: PathBuf,
    }

    impl Drop for RestartFixture {
        fn drop(&mut self) {
            if let Ok(mut core) = UnixStream::connect(&self.socket) {
                let _timeout = core.set_write_timeout(Some(TIMEOUT));
                let _timeout = core.set_read_timeout(Some(TIMEOUT));
                let _hello = core.write_all(&hello());
                let _release = core.write_all(&encode(&Msg::Release { term: 1 }).unwrap());
                let _read = std::io::copy(&mut core, &mut std::io::sink());
            }
            let _removed = fs::remove_dir_all(&self.dir);
        }
    }

    fn hello() -> Vec<u8> {
        encode(&Msg::Hello(CoreHello {
            version: VERSION,
            build_id: "test".into(),
            generation: 1,
        }))
        .unwrap()
    }

    fn connect(socket: &Path) -> UnixStream {
        let mut core = UnixStream::connect(socket).unwrap();
        core.set_read_timeout(Some(TIMEOUT)).unwrap();
        core.set_write_timeout(Some(TIMEOUT)).unwrap();
        core.write_all(&hello()).unwrap();
        core
    }

    fn await_spawn(core: &mut UnixStream) {
        let mut reader = Reader::new();
        let mut buf = [0; 1024];
        loop {
            let Some(msg) = reader.next().unwrap() else {
                let count = core.read(&mut buf).unwrap();
                assert!(count != 0, "core closed before it confirmed the spawn");
                reader.push(&buf[..count]);
                continue;
            };
            if matches!(msg, Msg::Spawned { term: 1, .. }) {
                return;
            }
            assert!(!matches!(msg, Msg::SpawnFailed { .. }), "{msg:?}");
        }
    }

    #[test]
    fn restarts_core_after_grace() {
        let dir = std::env::temp_dir().join(format!("kh-restart-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let socket = dir.join("hold.sock");
        let fixture = RestartFixture { dir, socket };
        let exe = fixture.dir.join("core");
        let marker = fixture.dir.join("core.marker");
        fs::write(
            &exe,
            "#!/bin/sh\n[ \"$#\" -eq 1 ] && [ \"$1\" = serve ] && : > \"$0.marker\"\n",
        )
        .unwrap();
        fs::set_permissions(&exe, Permissions::from_mode(0o700)).unwrap();
        let listener = Listener::bind(&fixture.socket).unwrap();
        let config = HolderConfig {
            build_id: "holder-test".into(),
            socket_path: fixture.socket.clone(),
            grace: GRACE,
            restart_core: Some(exe),
        };
        let (done, result) = mpsc::channel();
        let _holder = thread::spawn(move || drop(done.send(run(listener, config))));
        let mut core = connect(&fixture.socket);
        let spawn = Msg::Spawn(SpawnReq {
            term: 1,
            argv: vec!["/bin/bash".into(), "-c".into(), "read -r -t 5 line".into()],
            cwd: fixture.dir.clone(),
            env: Vec::new(),
            cols: 80,
            rows: 24,
        });
        core.write_all(&encode(&spawn).unwrap()).unwrap();
        await_spawn(&mut core);
        assert!(!marker.exists());
        let disconnected = SystemTime::now();
        drop(core);
        let deadline = Instant::now() + TIMEOUT;
        while !marker.exists() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(10));
        }
        let mut core = connect(&fixture.socket);
        core.write_all(&encode(&Msg::Release { term: 1 }).unwrap())
            .unwrap();
        assert_eq!(
            result.recv_timeout(TIMEOUT).unwrap().unwrap(),
            HolderExit::Empty
        );
        assert!(
            fs::metadata(marker)
                .unwrap()
                .modified()
                .unwrap()
                .duration_since(disconnected)
                .unwrap()
                >= GRACE
        );
    }
}
