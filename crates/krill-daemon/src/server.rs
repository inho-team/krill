// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/server.rs, Apache-2.0.
//! Local framed RPC server for one session.

use std::error::Error;
use std::io;
use std::net::Shutdown;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, UNIX_EPOCH};
use std::{env, fs};

use crate::editor::{RecoveryWake, RecoveryWork};
use crate::orch::verify::Verifier;
use crate::paths::{self, SessionPaths};
use crate::platform::{self, Listener, Stream};
use crate::runtime::{Runtime, diagnostic};

mod connection;
mod deferred;
pub(crate) use deferred::DeferredReply;
#[cfg(all(unix, test))]
pub(crate) use deferred::ReplySink;
mod methods;
mod streams;
mod worker;
mod writer;

pub(crate) use methods::orch::{
    close_worker as orch_close_worker, notify as orch_notify, now as orch_now, reject, store_error,
};
pub(crate) use methods::{agent_state, term_info};
pub(crate) use streams::{Buffered, Next};

const ACCEPT_INTERVAL: Duration = Duration::from_millis(10);
const ACCEPT_BACKOFF: Duration = Duration::from_millis(100);
const MAX_ACCEPT_BACKOFF: Duration = Duration::from_secs(1);
const MAX_CONNECTIONS: usize = 256;
const RECOVERY_CHECKPOINT_INTERVAL: Duration = Duration::from_secs(1);
const RECOVERY_SWEEP_INTERVAL: Duration = Duration::from_mins(5);

pub(crate) struct Server {
    computer: crate::computer::Computer,
    pub(crate) editor: crate::editor::Editor,
    #[cfg(unix)]
    pub(crate) lsp: Arc<crate::lsp::manager::Manager>,
    next_conn: AtomicU64,
    pub(crate) runtime: Arc<Runtime>,
    pub(crate) store: Arc<crate::store_handle::StoreHandle>,
    pub(crate) wake: crate::orch::WakeEngine,
    verifier: Arc<Verifier>,
    weak: Weak<Self>,
    pub(crate) bot_launches: crate::bots::home_chat::LaunchLocks,
    pub(crate) bot_memory: Arc<Mutex<()>>,
    pub(crate) clock: crate::bots::clock::Clock,
    pub(crate) jobs: crate::bots::jobs::Runner,
    pub(crate) wiki: Arc<crate::wiki::WikiService>,
    #[cfg(unix)]
    pub(crate) share: Mutex<Option<Arc<crate::share::ShareService>>>,
    projects: Mutex<()>,
    layout_writes: Mutex<()>,
    pub(crate) receipted_runs: Mutex<()>,
    browser: crate::browser::Browser,
    pub(crate) agent_updates: crate::agent_update::AgentUpdates,
    pub(crate) git_ops: crate::git_ops::GitOps,
    usage: crate::usage::Usage,
    build_id: String,
    stopping: Arc<AtomicBool>,
    #[cfg(unix)]
    pub(crate) remote: Arc<crate::remote::Remote>,
    #[cfg(unix)]
    push: Arc<crate::push::Push>,
}

impl Server {
    /// Schedules delivery for a newly committed Inbox item on platforms with push support.
    #[cfg(unix)]
    pub(crate) fn schedule_inbox(&self, item: i64) {
        self.push.schedule_inbox(item);
    }

    /// Ignores the Inbox item because push delivery is not built on this platform.
    #[cfg(not(unix))]
    #[expect(
        clippy::unused_self,
        reason = "callers share one method signature across platforms"
    )]
    pub(crate) fn schedule_inbox(&self, item: i64) {
        let _ = item;
    }

    fn kick_verifier(&self) {
        self.verifier.kick(self.weak.clone());
    }
}

