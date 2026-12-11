use std::error::Error;
use std::fmt::{self, Display, Formatter};
use std::io;

use krill_protocol::rpc::RpcError;

/// A failed connection, call, or stream operation.
#[derive(Debug)]
pub enum ClientError {
    /// An operating system or socket operation failed.
    Io(io::Error),
    /// The authenticated daemon rejected the remote device or pairing offer.
    Rejected(String),
    /// The remote WebSocket or Noise protocol failed.
    Remote(String),
    /// A local Unix socket path exceeds the platform limit.
    SocketPathTooLong(krill_protocol::socket::SocketPathTooLong),
    /// A frame or JSON payload did not satisfy the wire contract.
    Protocol(String),
    /// A method or RPC-layer error.
    Rpc(RpcError),
    /// The client and server use different protocol versions.
    Mismatch {
        /// Version this client sent.
        client: u32,
        /// Version reported by the peer, if it included one.
        server: Option<u32>,
    },
    /// The terminal is temporarily unavailable. The operation can be retried.
    Unavailable,
    /// The startup or response wait expired.
    Timeout,
    /// Local daemon connections are unsupported on this platform.
    Unsupported,
    /// The daemon closed the transport or exited during startup.
    DaemonExited,
}

impl Display for ClientError {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => write!(f, "{error}"),
            Self::Rejected(reason) => write!(f, "remote authentication rejected: {reason}"),
            Self::Remote(message) => write!(f, "remote transport: {message}"),
            Self::SocketPathTooLong(error) => write!(f, "{error}"),
            Self::Protocol(message) => write!(f, "protocol error: {message}"),
            Self::Rpc(error)
                if error.message == krill_protocol::errors::TERMINAL_INPUT_WRITE_FAILED =>
            {
                let written = error
                    .data
                    .as_ref()
                    .and_then(|data| data.get("written"))
                    .and_then(serde_json::Value::as_u64)
                    .unwrap_or(0);
                write!(f, "{} ({written} bytes written)", error.message)
            }
            Self::Rpc(error) => write!(f, "RPC error {}: {}", error.code, error.message),
            Self::Mismatch {
                client,
                server: Some(server),
            } => {
                write!(
                    f,
                    "protocol mismatch: client uses {client}, server uses {server}"
                )
            }
            Self::Mismatch {
                client,
                server: None,
            } => {
                write!(
                    f,
                    "protocol mismatch: server rejected client version {client}"
                )
            }
            Self::Unavailable => f.write_str("terminal is temporarily unavailable"),
            Self::Timeout => f.write_str("timed out waiting for the daemon"),
            Self::Unsupported => f.write_str("local daemon connections are unsupported"),
            Self::DaemonExited => f.write_str("daemon disconnected"),
        }
    }
}

impl Error for ClientError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::SocketPathTooLong(error) => Some(error),
            _ => None,
        }
    }
}

impl From<io::Error> for ClientError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<serde_json::Error> for ClientError {
    fn from(error: serde_json::Error) -> Self {
        Self::Protocol(error.to_string())
    }
}

impl From<RpcError> for ClientError {
    fn from(error: RpcError) -> Self {
        match error.code {
            -32004 => Self::Unavailable,
            _ => Self::Rpc(error),
        }
    }
}
