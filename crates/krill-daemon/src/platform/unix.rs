use std::fs::{self, DirBuilder, File, OpenOptions, Permissions};
use std::io::{self, Read, Write};
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::os::unix::net::UnixListener;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;
use signal_hook::consts::{SIGINT, SIGTERM};
use signal_hook::{SigId, flag, low_level};

mod orchestration;

pub(crate) use std::os::unix::net::UnixStream as Stream;

pub(crate) const TERMINATE_SIGNAL: i32 = SIGTERM;

pub(crate) struct Listener {
    path: PathBuf,
    socket: UnixListener,
}

impl Listener {
    /// The caller must hold the session lock before binding or unlinking a stale address.
    pub(crate) fn bind(path: &Path) -> io::Result<Self> {
        match fs::symlink_metadata(path) {
            Ok(metadata) if metadata.file_type().is_socket() => match Stream::connect(path) {
                Err(error) if error.kind() == io::ErrorKind::ConnectionRefused => {
                    fs::remove_file(path)?;
                }
                Err(error) => return Err(error),
                Ok(_) => return Err(io::ErrorKind::AddrInUse.into()),
            },
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
            Ok(_) => return Err(io::ErrorKind::AddrInUse.into()),
        }
        let listener = Self {
            path: path.to_owned(),
            socket: UnixListener::bind(path)?,
        };
        fs::set_permissions(path, Permissions::from_mode(0o600))?;
        listener.socket.set_nonblocking(true)?;
        Ok(listener)
    }

    pub(crate) fn accept(&self) -> io::Result<Stream> {
        let (stream, _) = self.socket.accept()?;
        Ok(stream)
    }
}

impl Drop for Listener {
    fn drop(&mut self) {
        drop(fs::remove_file(&self.path));
    }
}

pub(crate) struct SignalHandlers(Vec<SigId>);

impl Drop for SignalHandlers {
    fn drop(&mut self) {
        for id in self.0.drain(..) {
            let _removed = low_level::unregister(id);
        }
    }
}

pub(crate) fn install_shutdown(stop: &Arc<AtomicBool>) -> io::Result<SignalHandlers> {
    let mut handlers = SignalHandlers(Vec::new());
    let seen_signal = Arc::new(AtomicBool::new(false));
    for signal in [SIGTERM, SIGINT] {
        // Conditional handlers run before recording the first signal.
        handlers.0.push(flag::register_conditional_shutdown(
            signal,
            128 + signal,
            Arc::clone(&seen_signal),
        )?);
        handlers
            .0
            .push(flag::register(signal, Arc::clone(&seen_signal))?);
        handlers.0.push(flag::register(signal, Arc::clone(stop))?);
    }
    Ok(handlers)
}

pub(crate) fn listener_unusable(error: &io::Error) -> bool {
    error.kind() == io::ErrorKind::Unsupported
        || [Errno::BADF, Errno::NOTSOCK, Errno::INVAL]
            .iter()
            .any(|errno| Some(errno.raw_os_error()) == error.raw_os_error())
}

pub(crate) struct Wake {
    stream: Stream,
    pending: AtomicBool,
}

pub(crate) struct WakeReader {
    stream: Stream,
    signal: Arc<Wake>,
}

impl WakeReader {
    pub(crate) fn pair() -> io::Result<(Self, Arc<Wake>)> {
        let (stream, sender) = Stream::pair()?;
        stream.set_nonblocking(true)?;
        sender.set_nonblocking(true)?;
        let signal = Arc::new(Wake {
            stream: sender,
            pending: AtomicBool::new(false),
        });
        Ok((
            Self {
                stream,
                signal: Arc::clone(&signal),
            },
            signal,
        ))
    }

    pub(crate) fn clear(&mut self) {
        let mut bytes = [0; 256];
        loop {
            match self.stream.read(&mut bytes) {
                Ok(count) if count > 0 => {}
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                _ => break,
            }
        }
        // The writer checks every source after clearing, including notifications coalesced here.
        self.signal.pending.store(false, Ordering::Release);
    }

    pub(crate) fn wait(&self, socket: &Stream, stall: Option<Duration>) -> io::Result<()> {
        if let Some(stall) = stall {
            poll_ready(
                &mut [
                    PollFd::new(&self.stream, PollFlags::IN),
                    PollFd::new(socket, PollFlags::OUT),
                ],
                Some(&timespec(stall)),
            )
        } else {
            self.wait_idle(None)
        }
    }

    pub(crate) fn wait_idle(&self, timeout: Option<Duration>) -> io::Result<()> {
        let timeout = timeout.map(timespec);
        poll_ready(
            &mut [PollFd::new(&self.stream, PollFlags::IN)],
            timeout.as_ref(),
        )
    }
}

fn timespec(duration: Duration) -> Timespec {
    Timespec {
        tv_sec: i64::try_from(duration.as_secs()).unwrap_or(i64::MAX),
        tv_nsec: duration.subsec_nanos().into(),
    }
}

impl Wake {
    pub(crate) fn notify(&self) {
        if self.pending.swap(true, Ordering::AcqRel) {
            return;
        }
        let mut stream = &self.stream;
        while let Err(error) = stream.write(&[1]) {
            if error.kind() != io::ErrorKind::Interrupted {
                break;
            }
        }
    }
}

pub(crate) fn wait_readable(socket: &Stream) -> io::Result<()> {
    poll_ready(&mut [PollFd::new(socket, PollFlags::IN)], None)
}

fn poll_ready(fds: &mut [PollFd<'_>], timeout: Option<&Timespec>) -> io::Result<()> {
    match poll(fds, timeout) {
        Ok(_) | Err(Errno::INTR) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

pub(crate) fn private_dir(path: &Path) -> io::Result<()> {
    DirBuilder::new().mode(0o700).recursive(true).create(path)?;
    if !fs::symlink_metadata(path)?.is_dir() {
        return Err(io::Error::from(io::ErrorKind::NotADirectory));
    }
    fs::set_permissions(path, Permissions::from_mode(0o700))
}

pub(crate) fn private_dir_new(path: &Path) -> io::Result<()> {
    DirBuilder::new().mode(0o700).create(path)
}

pub(crate) fn private_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)
}

pub(crate) fn endpoint_identity(path: &Path) -> io::Result<(u64, u64, bool)> {
    let metadata = fs::symlink_metadata(path)?;
    Ok((metadata.dev(), metadata.ino(), metadata.is_file()))
}
