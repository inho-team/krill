use std::convert::Infallible;
use std::io;
use std::path::Path;
use std::process::{Command, ExitStatus};

pub(crate) fn link_codex_auth(_: &Path, _: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn is_executable(dir: &Path, program: &str) -> bool {
    let extensions = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
    extensions
        .split(';')
        .filter(|extension| !extension.is_empty())
        .any(|extension| dir.join(format!("{program}{extension}")).is_file())
}

pub(crate) fn exec_agent(command: &mut Command) -> io::Result<ExitStatus> {
    command.status()
}

pub(crate) struct Terminal {
    never: Infallible,
}

impl Terminal {
    pub(crate) fn open(_: bool) -> io::Result<Self> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(crate) fn restore(self) {
        match self.never {}
    }

    pub(crate) fn raw(&self) -> bool {
        match self.never {}
    }

    pub(crate) fn interrupted(&self) -> bool {
        match self.never {}
    }

    pub(crate) fn resized(&self) -> bool {
        match self.never {}
    }

    pub(crate) fn read(_: &mut [u8]) -> io::Result<Option<usize>> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

pub(crate) fn size() -> (u16, u16) {
    (80, 24)
}

pub(crate) fn process_exists(_: u32) -> io::Result<bool> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn core_locked(_: &Path) -> io::Result<bool> {
    Err(io::ErrorKind::Unsupported.into())
}
