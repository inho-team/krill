// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/attach.rs, Apache-2.0.

use std::fs::{self, OpenOptions};
use std::io::{self, IsTerminal, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::process::CommandExt;
use std::path::Path;
use std::process::{Command, ExitStatus};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};

use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;
use rustix::process::{Pid, test_kill_process};
use rustix::termios::{OptionalActions, Termios, tcgetattr, tcgetwinsize, tcsetattr};
use signal_hook::SigId;
use signal_hook::consts::signal::{SIGINT, SIGTERM, SIGWINCH};

pub(crate) use std::os::unix::fs::symlink as link_codex_auth;

const INPUT_WAIT: Timespec = Timespec {
    tv_sec: 0,
    tv_nsec: 25_000_000,
};

pub(crate) fn is_executable(dir: &Path, program: &str) -> bool {
    dir.join(program)
        .metadata()
        .is_ok_and(|metadata| metadata.is_file() && metadata.permissions().mode() & 0o111 != 0)
}

pub(crate) fn exec_agent(command: &mut Command) -> io::Result<ExitStatus> {
    Err(command.exec())
}

pub(crate) struct Terminal {
    // Field order restores termios and the display before removing the signal handlers.
    raw: Option<RawMode>,
    _emulator: Emulator,
    signals: Signals,
}

impl Terminal {
    pub(crate) fn open(no_raw: bool) -> io::Result<Self> {
        let use_raw = !no_raw && io::stdin().is_terminal();
        let signals = Signals::register(use_raw)?;
        let raw = use_raw.then(RawMode::enter).transpose()?;
        Ok(Self {
            raw,
            _emulator: Emulator(io::stdout().is_terminal()),
            signals,
        })
    }

    pub(crate) fn restore(self) {
        drop(self);
    }

    pub(crate) fn raw(&self) -> bool {
        self.raw.is_some()
    }

    pub(crate) fn interrupted(&self) -> bool {
        self.signals.interrupt.load(Ordering::Relaxed)
    }

    pub(crate) fn resized(&self) -> bool {
        self.signals.resize.swap(false, Ordering::Relaxed)
    }

    pub(crate) fn read(bytes: &mut [u8]) -> io::Result<Option<usize>> {
        let stdin = io::stdin();
        let mut fds = [PollFd::new(&stdin, PollFlags::IN)];
        match poll(&mut fds, Some(&INPUT_WAIT)) {
            Ok(0) | Err(Errno::INTR) => Ok(None),
            Ok(_) => match rustix::io::read(&stdin, bytes) {
                Ok(count) => Ok(Some(count)),
                Err(Errno::INTR | Errno::AGAIN) => Ok(None),
                Err(error) => Err(error.into()),
            },
            Err(error) => Err(error.into()),
        }
    }
}

struct RawMode(Termios);

impl RawMode {
    fn enter() -> io::Result<Self> {
        let stdin = io::stdin();
        let original = tcgetattr(&stdin)?;
        let mut raw = original.clone();
        raw.make_raw();
        tcsetattr(&stdin, OptionalActions::Now, &raw)?;
        Ok(Self(original))
    }
}

impl Drop for RawMode {
    fn drop(&mut self) {
        while let Err(Errno::INTR) = tcsetattr(io::stdin(), OptionalActions::Now, &self.0) {}
    }
}

struct Emulator(bool);

impl Drop for Emulator {
    fn drop(&mut self) {
        if self.0 {
            let mut out = io::stdout().lock();
            drop(
                out.write_all(
                    concat!(
                        "\x1b[0m",
                        "\x1b[?1049l",
                        "\x1b[?1000l",
                        "\x1b[?1002l",
                        "\x1b[?1003l",
                        "\x1b[?1006l",
                        "\x1b[?2004l",
                        "\x1b[?1l",
                        "\x1b>",
                        "\x1b[?25h"
                    )
                    .as_bytes(),
                ),
            );
            drop(out.flush());
        }
    }
}

#[derive(Default)]
struct Signals {
    ids: Vec<SigId>,
    interrupt: Arc<AtomicBool>,
    resize: Arc<AtomicBool>,
}

impl Signals {
    fn register(resize: bool) -> io::Result<Self> {
        let mut signals = Self::default();
        for signal in [SIGINT, SIGTERM] {
            signals.ids.push(signal_hook::flag::register(
                signal,
                Arc::clone(&signals.interrupt),
            )?);
        }
        if resize {
            // Sample the geometry once more after the initial attach opens.
            signals.resize.store(true, Ordering::Relaxed);
            signals.ids.push(signal_hook::flag::register(
                SIGWINCH,
                Arc::clone(&signals.resize),
            )?);
        }
        Ok(signals)
    }
}

impl Drop for Signals {
    fn drop(&mut self) {
        for id in self.ids.drain(..) {
            let _unregistered = signal_hook::low_level::unregister(id);
        }
    }
}

pub(crate) fn size() -> (u16, u16) {
    [
        tcgetwinsize(io::stdin()),
        tcgetwinsize(io::stdout()),
        tcgetwinsize(io::stderr()),
    ]
    .into_iter()
    .filter_map(Result::ok)
    .map(|size| (size.ws_col, size.ws_row))
    .find(|&(cols, rows)| cols > 0 && rows > 0)
    .unwrap_or((80, 24))
}

pub(crate) fn process_exists(pid: u32) -> io::Result<bool> {
    let pid = i32::try_from(pid)
        .ok()
        .and_then(Pid::from_raw)
        .ok_or(io::ErrorKind::InvalidData)?;
    match test_kill_process(pid) {
        Ok(()) | Err(Errno::PERM) => Ok(true),
        Err(Errno::SRCH) => Ok(false),
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn core_locked(path: &Path) -> io::Result<bool> {
    let file = match OpenOptions::new().write(true).open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    match file.try_lock() {
        Ok(()) => Ok(false),
        Err(fs::TryLockError::WouldBlock) => Ok(true),
        Err(fs::TryLockError::Error(error)) => Err(error),
    }
}
