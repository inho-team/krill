//! Live machine state kept in Rust and exposed to Flutter.

pub mod event;

use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use anyhow::{Error, Result, anyhow, bail};
use flutter_rust_bridge::{frb, spawn_blocking_with};
use krill_client::ClientError;
use krill_client::watch::{
    Connector, Listener, Phase, RetryPolicy, TrackedTerm, Watch, WatchOptions,
    WatchSnapshot as ClientSnapshot, WatchUpdate as ClientUpdate,
};
use krill_protocol::agent::{Prompt, PromptOption};
use serde::Serialize;

use crate::api::session::{RPC_TIMEOUT, Session, open_client};
use crate::api::watch::event::{WatchEvent, watch_event};
use crate::frb_generated::StreamSink;

/// Connection parameters plus the running watch, once started.
#[frb(opaque)]
pub struct MachineWatch {
    app_dir: String,
    machine_id: String,
    daemon_exe: Option<String>,
    retry: RetryPolicy,
    watch: Mutex<Option<Arc<Watch>>>,
}

/// Prepares a watch on one machine without connecting yet.
#[frb(sync)]
#[must_use]
pub fn watch_machine(
    app_dir: String,
    machine_id: String,
    daemon_exe: Option<String>,
    retry_delay_ms: u32,
) -> MachineWatch {
    MachineWatch {
        app_dir,
        machine_id,
        daemon_exe,
        retry: RetryPolicy::Fixed(Duration::from_millis(u64::from(retry_delay_ms))),
        watch: Mutex::new(None),
    }
}

/// Prepares a watch with adaptive mobile retries.
#[frb(sync)]
#[must_use]
pub fn watch_mobile_machine(app_dir: String, machine_id: String) -> MachineWatch {
    MachineWatch {
        app_dir,
        machine_id,
        daemon_exe: None,
        retry: RetryPolicy::Mobile,
        watch: Mutex::new(None),
    }
}

impl MachineWatch {
    /// Starts connecting and delivers every update to the sink.
    ///
    /// # Errors
    /// Returns an error if the watch was already started or its thread cannot start.
    pub fn start(&self, sink: StreamSink<WatchUpdate>) -> Result<()> {
        let mut slot = lock(&self.watch);
        if slot.is_some() {
            bail!("watch already started");
        }
        let app_dir = self.app_dir.clone();
        let machine_id = self.machine_id.clone();
        let daemon_exe = self.daemon_exe.clone();
        let connect: Connector = Box::new(move || {
            open_client(&app_dir, &machine_id, daemon_exe.as_deref()).map_err(client_error)
        });
        let listener: Listener = Box::new(move |update| {
            // A closed stream only means Flutter stopped listening.
            drop(sink.add(WatchUpdate::from(update)));
        });
        let options = WatchOptions {
            retry: self.retry,
            rpc_timeout: RPC_TIMEOUT,
        };
        *slot = Some(Arc::new(Watch::start(connect, listener, options)?));
        Ok(())
    }

    /// Lends the live connection, or returns nothing while not connected.
    ///
    /// Dropping the returned session leaves the connection open.
    #[frb(sync)]
    pub fn session(&self) -> Option<Session> {
        let client = self.current()?.client()?;
        Some(Session::new(client, false))
    }

    /// Resets the retry policy and skips any remaining delay.
    #[frb(sync)]
    pub fn reconnect(&self) {
        if let Some(watch) = self.current() {
            watch.reconnect();
        }
    }

    /// Re-reads one terminal from the daemon.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` on failure, and `rpc:-32004:unavailable`
    /// when the watch is not started, closed or not connected.
    pub async fn refresh_term(&self, id: u32) -> Result<()> {
        let Some(watch) = self.current() else {
            bail!("rpc:-32004:unavailable");
        };
        spawn_blocking_with(move || watch.refresh(id), ())
            .await?
            .map_err(|message| anyhow!(message))
    }

    /// Offers a layout JSON read elsewhere, such as from a `layout.set` reply.
    #[frb(sync)]
    pub fn accept_layout(&self, json: String) {
        if let Some(watch) = self.current() {
            watch.accept_layout(json);
        }
    }

    /// Stops the watch and closes its connection; later calls do nothing.
    #[frb(sync)]
    pub fn close(&self) {
        drop(close_in_background(lock(&self.watch).take()));
    }