/// Runs the session's core until an OS signal or RPC requests shutdown.
///
/// The session lock is held from runtime startup through socket removal and shutdown.
///
/// # Errors
///
/// Returns an error if the socket, session runtime, or signal handling cannot be initialized.
pub fn serve(build_id: Option<String>) -> Result<(), Box<dyn Error>> {
    #[cfg(target_os = "macos")]
    crate::editor::watch::reserve_descriptors();
    let stopping = Arc::new(AtomicBool::new(false));
    let _signals = platform::install_shutdown(&stopping)?;
    let paths = SessionPaths::resolve()?;
    krill_protocol::socket::validate_path(&paths.core_sock)?;
    paths::ensure(&paths)?;
    let build_id = build_id.map_or_else(executable_build_id, Ok)?;
    let Some(runtime) = Runtime::start_serving(paths.clone(), build_id.clone(), &stopping)? else {
        return Ok(());
    };
    if stopping.load(Ordering::Acquire) {
        runtime.shutdown();
        return Ok(());
    }
    let (server, connections, outcome) = {
        let listener = match Listener::bind(&paths.core_sock) {
            Ok(listener) => listener,
            Err(error) => {
                runtime.shutdown();
                return Err(error.into());
            }
        };
        let server = build(&paths, runtime, build_id, stopping);
        restore_services(&server, &paths);
        let mut connections = Vec::new();
        let outcome = accept_with_recovery(&server, &listener, &mut connections);
        (server, connections, outcome)
    };
    server.runtime.cancel_terminal_waits();
    server.verifier.shutdown();
    server.wake.shutdown();
    #[cfg(unix)]
    server.stop_share();
    server.clock.shutdown();
    server.jobs.shutdown();
    #[cfg(unix)]
    server.remote.shutdown();
    for connection in &connections {
        drop(connection.socket.shutdown(Shutdown::Both));
    }
    for connection in connections {
        drop(connection.worker.join());
    }
    #[cfg(unix)]
    server.lsp.stop_all();
    #[cfg(unix)]
    server.agent_updates.stop_host_facts();
    let server =
        Arc::into_inner(server).ok_or_else(|| io::Error::other("connection still owns server"))?;
    Arc::into_inner(server.runtime)
        .ok_or_else(|| io::Error::other("wake engine still owns runtime"))?
        .shutdown();
    Ok(outcome?)
}

/// Assembles the server around a started runtime; nothing runs until the caller rearms.
fn build(
    paths: &SessionPaths,
    runtime: Runtime,
    build_id: String,
    stopping: Arc<AtomicBool>,
) -> Arc<Server> {
    let runtime = Arc::new(runtime);
    let wake = crate::orch::WakeEngine::new(
        &runtime,
        Arc::new(methods::orch::DatabaseMailbox(Arc::clone(&runtime.store))),
    );
    Arc::new_cyclic(|server: &Weak<Server>| {
        let store = Arc::clone(&runtime.store);
        let clock = crate::bots::clock::Clock::new(
            Arc::clone(&store),
            crate::bots::clock::on_due(server.clone()),
        );
        let jobs = crate::bots::jobs::Runner::new(
            server.clone(),
            crate::bots::jobs::krill_home(&paths.root),
            crate::bots::jobs::JobTimings::from_env(),
        );
        #[cfg(unix)]
        let remote = Arc::new(crate::remote::Remote::new(paths.clone(), server.clone()));
        #[cfg(unix)]
        let push = Arc::new(crate::push::Push::new(
            Arc::clone(&remote),
            Arc::clone(&store),
            paths.remote_push_key(),
            paths.push_settings(),
        ));
        let editor = crate::editor::Editor::new(paths);
        #[cfg(unix)]
        let lsp = methods::lsp::create(paths, &editor);
        Server {
            computer: crate::computer::Computer::new(&paths.root),
            editor,
            #[cfg(unix)]
            lsp,
            next_conn: AtomicU64::new(1),
            browser: crate::browser::Browser::start(paths, &runtime),
            agent_updates: crate::agent_update::AgentUpdates::new(&runtime, server),
            git_ops: crate::git_ops::GitOps::new(&runtime),
            usage: crate::usage::Usage::new(&runtime, paths.root.join("usage.sqlite")),
            store,
            runtime,
            projects: Mutex::new(()),
            layout_writes: Mutex::new(()),
            wake,
            verifier: Arc::new(Verifier::new(crate::bots::jobs::krill_home(&paths.root))),
            weak: server.clone(),
            receipted_runs: Mutex::new(()),
            bot_launches: crate::bots::home_chat::LaunchLocks::default(),
            bot_memory: Arc::new(Mutex::new(())),
            clock,
            jobs,
            wiki: Arc::new(crate::wiki::WikiService::new(
                paths.root.join("wiki-index.db"),
            )),
            #[cfg(unix)]
            share: Mutex::new(None),
            build_id,
            stopping,
            #[cfg(unix)]
            remote,
            #[cfg(unix)]
            push,
        }
    })
}

