// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/server.rs, Apache-2.0.
//! Local framed RPC server for one session.

use std::error::Error;
use std::io;
use std::net::Shutdown;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, JoinHandle};
use std::time::{Duration, UNIX_EPOCH};
use std::{env, fs};

use crate::paths::{self, SessionPaths};
use crate::platform::{self, Listener, Stream};
use crate::runtime::{Runtime, diagnostic};
use crate::viewers::Viewers;

mod connection;
mod methods;
mod streams;

pub(crate) use methods::{agent_state, term_info};
pub(crate) use streams::{Buffered, Next};

const ACCEPT_INTERVAL: Duration = Duration::from_millis(10);

struct Server {
    runtime: Runtime,
    build_id: String,
    stopping: Arc<AtomicBool>,
    viewers: Viewers,
}

/// Runs the session's core until an OS signal or RPC requests shutdown.
///
/// The session lock is held from runtime startup through socket removal and shutdown.
///
/// # Errors
///
/// Returns an error if the socket, session runtime, or signal handling cannot be initialized.
pub fn serve(build_id: Option<String>) -> Result<(), Box<dyn Error>> {
    let stopping = Arc::new(AtomicBool::new(false));
    let _signals = platform::install_shutdown(&stopping)?;
    let paths = SessionPaths::resolve()?;
    paths::ensure(&paths)?;
    let build_id = build_id.map_or_else(executable_build_id, Ok)?;
    let Some(runtime) = Runtime::start_serving(paths.clone(), build_id.clone(), &stopping)? else {
        return Ok(());
    };
    if stopping.load(Ordering::Acquire) {
        runtime.shutdown();
        return Ok(());
    }
    let listener = match Listener::bind(&paths.core_sock) {
        Ok(listener) => listener,
        Err(error) => {
            runtime.shutdown();
            return Err(error.into());
        }
    };
    let server = Arc::new(Server {
        runtime,
        build_id,
        stopping,
        viewers: Viewers::default(),
    });
    let mut connections = Vec::new();
    let outcome = accept(&server, &listener, &mut connections);
    drop(listener);
    for connection in &connections {
        drop(connection.socket.shutdown(Shutdown::Both));
    }
    for connection in connections {
        drop(connection.worker.join());
    }
    Arc::into_inner(server)
        .ok_or_else(|| io::Error::other("connection still owns runtime"))?
        .runtime
        .shutdown();
    Ok(outcome?)
}

struct Connection {
    socket: Stream,
    worker: JoinHandle<()>,
}

fn accept(
    server: &Arc<Server>,
    listener: &Listener,
    connections: &mut Vec<Connection>,
) -> io::Result<()> {
    while !server.stopping.load(Ordering::Acquire) {
        connections.retain(|connection| !connection.worker.is_finished());
        match listener.accept() {
            Ok(stream) => match start_connection(stream, Arc::clone(server)) {
                Ok(connection) => connections.push(connection),
                Err(error) => diagnostic(format_args!("cannot start RPC connection: {error}")),
            },
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                thread::sleep(ACCEPT_INTERVAL);
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) => return Err(error),
        }
    }
    Ok(())
}

fn start_connection(socket: Stream, server: Arc<Server>) -> io::Result<Connection> {
    let reader = socket.try_clone()?;
    let worker = thread::Builder::new()
        .name("rpc-reader".into())
        .spawn(move || connection::serve(reader, &server))?;
    Ok(Connection { socket, worker })
}

fn executable_build_id() -> io::Result<String> {
    let executable = fs::metadata(env::current_exe()?)?;
    let modified = executable.modified()?;
    let stamp = match modified.duration_since(UNIX_EPOCH) {
        Ok(offset) => offset.as_nanos().to_string(),
        Err(offset) => format!("-{}", offset.duration().as_nanos()),
    };
    Ok(format!(
        "{}-{}-{stamp}",
        env!("CARGO_PKG_VERSION"),
        executable.len()
    ))
}
