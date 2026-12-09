// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/client.rs, Apache-2.0.

use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::path::Path;
use std::time::Duration;

use crate::ClientError;
use crate::remote::Pipe;

pub(crate) enum Socket {
    Local(LocalSocket),
    Remote(Pipe),
}

pub(crate) fn connect(path: &Path) -> Result<Socket, ClientError> {
    imp::connect(path).map(Socket::Local)
}

impl Socket {
    pub(crate) fn try_clone(&self) -> io::Result<Self> {
        match self {
            Self::Local(socket) => socket.try_clone().map(Self::Local),
            Self::Remote(pipe) => Ok(Self::Remote(pipe.clone())),
        }
    }

    pub(crate) fn set_write_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        match self {
            Self::Local(socket) => socket.set_write_timeout(timeout),
            Self::Remote(pipe) => pipe.set_write_timeout(timeout),
        }
    }

    pub(crate) fn shutdown(&self, how: Shutdown) -> io::Result<()> {
        match self {
            Self::Local(socket) => socket.shutdown(how),
            Self::Remote(pipe) => {
                pipe.shutdown(how);
                Ok(())
            }
        }
    }
}

impl Read for Socket {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Local(socket) => socket.read(buf),
            Self::Remote(pipe) => pipe.read(buf),
        }
    }
}

impl Write for Socket {
    fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
        match self {
            Self::Local(socket) => socket.write(buf),
            Self::Remote(pipe) => pipe.write(buf),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            Self::Local(socket) => socket.flush(),
            Self::Remote(pipe) => pipe.flush(),
        }
    }
}

#[cfg(unix)]
mod imp {
    use std::fs::{DirBuilder, File, OpenOptions};
    use std::io;
    use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};
    use std::os::unix::net::UnixStream;
    use std::path::Path;
    use std::process::Stdio;

    use process_wrap::std::{CommandWrap, ProcessSession};
    use rustix::fs::{FlockOperation, flock};
    use rustix::process::{Pid, Signal, kill_process};

    use crate::ClientError;

    pub(crate) type LocalSocket = UnixStream;
    pub(crate) type Child = Box<dyn process_wrap::std::ChildWrapper>;

    pub(super) fn connect(path: &Path) -> Result<LocalSocket, ClientError> {
        krill_protocol::socket::validate_path(path).map_err(ClientError::SocketPathTooLong)?;
        Ok(LocalSocket::connect(path)?)
    }

    pub(crate) fn create_session_dir(path: &Path) -> io::Result<()> {
        DirBuilder::new().mode(0o700).recursive(true).create(path)
    }

    pub(crate) fn lock_file(path: &Path) -> io::Result<File> {
        OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .mode(0o600)
            .open(path)
    }

    pub(crate) fn try_lock(file: &File) -> io::Result<bool> {
        match flock(file, FlockOperation::NonBlockingLockExclusive) {
            Ok(()) => Ok(true),
            Err(rustix::io::Errno::WOULDBLOCK | rustix::io::Errno::INTR) => Ok(false),
            Err(error) => Err(error.into()),
        }
    }

    pub(crate) fn launch(exe: &Path, home: &Path, session: &str) -> io::Result<Child> {
        CommandWrap::with_new(exe, |command| {
            let _command = command
                .arg("serve")
                .env("KRILL_HOME", home)
                .env("KRILL_SESSION", session)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null());
        })
        .wrap(ProcessSession)
        .spawn()
    }

    pub(crate) fn exited(child: &mut Child) -> io::Result<bool> {
        Ok(child.try_wait()?.is_some())
    }

    pub(crate) fn wait(mut child: Child) {
        drop(child.wait());
    }

    pub(crate) fn cancel(mut child: Child) {
        if matches!(child.try_wait(), Ok(None))
            && let Some(pid) = i32::try_from(child.id()).ok().and_then(Pid::from_raw)
        {
            let _signal = kill_process(pid, Signal::KILL);
        }
        wait(child);
    }
}

#[cfg(not(unix))]
mod imp {
    use std::fs::File;
    use std::io::{self, Read, Write};
    use std::net::Shutdown;
    use std::path::Path;
    use std::time::Duration;

    use crate::ClientError;

    pub(crate) enum LocalSocket {}
    #[derive(Clone, Copy)]
    pub(crate) enum Child {}

    pub(super) fn connect(_: &Path) -> Result<LocalSocket, ClientError> {
        Err(ClientError::Unsupported)
    }

    pub(crate) fn create_session_dir(_: &Path) -> io::Result<()> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(crate) fn lock_file(_: &Path) -> io::Result<File> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(crate) fn try_lock(_: &File) -> io::Result<bool> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(crate) fn launch(_: &Path, _: &Path, _: &str) -> io::Result<Child> {
        Err(io::ErrorKind::Unsupported.into())
    }

    pub(crate) fn exited(child: &mut Child) -> io::Result<bool> {
        match *child {}
    }

    pub(crate) fn wait(child: Child) {
        match child {}
    }

    pub(crate) fn cancel(child: Child) {
        match child {}
    }

    impl LocalSocket {
        pub(crate) fn try_clone(&self) -> io::Result<Self> {
            match *self {}
        }

        pub(crate) fn set_write_timeout(&self, _: Option<Duration>) -> io::Result<()> {
            match *self {}
        }

        pub(crate) fn shutdown(&self, _: Shutdown) -> io::Result<()> {
            match *self {}
        }
    }

    impl Read for LocalSocket {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            match *self {}
        }
    }

    impl Write for LocalSocket {
        fn write(&mut self, _: &[u8]) -> io::Result<usize> {
            match *self {}
        }

        fn flush(&mut self) -> io::Result<()> {
            match *self {}
        }
    }
}

pub(crate) use imp::{
    Child, LocalSocket, cancel, create_session_dir, exited, launch, lock_file, try_lock, wait,
};
