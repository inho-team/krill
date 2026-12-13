//! Daemon connections, RPCs and event subscriptions exported to Flutter.

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context as _, Result, anyhow};
use flutter_rust_bridge::{frb, spawn_blocking_with};
use krill_client::attach::Stream;
use krill_client::events::EventLines;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{AttachParams, ViewerRole};
use krill_protocol::lsp::LSP_REQUEST;
use krill_protocol::paths::SessionPaths;
use serde_json::Value;

use crate::api::machines::{self, LOCAL_ID};
use crate::api::terminal::Terminal;

pub(super) const RPC_TIMEOUT: Duration = Duration::from_secs(5);
const CLIENT_KIND: Option<&str> = Some("desktop");

/// A negotiated connection to one local or paired daemon.
#[frb(opaque)]
pub struct Session {
    client: Arc<Client>,
    /// Whether dropping this handle closes the connection; false when a watch owns it.
    close_on_drop: bool,
}

/// Connects to a local or previously paired daemon.
///
/// # Errors
/// Returns an error when credentials or local session paths are unavailable,
/// the connection fails, or the server speaks a different protocol version.
#[expect(
    clippy::needless_pass_by_value,
    reason = "Flutter Rust Bridge passes owned arguments"
)]
pub fn connect(app_dir: String, machine_id: String, daemon_exe: Option<String>) -> Result<Session> {
    let client = open_client(&app_dir, &machine_id, daemon_exe.as_deref())?;
    Ok(Session::new(Arc::new(client), true))
}

/// Opens a negotiated client for a local or paired machine.
///
/// # Errors
/// Returns an error when credentials or local session paths are unavailable,
/// the connection fails, or the server speaks a different protocol version.
pub(crate) fn open_client(
    app_dir: &str,
    machine_id: &str,
    daemon_exe: Option<&str>,
) -> Result<Client> {
    if machine_id == LOCAL_ID {
        let paths = SessionPaths::resolve()?;
        let executable = match daemon_exe {
            Some(exe) => PathBuf::from(exe),
            None => installed_daemon(
                paths
                    .root
                    .ancestors()
                    .nth(2)
                    .context("missing Krill home")?,
                std::env::consts::EXE_SUFFIX,
            ),
        };
        Ok(Client::connect_as(
            &ConnectOptions::new(paths, executable),
            CLIENT_KIND,
        )?)
    } else {
        machines::connect_remote(Path::new(app_dir), machine_id, CLIENT_KIND)
    }
}

impl Session {
    pub(super) fn new(client: Arc<Client>, close_on_drop: bool) -> Self {
        Self {
            client,
            close_on_drop,
        }
    }

    /// Invokes a method with JSON parameters and returns the JSON result.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` on rejection, with an optional JSON `data:` line.
    /// Also returns an error if JSON or transport fails.
    pub async fn call(&self, method: String, params_json: String) -> Result<String> {
        let params: Value = serde_json::from_slice(&params_json.into_bytes())?;
        let response = self.call_value(method, params).await?;
        Ok(serde_json::to_string(&response)?)
    }

