//! Daemon connections, RPCs and event subscriptions exported to Flutter.

use std::path::PathBuf;
use std::thread;
use std::time::Duration;

use anyhow::{Context as _, Result, anyhow};
use flutter_rust_bridge::frb;
use krill_client::attach::Stream;
use krill_client::events::EventLines;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{AttachParams, ViewerRole};
use krill_protocol::paths::SessionPaths;
use serde_json::Value;

use crate::api::machines::{self, LOCAL_ID};
use crate::api::terminal::Terminal;
use crate::frb_generated::StreamSink;

pub(super) const RPC_TIMEOUT: Duration = Duration::from_secs(5);
const CLIENT_KIND: Option<&str> = Some("desktop");

/// A negotiated connection to one local or paired daemon.
#[frb(opaque)]
pub struct Session {
    client: Client,
}

/// Connects to a local or previously paired daemon.
///
/// # Errors
/// Returns an error when credentials or local session paths are unavailable,
/// the connection fails, or the server speaks a different protocol version.
pub fn connect(app_dir: String, machine_id: String, daemon_exe: Option<String>) -> Result<Session> {
    let client = if machine_id == LOCAL_ID {
        let paths = SessionPaths::resolve()?;
        let executable = match daemon_exe {
            Some(exe) => PathBuf::from(exe),
            None => paths
                .root
                .ancestors()
                .nth(2)
                .context("missing Krill home")?
                .join("bin/krill-daemon"),
        };
        Client::connect_as(&ConnectOptions::new(paths, executable), CLIENT_KIND)?
    } else {
        let target = machines::target(&PathBuf::from(app_dir), &machine_id)?;
        drop(machine_id);
        Client::connect_remote_as(&target, CLIENT_KIND)?
    };
    Ok(Session { client })
}

impl Session {
    /// Invokes a method with JSON parameters and returns the JSON result.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` on RPC rejection, or an error if JSON or transport fails.
    pub fn call(&self, method: String, params_json: String) -> Result<String> {
        let params: Value = serde_json::from_slice(&params_json.into_bytes())?;
        let response = self
            .client
            .call_json(method, params, RPC_TIMEOUT)
            .map_err(rpc_error)?;
        Ok(serde_json::to_string(&response)?)
    }

    /// Opens a stream of daemon event lines, including the initial snapshot.
    ///
    /// # Errors
    /// Returns an error if the subscription cannot be opened or its reader cannot start.
    pub fn events(&self, sink: StreamSink<String>) -> Result<()> {
        let lines = EventLines::events(&self.client, Some(RPC_TIMEOUT)).map_err(rpc_error)?;
        forward_lines(lines, sink)
    }

    /// Opens a stream of chat transcript events, optionally starting at a cursor.
    ///
    /// # Errors
    /// Returns an error if the subscription cannot be opened or its reader cannot start.
    pub fn chat(&self, id: u32, cursor: Option<u64>, sink: StreamSink<String>) -> Result<()> {
        let lines = EventLines::chat(&self.client, id, cursor, RPC_TIMEOUT).map_err(rpc_error)?;
        forward_lines(lines, sink)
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
        };
        let stream =
            Stream::open_with(&self.client, &params, Some(RPC_TIMEOUT)).map_err(rpc_error)?;
        Ok(Terminal::new(stream))
    }
}

impl Drop for Session {
    fn drop(&mut self) {
        self.client.close();
    }
}

fn forward_lines(lines: EventLines, sink: StreamSink<String>) -> Result<()> {
    let _reader = thread::Builder::new()
        .name("krill-bridge-events".into())
        .spawn(move || relay_lines(lines, &sink))?;
    Ok(())
}

fn relay_lines(mut lines: EventLines, sink: &StreamSink<String>) {
    loop {
        let line = match lines.next_line() {
            Ok(line) => line,
            Err(error) => {
                drop(sink.add_error(format!("closed:{error}")));
                break;
            }
        };
        if sink.add(line).is_err() {
            break;
        }
    }
}

fn rpc_error(error: ClientError) -> anyhow::Error {
    match error {
        ClientError::Rpc(error) => anyhow!("rpc:{}:{}", error.code, error.message),
        ClientError::Unavailable => anyhow!("rpc:-32004:unavailable"),
        other => other.into(),
    }
}
