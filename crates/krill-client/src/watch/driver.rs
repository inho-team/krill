//! Thread driver that feeds one daemon connection into a [`WatchState`].

use std::io;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use krill_protocol::api::{Empty, LS, LsResult, TermId};
use krill_protocol::layout::LAYOUT_GET;
use serde_json::{Map, Value};

use super::state::{LineOutcome, Phase, RetryPolicy, TermBatch, WatchSnapshot, WatchState};
use crate::connection::lock;
use crate::events::EventLines;
use crate::{Client, ClientError};

/// Event lines buffered before the reader stops and the daemon reports `missed`.
const QUEUE: usize = 1024;
/// How often teardown drains the queue while waiting for the reader to exit.
const DRAIN_TICK: Duration = Duration::from_millis(10);

/// One notification from a running [`Watch`].
#[derive(Clone, Debug, PartialEq)]
pub enum WatchUpdate {
    /// The observable state changed.
    State(WatchSnapshot),
    /// A raw event line as received from the daemon.
    Event(String),
    /// The first snapshot after a reconnect arrived; sent before its `State`.
    Reconnected,
}

/// Opens a negotiated connection; called again after every lost connection.
pub type Connector = Box<dyn FnMut() -> Result<Client, ClientError> + Send>;

/// Receives updates on the driver thread; must not block for long.
///
/// Calling [`Watch::refresh`] from the listener deadlocks: the driver thread
/// would wait for an answer only it can send.
pub type Listener = Box<dyn Fn(WatchUpdate) + Send>;

/// Timing for a [`Watch`].
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct WatchOptions {
    /// Delay policy between attempts to connect.
    pub retry: RetryPolicy,
    /// Deadline for each `events.subscribe`, `ls` and `layout.get` call.
    pub rpc_timeout: Duration,
}

/// Keeps a [`WatchState`] in sync with a daemon on a background thread.
///
/// The driver reconnects after failures and reports every change to its
/// [`Listener`]. Dropping the watch calls [`Watch::close`].
pub struct Watch {
    shared: Arc<Shared>,
    commands: Sender<Command>,
    wake: SyncSender<Input>,
    driver: Mutex<Option<JoinHandle<()>>>,
}

impl Watch {
    /// Starts the driver thread, which connects right away.
    ///
    /// # Errors
    /// Returns [`ClientError::Io`] if the thread cannot be spawned.
    pub fn start(
        connect: Connector,
        listener: Listener,
        options: WatchOptions,
    ) -> Result<Self, ClientError> {
        let (wake, inputs) = mpsc::sync_channel(QUEUE);
        let (commands, command_rx) = mpsc::channel();
        let shared = Arc::new(Shared::default());
        let driver = Driver {
            connect,
            listener,
            options,
            shared: Arc::clone(&shared),
            inputs,
            sender: wake.clone(),
            commands: command_rx,
            state: WatchState::new(),
            conn: 0,
            waiters: Vec::new(),
            stall: None,
            session_lost: true,
            notify: false,
            live: false,
        };
        let handle = thread::Builder::new()
            .name("krill-watch".into())
            .spawn(move || driver.run())?;
        Ok(Self {
            shared,
            commands,
            wake,
            driver: Mutex::new(Some(handle)),
        })
    }

    /// Returns the connection while the state is live.
    pub fn client(&self) -> Option<Arc<Client>> {
        lock(&self.shared.link)
            .as_ref()
            .filter(|link| link.live)
            .map(|link| Arc::clone(&link.client))
    }

    /// Resets the retry policy and skips any remaining delay.
    ///
    /// Leaves a live connection or an in-progress attempt alone.
    pub fn reconnect(&self) {
        self.shared.retry_requested.store(true, Ordering::Release);
        drop(self.wake.try_send(Input::Wake));
    }

    /// Blocks until an `ls` that includes `id` finishes.
    ///
    /// An `id` the daemon does not know is removed from the state and still
    /// succeeds.
    ///
    /// # Errors
    /// Returns the `ls` failure as an `rpc:<code>:<message>` or display string,
    /// or `rpc:-32004:unavailable` when the state is not live or the
    /// connection is lost before the refresh runs.
    pub fn refresh(&self, id: TermId) -> Result<(), String> {
        let conn = lock(&self.shared.link)
            .as_ref()
            .filter(|link| link.live)
            .map(|link| link.conn)
            .ok_or_else(unavailable)?;
        let (reply, answer) = mpsc::channel();
        self.send(Command::Refresh { conn, id, reply });
        answer.recv().unwrap_or_else(|_| Err(unavailable()))
    }