/// Restores persisted orchestration, bot jobs and remote services after [`build`].
fn restore_services(server: &Server, paths: &SessionPaths) {
    server.editor.docs.sweep_recovery();
    let weak = server.weak.clone();
    let db = paths.db();
    server.runtime.observe_exits(move |terminal| {
        if let Some(server) = weak.upgrade()
            && db.is_file()
            && let Ok(info) = server.runtime.terminal(terminal)
        {
            methods::orch::reconcile_exit(&server, &info);
        }
    });
    if paths.db().is_file() {
        methods::orch::restore(server);
        crate::bots::memory::recover(server);
        crate::bots::jobs::recover(server);
        // A secretary made before the wiki existed gets its curate job here.
        if let Err(error) = crate::wiki::curate::ensure_on_start(server) {
            diagnostic(format_args!("cannot add the wiki curate job: {error}"));
        }
        server.clock.rearm();
    }
    #[cfg(unix)]
    {
        if let Err(error) = server.remote.restore() {
            diagnostic(format_args!("cannot restore remote listener: {error}"));
        }
        server.runtime.push_on_status(Arc::clone(&server.push));
        server.restore_share(paths);
    }
}

pub(crate) struct Connection {
    socket: Stream,
    worker: JoinHandle<()>,
}

#[cfg(unix)]
impl Connection {
    pub(crate) fn stop(self) -> JoinHandle<()> {
        drop(self.socket.shutdown(Shutdown::Both));
        self.worker
    }
}

struct StopEditorRecovery<'a>(&'a RecoveryWake);

impl Drop for StopEditorRecovery<'_> {
    fn drop(&mut self) {
        self.0.stop();
    }
}

fn accept_with_recovery(
    server: &Arc<Server>,
    listener: &Listener,
    connections: &mut Vec<Connection>,
) -> io::Result<()> {
    thread::scope(|scope| {
        let docs = &server.editor.docs;
        let _sweep = thread::Builder::new()
            .name("editor-recovery".into())
            .spawn_scoped(scope, move || {
                run_editor_recovery(
                    &docs.recovery_wake,
                    RECOVERY_CHECKPOINT_INTERVAL,
                    RECOVERY_SWEEP_INTERVAL,
                    |work| match work {
                        RecoveryWork::Sweep => docs.sweep_recovery(),
                        RecoveryWork::Checkpoint => docs.checkpoint_pending(),
                    },
                );
            })?;
        let _stop = StopEditorRecovery(&docs.recovery_wake);
        accept(server, listener, connections)
    })
}

fn run_editor_recovery(
    wake: &RecoveryWake,
    checkpoint_interval: Duration,
    sweep_interval: Duration,
    mut maintain: impl FnMut(RecoveryWork),
) {
    let mut next_sweep = Instant::now() + sweep_interval;
    while let Some(work) = wake.wait(next_sweep, checkpoint_interval) {
        maintain(work);
        if work == RecoveryWork::Sweep {
            next_sweep = Instant::now() + sweep_interval;
        }
    }
}

fn accept(
    server: &Arc<Server>,
    listener: &Listener,
    connections: &mut Vec<Connection>,
) -> io::Result<()> {
    accept_until(
        &server.stopping,
        || {
            connections.retain(|connection| !connection.worker.is_finished());
            let stream = listener.accept()?;
            if connections.len() >= MAX_CONNECTIONS {
                drop(stream.shutdown(Shutdown::Both));
                return Ok(());
            }
            match start_connection(stream, Arc::clone(server), ConnectionOrigin::Local) {
                Ok(connection) => connections.push(connection),
                Err(error) => diagnostic(format_args!("cannot start RPC connection: {error}")),
            }
            Ok(())
        },
        thread::sleep,
    )
}

fn accept_until(
    stopping: &AtomicBool,
    mut attempt: impl FnMut() -> io::Result<()>,
    mut sleep: impl FnMut(Duration),
) -> io::Result<()> {
    let mut backoff = ACCEPT_BACKOFF;
    while !stopping.load(Ordering::Acquire) {
        match attempt() {
            Ok(()) => backoff = ACCEPT_BACKOFF,
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                sleep(ACCEPT_INTERVAL);
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            Err(error) if platform::listener_unusable(&error) => return Err(error),
            Err(error) => {
                diagnostic(format_args!(
                    "RPC accept failed: {error}; retrying in {backoff:?}"
                ));
                sleep(backoff);
                backoff = (backoff * 2).min(MAX_ACCEPT_BACKOFF);
            }
        }
    }
    Ok(())
}

pub(crate) enum ConnectionOrigin {
    Local,
    #[cfg(unix)]
    Remote(Arc<crate::remote::DeviceConnection>),
}

impl ConnectionOrigin {
    #[cfg(unix)]
    fn remote_device(&self) -> Option<&str> {
        match self {
            Self::Local => None,
            Self::Remote(device) => Some(&device.id),
        }
    }
}