    fn current(&self) -> Option<Arc<Watch>> {
        lock(&self.watch).as_ref().map(Arc::clone)
    }
}

impl Drop for MachineWatch {
    fn drop(&mut self) {
        drop(close_in_background(lock(&self.watch).take()));
    }
}

/// Closes a watch on a one-shot thread so callers never wait for the driver to join.
///
/// Falls back to closing inline when the thread cannot be spawned.
fn close_in_background(watch: Option<Arc<Watch>>) -> Option<JoinHandle<()>> {
    let watch = watch?;
    let task = Arc::clone(&watch);
    if let Ok(handle) = thread::Builder::new()
        .name("krill-watch-close".into())
        .spawn(move || task.close())
    {
        return Some(handle);
    }
    watch.close();
    None
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Keeps a client error as is and wraps any other failure with its message.
fn client_error(error: Error) -> ClientError {
    match error.downcast::<ClientError>() {
        Ok(error) => error,
        Err(error) => ClientError::Io(std::io::Error::other(format!("{error:#}"))),
    }
}

/// One notification from a [`MachineWatch`].
#[derive(Clone, Debug, PartialEq)]
pub enum WatchUpdate {
    /// The observable state changed.
    State(WatchSnapshot),
    /// An event line as received from the daemon, with its typed form.
    Event {
        /// The line exactly as the daemon sent it.
        raw: String,
        /// The decoded event, or none for kinds the app does not read and
        /// for lines that do not decode.
        typed: Option<WatchEvent>,
    },
    /// The first snapshot after a reconnect arrived; sent before its `State`.
    Reconnected,
}

/// Where the connection is in its life cycle.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum WatchPhase {
    /// No snapshot has arrived yet.
    Connecting,
    /// The state mirrors the daemon.
    Live,
    /// The connection dropped and is being re-established.
    Reconnecting,
}

/// Everything Flutter needs to render a machine.
#[derive(Clone, Debug, PartialEq)]
pub struct WatchSnapshot {
    /// Increases whenever the connection is replaced.
    pub generation: u64,
    /// Connection life cycle.
    pub phase: WatchPhase,
    /// Whether the next connection attempt is still delayed.
    pub waiting_to_retry: bool,
    /// Terminals in identifier order.
    pub terms: Vec<WatchTerm>,
    /// Layout document as JSON, once known.
    pub layout_json: Option<String>,
    /// Latest failure, cleared on success.
    pub last_error: Option<String>,
}

/// One terminal as the UI sees it; enums use their wire names.
#[derive(Clone, Debug, PartialEq)]
pub struct WatchTerm {
    /// Stable session-local identifier.
    pub id: u32,
    /// Optional user-facing name.
    pub label: Option<String>,
    /// Launcher agent, else the agent of the reported session.
    pub agent: Option<String>,
    /// Working directory at spawn.
    pub cwd: Option<String>,
    /// Lifecycle: `starting`, `running`, `exited` or `unreachable`.
    pub state: String,
    /// Agent status: `working`, `blocked`, `done` or `idle`.
    pub status: Option<String>,
    /// Latest root report sequence.
    pub status_seq: u64,
    /// Width in columns.
    pub cols: u16,
    /// Height in rows.
    pub rows: u16,
    /// Size owner: `desktop`, `phone_driving` or `phone_sized`.
    pub size_mode: String,
    /// Unix milliseconds at which a phone size returns to the desktop size.
    pub restore_at_ms: Option<i64>,
    /// Exit code, if any.
    pub exit_code: Option<i32>,
    /// Exit signal, if any.
    pub exit_signal: Option<i32>,
    /// Dialog waiting for an answer.
    pub prompt: Option<WatchPrompt>,
    /// Unix milliseconds of the last status change.
    pub status_changed_at_ms: Option<i64>,
}

/// A dialog waiting for a response.
#[derive(Clone, Debug, PartialEq)]
pub struct WatchPrompt {
    /// `permission` or `question`.
    pub kind: String,
    /// Heading of the dialog.
    pub title: String,
    /// Context lines.
    pub body: Vec<String>,
    /// Numbered choices.
    pub options: Vec<WatchPromptOption>,
    /// Identifies this dialog when answering.
    pub fingerprint: String,
}

/// One numbered choice of a dialog.
#[derive(Clone, Debug, PartialEq)]
pub struct WatchPromptOption {
    /// Digit shown next to the choice.
    pub index: u32,
    /// Text shown next to the digit.
    pub label: String,
}