    /// Offers a layout read elsewhere, such as from a `layout.set` reply.
    ///
    /// The driver keeps it unless its `rev` is older than the current layout,
    /// and drops it unless the connection that was live when this was called
    /// is still live.
    pub fn accept_layout(&self, json: String) {
        let conn = lock(&self.shared.link)
            .as_ref()
            .filter(|link| link.live)
            .map(|link| link.conn);
        if let Some(conn) = conn {
            self.send(Command::AcceptLayout { conn, json });
        }
    }

    /// Stops the driver, closes the connection and joins both threads.
    ///
    /// No update reaches the listener after this returns. Called from the
    /// listener, it signals the driver without waiting for it.
    pub fn close(&self) {
        self.shared.closed.store(true, Ordering::SeqCst);
        if let Some(link) = lock(&self.shared.link).as_ref() {
            link.shut();
        }
        // A full queue already guarantees the driver wakes up.
        drop(self.wake.try_send(Input::Wake));
        let handle = lock(&self.driver).take();
        if let Some(handle) = handle.filter(|h| h.thread().id() != thread::current().id()) {
            drop(handle.join());
        }
    }

    fn send(&self, command: Command) {
        if self.commands.send(command).is_ok() {
            drop(self.wake.try_send(Input::Wake));
        }
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.close();
    }
}

#[derive(Default)]
struct Shared {
    closed: AtomicBool,
    retry_requested: AtomicBool,
    link: Mutex<Option<Link>>,
}

/// The connection the driver currently uses.
struct Link {
    conn: u64,
    client: Arc<Client>,
    events: Option<Arc<EventLines>>,
    live: bool,
}

impl Link {
    fn shut(&self) {
        if let Some(events) = &self.events {
            events.close();
        }
        self.client.close();
    }
}

enum Command {
    Refresh {
        conn: u64,
        id: TermId,
        reply: Sender<Result<(), String>>,
    },
    AcceptLayout {
        conn: u64,
        json: String,
    },
}

/// Wakes the driver; lines are tagged with the connection that read them.
enum Input {
    Line { conn: u64, line: String },
    Ended { conn: u64, error: String },
    Wake,
}

struct Waiter {
    id: TermId,
    reply: Sender<Result<(), String>>,
}

struct Driver {
    connect: Connector,
    listener: Listener,
    options: WatchOptions,
    shared: Arc<Shared>,
    inputs: Receiver<Input>,
    sender: SyncSender<Input>,
    commands: Receiver<Command>,
    state: WatchState,
    conn: u64,
    waiters: Vec<Waiter>,
    /// Error of the last failed `ls` on this connection, cleared on success.
    stall: Option<String>,
    session_lost: bool,
    notify: bool,
    live: bool,
}

impl Driver {
    fn run(mut self) {
        while !self.closed() {
            match (self.connect)() {
                Ok(client) => self.session(client),
                Err(error) => self.lose(rpc_error(&error)),
            }
            if !self.wait_retry() {
                break;
            }
            self.notify |= self.state.begin_retry();
            self.flush();
        }
        self.fail_waiters();
    }

    fn closed(&self) -> bool {
        self.shared.closed.load(Ordering::SeqCst)
    }

    fn session(&mut self, client: Client) {
        self.conn += 1;
        let client = Arc::new(client);
        *lock(&self.shared.link) = Some(Link {
            conn: self.conn,
            client: Arc::clone(&client),
            events: None,
            live: false,
        });
        // `close` may have missed the link published just above.
        if self.closed() {
            self.unpublish(&client);
            return;
        }
        let events = match EventLines::events(&client, Some(self.options.rpc_timeout)) {
            Ok(events) => Arc::new(events),
            Err(error) => {
                self.unpublish(&client);
                self.lose(rpc_error(&error));
                return;
            }
        };
        if let Some(link) = lock(&self.shared.link).as_mut() {
            link.events = Some(Arc::clone(&events));
        }
        self.state.connected();
        self.session_lost = false;
        match spawn_reader(self.conn, Arc::clone(&events), self.sender.clone()) {
            Ok(reader) => {
                self.serve(&client);
                events.close();
                self.unpublish(&client);
                self.join_reader(reader);
            }
            Err(error) => {
                self.unpublish(&client);
                self.lose(format!("event reader: {error}"));
            }
        }
    }

    fn unpublish(&self, client: &Client) {
        *lock(&self.shared.link) = None;
        client.close();
    }

