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
            None => installed_daemon(
                paths
                    .root
                    .ancestors()
                    .nth(2)
                    .context("missing Krill home")?,
                std::env::consts::EXE_SUFFIX,
            ),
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
    /// Returns `rpc:<code>:<message>` on rejection, with an optional JSON `data:` line.
    /// Also returns an error if JSON or transport fails.
    pub fn call(&self, method: String, params_json: String) -> Result<String> {
        let params: Value = serde_json::from_slice(&params_json.into_bytes())?;
        let timeout = rpc_timeout(&method);
        let response = self
            .client
            .call_json(method, params, timeout)
            .map_err(rpc_error)?;
        Ok(serde_json::to_string(&response)?)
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