impl From<ClientUpdate> for WatchUpdate {
    fn from(update: ClientUpdate) -> Self {
        match update {
            ClientUpdate::State(snapshot) => Self::State(snapshot.into()),
            ClientUpdate::Event(line) => Self::Event {
                typed: watch_event(&line),
                raw: line,
            },
            ClientUpdate::Reconnected => Self::Reconnected,
        }
    }
}

impl From<ClientSnapshot> for WatchSnapshot {
    fn from(snapshot: ClientSnapshot) -> Self {
        Self {
            generation: snapshot.generation,
            phase: match snapshot.phase {
                Phase::Connecting => WatchPhase::Connecting,
                Phase::Live => WatchPhase::Live,
                Phase::Reconnecting => WatchPhase::Reconnecting,
            },
            waiting_to_retry: snapshot.waiting_to_retry,
            terms: snapshot.terms.into_iter().map(WatchTerm::from).collect(),
            layout_json: snapshot.layout_json,
            last_error: snapshot.last_error,
        }
    }
}

impl From<TrackedTerm> for WatchTerm {
    fn from(tracked: TrackedTerm) -> Self {
        let info = tracked.info;
        let agent = info
            .agent
            .or_else(|| info.session.as_ref().map(|session| session.agent));
        Self {
            id: info.id,
            label: info.label,
            agent: agent.map(|agent| wire_name(&agent)),
            cwd: info
                .cwd
                .map(|cwd: PathBuf| cwd.to_string_lossy().into_owned()),
            state: wire_name(&info.state),
            status: info.status.map(|status| wire_name(&status)),
            status_seq: info.status_seq,
            cols: info.cols,
            rows: info.rows,
            size_mode: wire_name(&info.size.mode),
            restore_at_ms: info
                .size
                .restore_at_ms
                .and_then(|millis| i64::try_from(millis).ok()),
            exit_code: info.exit_code,
            exit_signal: info.exit_signal,
            prompt: info.prompt.map(WatchPrompt::from),
            status_changed_at_ms: tracked.status_changed_at_ms,
        }
    }
}

impl From<Prompt> for WatchPrompt {
    fn from(prompt: Prompt) -> Self {
        Self {
            kind: wire_name(&prompt.kind),
            title: prompt.title,
            body: prompt.body,
            options: prompt
                .options
                .into_iter()
                .map(WatchPromptOption::from)
                .collect(),
            fingerprint: prompt.fingerprint,
        }
    }
}

impl From<PromptOption> for WatchPromptOption {
    fn from(option: PromptOption) -> Self {
        Self {
            index: u32::from(option.index),
            label: option.label,
        }
    }
}

