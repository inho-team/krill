//! Connection options and typed RPC calls.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use krill_protocol::api;
use krill_protocol::hello::{self, Hello};
use krill_protocol::paths::SessionPaths;
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::connection::{Channel, Connection};
use crate::platform::{self, Socket};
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

/// A connection that multiplexes calls and streams over one socket.
pub struct Client {
    connection: Arc<Connection>,
    hello: Option<Hello>,
}

#[derive(Serialize)]
struct Offer<'a> {
    #[serde(flatten)]
    hello: &'a Hello,
    #[serde(skip_serializing_if = "Option::is_none")]
    client_kind: Option<&'a str>,
}

impl Client {
    /// Connects to the selected session and exchanges protocol versions.
    ///
    /// # Errors
    /// Returns an error if the daemon cannot be reached or started, the timeout
    /// expires, or protocol negotiation fails.
    pub fn connect(options: &ConnectOptions) -> Result<Self, ClientError> {
        Self::connect_as(options, None)
    }

    /// Connects locally and optionally includes a client kind in the hello offer.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::connect`].
    pub fn connect_as(options: &ConnectOptions, kind: Option<&str>) -> Result<Self, ClientError> {
        let start = Instant::now();
        let socket = startup::connect(options, start)?;
        Self::negotiate(socket, start, options.connect_timeout, kind)
    }

    pub(crate) fn negotiate(
        socket: Socket,
        start: Instant,
        timeout: Duration,
        kind: Option<&str>,
    ) -> Result<Self, ClientError> {
        let connection = Connection::new(socket)?;
        let offer = Hello {
            protocol: hello::PROTOCOL,
            build_id: env!("CARGO_PKG_VERSION").into(),
            methods: Vec::new(),
        };
        let remaining = timeout.saturating_sub(start.elapsed());
        let request = Offer {
            hello: &offer,
            client_kind: kind,
        };
        let result = connection.call(api::HELLO, &request, Some(remaining), false);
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
        Ok(Self {
            connection,
            hello: Some(hello),
        })
    }

    /// Connects to a running daemon without sending hello or starting a daemon.
    ///
    /// Use this for the fixed daemon management methods across protocol versions.
    ///
    /// # Errors
    /// Returns an error if the existing daemon socket cannot be opened.
    pub fn connect_unversioned(options: &ConnectOptions) -> Result<Self, ClientError> {
        let socket = platform::connect(&options.paths.core_sock)?;
        Ok(Self {
            connection: Connection::new(socket)?,
            hello: None,
        })
    }

    /// Returns the server's hello information if protocol negotiation took place.
    pub fn hello(&self) -> Option<&Hello> {
        self.hello.as_ref()
    }

    /// Shuts down this connection and wakes all pending RPC and stream readers.
    pub fn close(&self) {
        self.connection.close();
    }

    /// Queries the daemon's protocol and identity without requiring hello.
    ///
    /// # Errors
    /// Returns an error if the daemon rejects the request, the connection fails,
    /// the reply is malformed, or the timeout elapses.
    pub fn daemon_info_unversioned(
        &self,
        timeout: Duration,
    ) -> Result<api::UnversionedDaemonInfoResult, ClientError> {
        self.call_with_timeout(api::DAEMON_INFO, &api::Empty {}, timeout)
    }

    /// Requests graceful shutdown without requiring hello.
    ///
    /// The daemon acknowledges this request before shutting down.
    ///
    /// # Errors
    /// Returns an error if the daemon rejects the request, the connection fails,
    /// the reply is malformed, or the timeout elapses.
    pub fn daemon_stop_unversioned(&self, timeout: Duration) -> Result<(), ClientError> {
        let _: api::Empty = self.call_with_timeout(api::DAEMON_STOP, &api::Empty {}, timeout)?;
        Ok(())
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

    /// Sends an already decoded JSON request and waits up to `timeout`.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::call_with_timeout`].
    pub fn call_json(
        &self,
        method: String,
        params: Value,
        timeout: Duration,
    ) -> Result<Value, ClientError> {
        let (result, _) = self
            .connection
            .call_json(method, params, Some(timeout), false)?;
        Ok(result)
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
