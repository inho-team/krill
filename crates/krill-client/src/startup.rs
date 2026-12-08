// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/client.rs, Apache-2.0.

use std::io;
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use krill_protocol::paths::SessionPaths;

use crate::platform::{self, Socket};
use crate::{ClientError, ConnectOptions};

const RETRY: Duration = Duration::from_millis(10);

pub(crate) fn connect(options: &ConnectOptions, start: Instant) -> Result<Socket, ClientError> {
    let paths = &options.paths;
    match platform::connect(&paths.core_sock) {
        Err(error) if options.autostart && absent(&error) => {}
        result => return result,
    }

    platform::create_session_dir(&paths.root)?;
    let start_lock = platform::lock_file(&paths.start_lock)?;
    while !platform::try_lock(&start_lock)? {
        if let Some(socket) = existing(paths)? {
            return Ok(socket);
        }
        pause(options, start)?;
    }

    // The previous generation may still be shutting down after its socket closes.
    let core_lock = platform::lock_file(&paths.core_lock)?;
    loop {
        if let Some(socket) = existing(paths)? {
            return Ok(socket);
        }
        if platform::try_lock(&core_lock)? {
            break;
        }
        pause(options, start)?;
    }
    drop(core_lock);
    launch_and_wait(options, start)
}

fn launch_and_wait(options: &ConnectOptions, start: Instant) -> Result<Socket, ClientError> {
    let (home, session) = options
        .paths
        .root
        .parent()
        .filter(|parent| parent.ends_with("sessions"))
        .and_then(|parent| parent.parent())
        .zip(
            options
                .paths
                .root
                .file_name()
                .and_then(|name| name.to_str()),
        )
        .ok_or_else(|| ClientError::Protocol("invalid session directory for autostart".into()))?;
    let home = if home.as_os_str().is_empty() {
        std::path::Path::new(".")
    } else {
        home
    };
    let (reap, receiver) = mpsc::channel();
    let _reaper = thread::Builder::new()
        .name("krill-daemon-reaper".into())
        .spawn(move || {
            if let Ok(child) = receiver.recv() {
                platform::wait(child);
            }
        })?;
    let mut child = platform::launch(&options.daemon_exe, home, session)?;
    match wait_for_socket(options, start, &mut child) {
        Ok(socket) => {
            if let Err(error) = reap.send(child) {
                platform::cancel(error.0);
                return Err(ClientError::DaemonExited);
            }
            Ok(socket)
        }
        Err(error) => {
            // Keep the start lock until our failed launch has been reaped.
            platform::cancel(child);
            Err(error)
        }
    }
}

fn wait_for_socket(
    options: &ConnectOptions,
    start: Instant,
    child: &mut platform::Child,
) -> Result<Socket, ClientError> {
    loop {
        if let Some(socket) = existing(&options.paths)? {
            return Ok(socket);
        }
        if platform::exited(child)? {
            return Err(ClientError::DaemonExited);
        }
        pause(options, start)?;
    }
}

fn existing(paths: &SessionPaths) -> Result<Option<Socket>, ClientError> {
    match platform::connect(&paths.core_sock) {
        Ok(socket) => Ok(Some(socket)),
        Err(error) if absent(&error) => Ok(None),
        Err(error) => Err(error),
    }
}

fn absent(error: &ClientError) -> bool {
    matches!(error, ClientError::Io(error)
        if matches!(error.kind(), io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused))
}

fn pause(options: &ConnectOptions, start: Instant) -> Result<(), ClientError> {
    let remaining = options.connect_timeout.saturating_sub(start.elapsed());
    if remaining.is_zero() {
        return Err(ClientError::Timeout);
    }
    thread::sleep(remaining.min(RETRY));
    Ok(())
}