pub(crate) fn start_connection(
    socket: Stream,
    server: Arc<Server>,
    origin: ConnectionOrigin,
) -> io::Result<Connection> {
    let reader = socket.try_clone()?;
    let worker = thread::Builder::new()
        .name("rpc-reader".into())
        .spawn(move || connection::serve(reader, &server, origin))?;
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

#[cfg(unix)]
impl Server {
    /// Returns the enabled shared wiki service, if any.
    pub(crate) fn share_service(&self) -> Option<Arc<crate::share::ShareService>> {
        self.share
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .clone()
    }

    pub(crate) fn notify_local_host_ref(&self) {
        if let Some(share) = self.share_service() {
            share.on_local_ref_changed(&share.local_ref());
        }
    }

    pub(crate) fn notify_shared_main(&self) {
        if let Some(share) = self.share_service() {
            share.on_local_ref_changed(crate::share::MAIN);
        }
    }

    /// Reads the identity used for local host refs and authenticated pairing.
    pub(crate) fn remote_identity(&self) -> io::Result<krill_protocol::remote::KeyPair> {
        self.remote.identity()
    }

    fn restore_share(&self, paths: &SessionPaths) {
        let session = paths
            .root
            .file_name()
            .and_then(std::ffi::OsStr::to_str)
            .unwrap_or_default();
        match crate::share::ShareService::open(self.weak.clone(), session) {
            Ok(Some(service)) => {
                crate::share::host_ref::refresh_facts(self);
                service.restore_local_queue(self);
                let service = Arc::new(service);
                *self
                    .share
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner) =
                    Some(Arc::clone(&service));
                self.clock.set_share_retries(true);
                service.on_start();
            }
            Ok(None) => {}
            Err(error) => diagnostic(format_args!("cannot restore wiki sharing: {error}")),
        }
    }

    fn stop_share(&self) {
        self.clock.set_share_retries(false);
        let share = self
            .share
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .take();
        if let Some(share) = share {
            share.shutdown();
        }
    }
}

#[cfg(unix)]
impl Server {
    pub(crate) fn activate_migrated_share(&self) {
        if self.share_service().is_none() {
            self.restore_share(self.remote.session_paths());
        }
    }

    pub(crate) fn deactivate_migrated_share(&self) {
        self.stop_share();
    }
}

#[cfg(test)]
mod tests {
    use super::{
        Duration, Instant, RecoveryWake, RecoveryWork, StopEditorRecovery, accept_until,
        run_editor_recovery,
    };
    use std::io;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc;

    #[test]
    fn idle_editor_recovery_does_not_checkpoint() {
        let wake = RecoveryWake::default();
        let (record, calls) = mpsc::channel();
        let (start, started) = mpsc::channel();
        let checkpoint_interval = Duration::from_millis(100);
        let idle_interval = Duration::from_millis(300);
        let observe = move |work| {
            let _recorded = record.send((work, Instant::now()));
        };
        let (ready, idle, requested_at, call, idle_again) = std::thread::scope(|scope| {
            let signal = &wake;
            let _worker = scope.spawn(move || {
                let _started = start.send(());
                run_editor_recovery(signal, checkpoint_interval, Duration::from_mins(5), observe);
            });
            let _stop = StopEditorRecovery(&wake);
            let ready = started.recv_timeout(Duration::from_secs(3));
            let idle = calls.recv_timeout(idle_interval);
            let requested_at = Instant::now();
            wake.request();
            wake.request();
            let call = calls.recv_timeout(Duration::from_secs(3));
            let idle_again = calls.recv_timeout(idle_interval);
            (ready, idle, requested_at, call, idle_again)
        });
        assert_eq!(ready, Ok(()));
        assert_eq!(idle, Err(mpsc::RecvTimeoutError::Timeout));
        assert!(
            matches!(call, Ok((RecoveryWork::Checkpoint, at)) if at - requested_at >= checkpoint_interval)
        );
        assert_eq!(idle_again, Err(mpsc::RecvTimeoutError::Timeout));
    }

    #[test]
    fn transient_accept_error_keeps_serving() {
        let stopping = AtomicBool::new(false);
        let mut failures = 0;
        let mut delays = Vec::new();
        let result = accept_until(
            &stopping,
            || {
                if failures < 6 {
                    failures += 1;
                    return Err(io::ErrorKind::ConnectionAborted.into());
                }
                stopping.store(true, Ordering::Release);
                Ok(())
            },
            |delay| delays.push(delay),
        );
        assert!(result.is_ok());
        assert_eq!(
            delays,
            [100, 200, 400, 800, 1000, 1000].map(Duration::from_millis)
        );
    }
}