    /// Joins the reader, dropping its stale lines so a full queue cannot block it.
    fn join_reader(&self, reader: JoinHandle<()>) {
        while !reader.is_finished() {
            drop(self.inputs.recv_timeout(DRAIN_TICK));
        }
        drop(reader.join());
    }

    fn serve(&mut self, client: &Client) {
        while !self.session_over() {
            match self.inputs.recv() {
                Ok(input) => self.handle_input(input),
                Err(_) => return,
            }
            self.drain();
            self.pump(client);
        }
    }

    fn session_over(&self) -> bool {
        self.session_lost || self.closed()
    }

    /// Handles queued lines and commands, then reports any change once.
    fn drain(&mut self) {
        for _ in 0..QUEUE {
            match self.inputs.try_recv() {
                Ok(input) => self.handle_input(input),
                Err(_) => break,
            }
        }
        self.drain_commands();
    }

    fn handle_input(&mut self, input: Input) {
        match input {
            Input::Line { conn, line } if self.current(conn) => self.handle_line(line),
            Input::Ended { conn, error } if self.current(conn) => self.lose(error),
            Input::Line { .. } | Input::Ended { .. } | Input::Wake => {}
        }
    }

    fn current(&self, conn: u64) -> bool {
        conn == self.conn && !self.session_lost
    }

    fn handle_line(&mut self, line: String) {
        let awaiting = self.state.awaiting_snapshot();
        let outcome = self.state.line(&line, now_ms());
        self.emit(WatchUpdate::Event(line));
        self.apply_outcome(outcome);
        // A snapshot replaces every terminal, so it answers pending refreshes.
        if awaiting && !self.session_lost && !self.state.awaiting_snapshot() {
            self.flush();
            self.answer_waiters(&Ok(()));
        }
    }

    fn apply_outcome(&mut self, outcome: LineOutcome) {
        match outcome {
            LineOutcome::Applied {
                reconnected: true, ..
            } => {
                self.emit(WatchUpdate::Reconnected);
                self.notify = true;
                self.flush();
            }
            LineOutcome::Applied { changed, .. } => self.notify |= changed,
            LineOutcome::Lost(error) => self.lose(error),
        }
    }

    fn handle_command(&mut self, command: Command) {
        match command {
            Command::AcceptLayout { conn, json } if self.current(conn) && self.live => {
                self.notify |= self.state.apply_layout(Ok(json));
            }
            Command::AcceptLayout { .. } => {}
            Command::Refresh { conn, id, reply } if self.current(conn) => {
                self.state.request_term(id);
                self.waiters.push(Waiter { id, reply });
            }
            Command::Refresh { reply, .. } => drop(reply.send(Err(unavailable()))),
        }
    }

    /// Runs the refreshes the state asks for until none is left.
    fn pump(&mut self, client: &Client) {
        while !self.session_over() {
            if self.state.take_layout_refresh() {
                self.fetch_layout(client);
                continue;
            }
            let Some(batch) = self.state.take_term_batch() else {
                self.settle_waiters();
                return;
            };
            self.fetch_terms(client, batch);
        }
    }

    /// Answers waiters that no batch will serve.
    ///
    /// While a snapshot is awaited they stay until it arrives. Otherwise the
    /// refresh is stalled after a failed `ls`, and they get that failure.
    fn settle_waiters(&mut self) {
        if !self.live {
            self.fail_waiters();
        } else if !self.state.awaiting_snapshot() && !self.waiters.is_empty() {
            let answer = Err(self.stall.clone().unwrap_or_else(unavailable));
            self.answer_waiters(&answer);
        }
    }

    fn fetch_layout(&mut self, client: &Client) {
        let params = Value::Object(Map::new());
        let result = client
            .call_json(LAYOUT_GET.to_owned(), params, self.options.rpc_timeout)
            .map(|layout| layout.to_string())
            .map_err(|error| rpc_error(&error));
        self.drain();
        if self.session_over() {
            return;
        }
        self.notify |= self.state.apply_layout(result);
        self.flush();
    }

    fn fetch_terms(&mut self, client: &Client, batch: TermBatch) {
        let (in_flight, rest): (Vec<Waiter>, Vec<Waiter>) = std::mem::take(&mut self.waiters)
            .into_iter()
            .partition(|waiter| batch.all || batch.ids.contains(&waiter.id));
        self.waiters = rest;
        let result = client
            .call_with_timeout::<_, LsResult>(LS, &Empty {}, self.options.rpc_timeout)
            .map(|ls| ls.terms)
            .map_err(|error| rpc_error(&error));
        self.drain();
        let answer = result.as_ref().map(|_| ()).map_err(Clone::clone);
        self.stall = answer.clone().err();
        if !self.session_over() {
            self.notify |= self.state.apply_ls(batch, result, now_ms());
            self.flush();
        }
        for waiter in in_flight {
            drop(waiter.reply.send(answer.clone()));
        }
    }