/// Returns the serde name of a unit enum variant.
fn wire_name<T: Serialize>(value: &T) -> String {
    match serde_json::to_value(value) {
        Ok(serde_json::Value::String(name)) => name,
        _ => String::new(),
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::fs;
    use std::io::{Read, Write};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;
    use std::sync::Arc;
    use std::thread;
    use std::time::Duration;

    use anyhow::{Context as _, Result, ensure};
    use krill_client::watch::TrackedTerm;
    use krill_client::{Client, ConnectOptions};
    use krill_protocol::agent::AgentSession;
    use krill_protocol::api::{AgentKind, AgentState, TermInfo, TermState};
    use krill_protocol::paths::SessionPaths;
    use krill_protocol::rpc::{Request, Response};
    use krill_protocol::size::{SizeMode, TermSize};
    use krill_protocol::wire::{self, Frame, FrameReader, Kind};
    use serde_json::json;

    use std::sync::mpsc;
    use std::time::Instant;

    use krill_client::ClientError;
    use krill_client::watch::{Connector, RetryPolicy, Watch, WatchOptions};

    use super::{WatchTerm, close_in_background};
    use crate::api::session::Session;

    fn serve_once(listener: UnixListener) -> thread::JoinHandle<Result<()>> {
        thread::spawn(move || {
            let (mut socket, _) = listener.accept()?;
            socket.set_read_timeout(Some(Duration::from_secs(5)))?;
            let mut frames = FrameReader::new();
            let request = read_request(&mut socket, &mut frames)?;
            let payload = serde_json::to_vec(&Response {
                id: request.id,
                result: Ok(json!({"ok": true})),
            })?;
            let frame = Frame {
                channel: 0,
                kind: Kind::Data,
                payload,
            };
            socket.write_all(&wire::encode(&frame)?)?;
            Ok(())
        })
    }

    fn read_request(socket: &mut UnixStream, frames: &mut FrameReader) -> Result<Request> {
        let mut bytes = [0; 4096];
        loop {
            if let Some(frame) = frames.next()? {
                return Ok(serde_json::from_slice(&frame.payload)?);
            }
            let count = socket.read(&mut bytes)?;
            ensure!(count != 0, "closed before a request arrived");
            frames.push(bytes.get(..count).context("read exceeds the buffer")?);
        }
    }

    type Fixture = (PathBuf, Arc<Client>, thread::JoinHandle<Result<()>>);

    fn fixture(name: &str) -> Result<Fixture> {
        let home = PathBuf::from(format!("/tmp/krill-bridge-{name}-{}", std::process::id()));
        let paths = SessionPaths::at(home.clone(), "test");
        fs::create_dir_all(&paths.root)?;
        let listener = UnixListener::bind(&paths.core_sock)?;
        let server = serve_once(listener);
        let client = Client::connect_unversioned(&ConnectOptions::new(paths, PathBuf::new()))?;
        Ok((home, Arc::new(client), server))
    }

    #[test]
    fn close_returns_without_waiting_for_a_slow_connector() {
        let connect: Connector = Box::new(|| {
            thread::sleep(Duration::from_secs(2));
            Err(ClientError::Unavailable)
        });
        let options = WatchOptions {
            retry: RetryPolicy::Fixed(Duration::from_mins(1)),
            rpc_timeout: Duration::from_secs(1),
        };
        let watch = Watch::start(connect, Box::new(|_| {}), options).unwrap();
        // Let the driver enter the connector before closing.
        thread::sleep(Duration::from_millis(100));
        let started = Instant::now();
        let handle = close_in_background(Some(Arc::new(watch))).unwrap();
        assert!(started.elapsed() < Duration::from_secs(1));
        let (done, finished) = mpsc::channel();
        drop(thread::spawn(move || done.send(handle.join())));
        assert!(
            finished
                .recv_timeout(Duration::from_secs(10))
                .unwrap()
                .is_ok()
        );
    }

    #[test]
    fn borrowed_session_does_not_close_the_watch_client() {
        let (home, client, server) = fixture("borrowed").unwrap();
        drop(Session::new(Arc::clone(&client), false));
        let reply = client
            .call_json("ping".into(), json!({}), Duration::from_secs(5))
            .unwrap();
        assert_eq!(reply, json!({"ok": true}));
        server.join().unwrap().unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn owned_session_still_closes_on_drop() {
        let (home, client, server) = fixture("owned").unwrap();
        drop(Session::new(Arc::clone(&client), true));
        let result = client.call_json("ping".into(), json!({}), Duration::from_secs(5));
        assert!(result.is_err());
        drop(server);
        fs::remove_dir_all(home).unwrap();
    }

    #[test]
    fn watch_term_maps_agent_from_session_and_serde_names() {
        let info = TermInfo {
            id: 7,
            pid: 1,
            label: None,
            agent: None,
            session: Some(AgentSession {
                agent: AgentKind::Codex,
                session_id: "s".into(),
                transcript: None,
                codex_home: None,
            }),
            prompt: None,
            cwd: Some(PathBuf::from("/work")),
            worktree: None,
            cols: 80,
            rows: 24,
            size: TermSize {
                mode: SizeMode::PhoneDriving,
                restore_at_ms: Some(9),
            },
            state: TermState::Running,
            exit_code: None,
            exit_signal: None,
            status: Some(AgentState::Blocked),
            status_seq: 3,
            holder_pid: 0,
            holder_build: String::new(),
        };
        let term = WatchTerm::from(TrackedTerm {
            info,
            status_changed_at_ms: Some(5),
        });
        assert_eq!(term.agent.as_deref(), Some("codex"));
        assert_eq!(term.status.as_deref(), Some("blocked"));
        assert_eq!(term.size_mode, "phone_driving");
        assert_eq!(term.state, "running");
        assert_eq!(term.restore_at_ms, Some(9));
        assert_eq!(term.cwd.as_deref(), Some("/work"));
        assert_eq!(term.status_changed_at_ms, Some(5));
    }
}
