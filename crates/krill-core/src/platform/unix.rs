#![expect(unsafe_code, reason = "Unix child setup needs pre_exec and TIOCSCTTY")]
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/unix.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/platform/unix_login.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/locale.rs, Apache-2.0.
// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/sweep.rs, Apache-2.0.

use std::fs::File;
use std::io::{self, Read, Write};
use std::os::unix::process::{CommandExt, ExitStatusExt};
use std::process::{self, Command, Stdio};
use std::sync::Mutex;

use nix::fcntl::{FcntlArg, FdFlag, fcntl};
use nix::libc;
use nix::pty::{OpenptyResult, Winsize, openpty};
use nix::sys::signal::{Signal, killpg};
use nix::unistd::{Pid, setsid};
use rustix::termios::tcsetwinsize;

use super::{ExitInfo, MASTER_HANGUP_IS_EIO, PlatformError, SpawnSpec};

// Prevent concurrent PTY spawns from inheriting descriptors between openpty and fcntl.
static PTY_SPAWN: Mutex<()> = Mutex::new(());

/// The master end of a Unix pseudo-terminal.
pub struct Pty(File);

/// A blocking reader for the master end of a Unix pseudo-terminal.
pub struct PtyReader(File);

impl Read for PtyReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self.0.read(buf) {
            Err(error) if MASTER_HANGUP_IS_EIO && error.raw_os_error() == Some(libc::EIO) => Ok(0),
            result => result,
        }
    }
}

impl Pty {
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