    /// Invokes a method with decoded JSON parameters and returns the decoded result.
    ///
    /// Shares timeouts and error formatting with [`Self::call`].
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` on rejection, or an error if the transport fails.
    pub(crate) async fn call_value(&self, method: String, params: Value) -> Result<Value> {
        let timeout = rpc_timeout(&method);
        let terminal_mutation = matches!(
            method.as_str(),
            krill_protocol::api::TERM_RUN_IDEMPOTENT | krill_protocol::layout::LAYOUT_TERMINAL_SET
        );
        let client = Arc::clone(self.client());
        // Waiting for a deferred LSP reply must leave the bridge's workers free.
        spawn_blocking_with(move || client.call_json(method, params, timeout), ())
            .await?
            .map_err(|error| {
                if terminal_mutation && transport_unconfirmed(&error) {
                    rpc_error(ClientError::Unavailable)
                } else {
                    rpc_error(error)
                }
            })
    }

    /// The underlying daemon client, shared with typed call helpers.
    pub(crate) fn client(&self) -> &Arc<Client> {
        &self.client
    }

    /// Opens a stream of daemon event lines, including the initial snapshot.
    ///
    /// # Errors
    /// Returns an error if the subscription cannot be opened.
    pub fn events(&self) -> Result<Subscription> {
        let lines = EventLines::events(&self.client, Some(RPC_TIMEOUT)).map_err(rpc_error)?;
        Ok(Subscription {
            lines: Arc::new(lines),
        })
    }

    /// Opens a stream of chat transcript events, optionally starting at a cursor.
    ///
    /// # Errors
    /// Returns an error if the subscription cannot be opened.
    pub fn chat(&self, id: u32, cursor: Option<u64>) -> Result<Subscription> {
        let lines = EventLines::chat(&self.client, id, cursor, RPC_TIMEOUT).map_err(rpc_error)?;
        Ok(Subscription {
            lines: Arc::new(lines),
        })
    }

    /// Attaches a desktop viewer, receiving replay followed by live terminal output.
    ///
    /// # Errors
    /// Returns an error if the terminal is unavailable or the attach request fails.
    pub fn attach(&self, id: u32, cols: u16, rows: u16, resume: Option<u64>) -> Result<Terminal> {
        self.attach_as(id, cols, rows, resume, ViewerRole::Desktop)
    }

    pub(super) fn attach_as(
        &self,
        id: u32,
        cols: u16,
        rows: u16,
        resume: Option<u64>,
        role: ViewerRole,
    ) -> Result<Terminal> {
        let params = AttachParams {
            id,
            cols,
            rows,
            resume,
            role,
            recover: true,
        };
        let stream =
            Stream::open_with(&self.client, &params, Some(RPC_TIMEOUT)).map_err(rpc_error)?;
        Ok(Terminal::new(stream))
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        if self.close_on_drop {
            self.client.close();
        }
    }
}

/// A cancellable reader for one daemon event or chat channel.
#[frb(opaque)]
pub struct Subscription {
    lines: Arc<EventLines>,
}

impl Subscription {
    /// Waits for one line on the channel.
    ///
    /// # Errors
    /// Returns an error if the reader fails or the channel is closed.
    pub async fn next(&self) -> Result<String> {
        let lines = Arc::clone(&self.lines);
        // The native runtime delegates blocking reads to its blocking pool.
        spawn_blocking_with(move || lines.next_line(), ())
            .await?
            .map_err(|error| anyhow!("closed:{error}"))
    }

    /// Closes the channel without closing its session.
    pub fn close(&self) {
        self.lines.close();
    }
}

fn installed_daemon(home: &Path, executable_suffix: &str) -> PathBuf {
    home.join("bin")
        .join(format!("krill-daemon{executable_suffix}"))
}

fn rpc_timeout(method: &str) -> Duration {
    if method == LSP_REQUEST {
        // Let the daemon report its 30-second LSP timeout before the transport expires.
        Duration::from_secs(35)
    } else {
        RPC_TIMEOUT
    }
}

fn transport_unconfirmed(error: &ClientError) -> bool {
    use std::io::ErrorKind;

    match error {
        ClientError::Timeout | ClientError::DaemonExited => true,
        ClientError::Io(error) => matches!(
            error.kind(),
            ErrorKind::BrokenPipe
                | ErrorKind::ConnectionAborted
                | ErrorKind::ConnectionReset
                | ErrorKind::NotConnected
                | ErrorKind::TimedOut
                | ErrorKind::UnexpectedEof
        ),
        _ => false,
    }
}

fn rpc_error(error: ClientError) -> anyhow::Error {
    match error {
        ClientError::Rpc(error) => match error.data {
            Some(data) => anyhow!("rpc:{}:{}\ndata:{data}", error.code, error.message),
            None => anyhow!("rpc:{}:{}", error.code, error.message),
        },
        ClientError::Unavailable => anyhow!("rpc:-32004:unavailable"),
        other => other.into(),
    }
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::time::Duration;

    use krill_protocol::rpc::RpcError;
    use serde_json::json;

    use super::{ClientError, RPC_TIMEOUT, installed_daemon, rpc_error, rpc_timeout};

    #[test]
    fn deferred_lsp_response_outlives_the_default_bridge_timeout() {
        assert!(rpc_timeout("lsp.request") > Duration::from_secs(30));
        assert_eq!(rpc_timeout("lsp.cancel"), RPC_TIMEOUT);
        assert_eq!(rpc_timeout("doc.change"), RPC_TIMEOUT);
    }

    #[test]
    fn rpc_error_appends_data_line() {
        let message = "lsp_not_installed".to_owned();
        let error = RpcError {
            code: -32003,
            message: message.clone(),
            data: Some(json!({"install": "rustup component add rust-analyzer"})),
        };
        assert_eq!(
            rpc_error(ClientError::Rpc(error)).to_string(),
            "rpc:-32003:lsp_not_installed\ndata:{\"install\":\"rustup component add rust-analyzer\"}"
        );
        let error = RpcError {
            code: -32003,
            message,
            data: None,
        };
        assert_eq!(
            rpc_error(ClientError::Rpc(error)).to_string(),
            "rpc:-32003:lsp_not_installed"
        );
    }

    #[test]
    fn installed_daemon_path_includes_the_platform_executable_suffix() {
        let home = Path::new("krill-home");
        assert_eq!(installed_daemon(home, ""), home.join("bin/krill-daemon"));
        assert_eq!(
            installed_daemon(home, ".exe"),
            home.join("bin/krill-daemon.exe")
        );
    }
}

#[cfg(all(test, unix))]
mod multiplex_tests {
    use std::fs;
    use std::future::{Future, poll_fn};
    use std::io::{Read, Write};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::PathBuf;
    use std::pin::pin;
    use std::sync::{Arc, mpsc};
    use std::task::Poll;
    use std::thread;
    use std::time::Duration;

    use anyhow::{Context as _, Result, ensure};
    use flutter_rust_bridge::for_generated::SimpleAsyncRuntime;
    use krill_client::{Client, ConnectOptions};
    use krill_protocol::paths::SessionPaths;
    use krill_protocol::rpc::{Request, Response};
    use krill_protocol::wire::{self, Frame, FrameReader, Kind};
    use serde_json::{Value, json};

    use super::Session;

    #[test]
    fn delayed_lsp_does_not_block_document_updates_or_cancellation() {
        let home = PathBuf::from(format!("/tmp/krill-bridge-rpc-{}", std::process::id()));
        let paths = SessionPaths::at(home.clone(), "test");
        fs::create_dir_all(&paths.root).unwrap();
        let listener = UnixListener::bind(&paths.core_sock).unwrap();
        let (entered, started) = mpsc::channel();
        let server = thread::spawn(move || hold_lsp_until_change_and_cancel(&listener, &entered));
        let client =
            Client::connect_unversioned(&ConnectOptions::new(paths, PathBuf::new())).unwrap();
        let session = Session {
            client: Arc::new(client),
            close_on_drop: true,
        };
        let runtime = SimpleAsyncRuntime::default();
        runtime.0.block_on(async {
            let mut lsp = pin!(session.call("lsp.request".into(), "{}".into()));
            assert!(poll_fn(|context| Poll::Ready(lsp.as_mut().poll(context).is_pending())).await);
            started.recv_timeout(Duration::from_secs(5)).unwrap();
            let changed = session
                .call("doc.change".into(), "{}".into())
                .await
                .unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(&changed).unwrap(),
                json!({"version": 2})
            );
            let cancel = session
                .call("lsp.cancel".into(), "{}".into())
                .await
                .unwrap();
            assert_eq!(
                serde_json::from_str::<Value>(&cancel).unwrap(),
                json!({"cancelled": true})
            );
            assert_eq!(
                serde_json::from_str::<Value>(&lsp.await.unwrap()).unwrap(),
                json!({"result": "finished"})
            );
        });
        server.join().unwrap().unwrap();
        fs::remove_dir_all(home).unwrap();
    }

    fn hold_lsp_until_change_and_cancel(
        listener: &UnixListener,
        entered: &mpsc::Sender<()>,
    ) -> Result<()> {
        let (mut socket, _) = listener.accept()?;
        socket.set_read_timeout(Some(Duration::from_secs(5)))?;
        let mut frames = FrameReader::new();
        let lsp = read_request(&mut socket, &mut frames)?;
        assert_eq!(lsp.method, "lsp.request");
        entered.send(())?;
        let change = read_request(&mut socket, &mut frames)?;
        assert_eq!(change.method, "doc.change");
        reply(&mut socket, change.id, json!({"version": 2}))?;
        let cancel = read_request(&mut socket, &mut frames)?;
        assert_eq!(cancel.method, "lsp.cancel");
        reply(&mut socket, cancel.id, json!({"cancelled": true}))?;
        reply(&mut socket, lsp.id, json!({"result": "finished"}))
    }

    fn read_request(socket: &mut UnixStream, frames: &mut FrameReader) -> Result<Request> {
        let mut bytes = [0; 4096];
        loop {
            if let Some(frame) = frames.next()? {
                return Ok(serde_json::from_slice(&frame.payload)?);
            }
            let count = socket.read(&mut bytes)?;
            ensure!(count != 0, "bridge closed before finishing its requests");
            frames.push(bytes.get(..count).context("read exceeds the buffer")?);
        }
    }

    fn reply(socket: &mut UnixStream, id: u64, result: Value) -> Result<()> {
        let payload = serde_json::to_vec(&Response {
            id,
            result: Ok(result),
        })?;
        let frame = Frame {
            channel: 0,
            kind: Kind::Data,
            payload,
        };
        socket.write_all(&wire::encode(&frame)?)?;
        Ok(())
    }
}