    fn lose(&mut self, error: String) {
        // A signal during the attempt resets the next delay without starting
        // another attempt in parallel or bypassing the fresh delay.
        let _ = self.take_retry_request();
        self.state.lost(Some(error));
        self.session_lost = true;
        self.stall = None;
        self.notify = true;
        self.flush();
        self.fail_waiters();
    }

    fn fail_waiters(&mut self) {
        self.answer_waiters(&Err(unavailable()));
    }

    fn answer_waiters(&mut self, answer: &Result<(), String>) {
        for waiter in self.waiters.drain(..) {
            drop(waiter.reply.send(answer.clone()));
        }
    }

    /// Waits out the retry delay; returns whether to connect again.
    fn wait_retry(&mut self) -> bool {
        let deadline = Instant::now() + self.state.next_retry_delay(self.options.retry);
        loop {
            if self.closed() {
                return false;
            }
            self.drain_commands();
            if self.take_retry_request() {
                return true;
            }
            let left = deadline.saturating_duration_since(Instant::now());
            match self.inputs.recv_timeout(left) {
                Ok(_) => {}
                Err(RecvTimeoutError::Timeout) => return !self.closed(),
                Err(RecvTimeoutError::Disconnected) => return false,
            }
        }
    }

    fn drain_commands(&mut self) {
        while let Ok(command) = self.commands.try_recv() {
            self.handle_command(command);
        }
        self.flush();
    }

    fn take_retry_request(&mut self) -> bool {
        let requested = self.shared.retry_requested.swap(false, Ordering::AcqRel);
        if requested {
            self.state.reset_retry();
        }
        requested
    }

    /// Sends one `State` if anything changed since the last one.
    fn flush(&mut self) {
        if !std::mem::take(&mut self.notify) {
            return;
        }
        let snapshot = self.state.snapshot();
        self.live = snapshot.phase == Phase::Live && !self.session_lost;
        if let Some(link) = lock(&self.shared.link).as_mut()
            && link.conn == self.conn
        {
            link.live = self.live;
        }
        self.emit(WatchUpdate::State(snapshot));
    }

    fn emit(&self, update: WatchUpdate) {
        if !self.closed() {
            (self.listener)(update);
        }
    }
}

fn spawn_reader(
    conn: u64,
    events: Arc<EventLines>,
    sender: SyncSender<Input>,
) -> io::Result<JoinHandle<()>> {
    thread::Builder::new()
        .name("krill-watch-events".into())
        .spawn(move || read_events(conn, &events, &sender))
}

fn read_events(conn: u64, events: &EventLines, sender: &SyncSender<Input>) {
    loop {
        let (input, ended) = match events.next_line() {
            Ok(line) => (Input::Line { conn, line }, false),
            Err(error) => {
                let error = rpc_error(&error);
                (Input::Ended { conn, error }, true)
            }
        };
        if sender.send(input).is_err() || ended {
            return;
        }
    }
}

fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|elapsed| i64::try_from(elapsed.as_millis()).ok())
        .unwrap_or(0)
}

fn unavailable() -> String {
    rpc_error(&ClientError::Unavailable)
}

/// Formats an error the way the bridge does, so Dart's `RpcFailure.parse` reads it.
pub(crate) fn rpc_error(error: &ClientError) -> String {
    match error {
        ClientError::Rpc(error) => match &error.data {
            Some(data) => format!("rpc:{}:{}\ndata:{data}", error.code, error.message),
            None => format!("rpc:{}:{}", error.code, error.message),
        },
        ClientError::Unavailable => "rpc:-32004:unavailable".to_owned(),
        other => other.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::RpcError;
    use serde_json::json;

    use super::{ClientError, rpc_error};

    #[test]
    fn rpc_error_matches_the_bridge_format() {
        assert_eq!(
            rpc_error(&ClientError::Unavailable),
            "rpc:-32004:unavailable"
        );
        let error = RpcError {
            code: -32003,
            message: "lsp_not_installed".into(),
            data: Some(json!({"install": "x"})),
        };
        assert_eq!(
            rpc_error(&ClientError::Rpc(error)),
            "rpc:-32003:lsp_not_installed\ndata:{\"install\":\"x\"}"
        );
        assert_eq!(
            rpc_error(&ClientError::Timeout),
            "timed out waiting for the daemon"
        );
    }
}
