//! Connection options and typed RPC calls.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use krill_protocol::api;
use krill_protocol::hello::{self, Hello};
use krill_protocol::paths::SessionPaths;
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::connection::{Channel, Connection};
use crate::startup;

pub use crate::error::ClientError;

/// Settings for a connection to one isolated daemon session.
#[derive(Clone, Debug)]
pub struct ConnectOptions {
    /// Filesystem layout of the session.
    pub paths: SessionPaths,
    /// Executable invoked with `serve` when the daemon is absent.
    pub daemon_exe: PathBuf,
    /// Whether to launch a daemon if it is not listening.
    pub autostart: bool,
    /// Time allowed for daemon startup and the hello response.
    pub connect_timeout: Duration,
}

impl ConnectOptions {
    /// Uses a five-second connection timeout and enables autostart.
    pub fn new(paths: SessionPaths, daemon_exe: PathBuf) -> Self {
        Self {
            paths,
            daemon_exe,
            autostart: true,
            connect_timeout: Duration::from_secs(5),
        }
    }
}

/// A negotiated connection that multiplexes calls and streams over one socket.
pub struct Client {
    connection: Arc<Connection>,
    hello: Hello,
}

impl Client {
    /// Connects to the selected session and exchanges protocol versions.
    ///
    /// # Errors
    /// Returns an error if the daemon cannot be reached or started, the timeout
    /// expires, or protocol negotiation fails.
    pub fn connect(options: &ConnectOptions) -> Result<Self, ClientError> {
        let start = Instant::now();
        let socket = startup::connect(options, start)?;
        let connection = Connection::new(socket)?;
        let offer = Hello {
            protocol: hello::PROTOCOL,
            build_id: env!("CARGO_PKG_VERSION").into(),
            methods: Vec::new(),
        };
        let remaining = options.connect_timeout.saturating_sub(start.elapsed());
        let result = connection.call(api::HELLO, &offer, Some(remaining), false);
        let (reply, _) = result.map_err(|error| match error {
            ClientError::Rpc(ref rpc)
                if rpc.code == -32000 && rpc.message == "protocol_mismatch" =>
            {
                ClientError::Mismatch {
                    client: offer.protocol,
                    server: None,
                }
            }
            other => other,
        })?;
        let hello: Hello = serde_json::from_value(reply)?;
        hello::check(&offer, &hello).map_err(|mismatch| ClientError::Mismatch {
            client: mismatch.client_protocol,
            server: Some(mismatch.server_protocol),
        })?;
        Ok(Self { connection, hello })
    }

    /// Returns the server's negotiated protocol, build ID, and advertised methods.
    pub fn hello(&self) -> &Hello {
        &self.hello
    }

    /// Sends a typed RPC request and waits for its response.
    ///
    /// # Errors
    /// Returns an error on transport failure, RPC rejection, or a result that
    /// does not deserialize into `R`.
    pub fn call<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<R, ClientError> {
        self.call_inner(method, params, None)
    }

    /// Sends a typed RPC request and waits up to `timeout` for its response.
    ///
    /// A timed-out request may still take effect on the server.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::call`] or [`ClientError::Timeout`].
    pub fn call_with_timeout<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
        timeout: Duration,
    ) -> Result<R, ClientError> {
        self.call_inner(method, params, Some(timeout))
    }

    fn call_inner<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
        timeout: Option<Duration>,
    ) -> Result<R, ClientError> {
        let (value, _) = self.connection.call(method, params, timeout, false)?;
        Ok(serde_json::from_value(value)?)
    }

    pub(crate) fn open<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
    ) -> Result<(R, Channel), ClientError> {
        self.open_inner(method, params, None)
    }

    pub(crate) fn open_inner<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        params: &P,
        timeout: Option<Duration>,
    ) -> Result<(R, Channel), ClientError> {
        let (value, inbox) = self.connection.call(method, params, timeout, true)?;
        let channel = Channel::new(
            Arc::clone(&self.connection),
            inbox.ok_or_else(|| {
                ClientError::Protocol("stream response did not open a channel".into())
            })?,
        );
        Ok((serde_json::from_value(value)?, channel))
    }
}
