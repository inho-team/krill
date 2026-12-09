use std::fs::File;
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

mod orchestration;

pub(crate) struct Stream;

pub(crate) const TERMINATE_SIGNAL: i32 = 15;

pub(crate) struct Listener;

impl Listener {
    pub(crate) fn bind(_path: &Path) -> io::Result<Self> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn accept(&self) -> io::Result<Stream> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

pub(crate) struct SignalHandlers;

pub(crate) fn install_shutdown(_stop: &Arc<AtomicBool>) -> io::Result<SignalHandlers> {
    Err(io::ErrorKind::Unsupported.into())
}

impl Stream {
    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn set_nonblocking(&self, _enabled: bool) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(crate) fn connect(_path: &Path) -> io::Result<Self> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn try_clone(&self) -> io::Result<Self> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn set_read_timeout(&self, _timeout: Option<Duration>) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn set_write_timeout(&self, _timeout: Option<Duration>) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn shutdown(&self, _how: Shutdown) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

pub(crate) struct Wake;
pub(crate) struct WakeReader;

impl WakeReader {
    pub(crate) fn pair() -> io::Result<(Self, Arc<Wake>)> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn clear(&mut self) {}

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn wait(&self, _socket: &Stream, _stall: Option<Duration>) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn wait_idle(&self, _timeout: Option<Duration>) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Wake {
    #[expect(clippy::unused_self, reason = "matches the Unix method signature")]
    pub(crate) fn notify(&self) {}
}

pub(crate) fn wait_readable(_socket: &Stream) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn listener_unusable(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::Unsupported
}

impl Read for Stream {
    fn read(&mut self, _buf: &mut [u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

impl Write for Stream {
    fn write(&mut self, _buf: &[u8]) -> io::Result<usize> {
        Err(io::ErrorKind::Unsupported.into())
    }

    fn flush(&mut self) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }
}

pub(crate) fn private_dir(_path: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn private_dir_new(_path: &Path) -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn private_file(_path: &Path) -> io::Result<File> {
    Err(io::ErrorKind::Unsupported.into())
}

pub(crate) fn endpoint_identity(_path: &Path) -> io::Result<(u64, u64, bool)> {
    Err(io::ErrorKind::Unsupported.into())
}
