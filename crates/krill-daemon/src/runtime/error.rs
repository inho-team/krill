use std::fmt;
use std::io;

use krill_protocol::holder::WireError;

use crate::lock::LockError;

use super::TermId;

/// An operation could not be completed by the core runtime.
#[derive(Debug)]
pub enum RuntimeError {
    /// The session data or holder connection could not be accessed.
    Io(io::Error),
    /// A holder socket path exceeds the platform limit.
    SocketPathTooLong(krill_protocol::socket::SocketPathTooLong),
    /// Another core held the session lock, or locking was unavailable.
    Lock(LockError),
    /// The holder frame failed to encode or decode.
    Wire(WireError),
    /// The holder diverged from the expected wire sequence.
    Protocol(&'static str),
    /// The terminal ID or core generation counter cannot advance.
    Exhausted,
    /// There is no record for the requested terminal.
    UnknownTerminal(TermId),
    /// The terminal no longer has a connected holder.
    Disconnected,
    /// The holder link failed after it may have received input.
    InputUnconfirmed,
    /// A chat reply would answer an active agent prompt.
    PromptPending,
    /// The terminal was not adopted before the attach deadline.
    TerminalUnavailable,
    /// The holder gave a definite error or could not start.
    Spawn(String),
    /// The holder may have started the terminal before losing its response.
    SpawnUnconfirmed(TermId),
    /// Removing a record requires an exited terminal.
    TerminalActive(TermId),
}

impl fmt::Display for RuntimeError {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(error) => fmt::Display::fmt(error, formatter),
            Self::SocketPathTooLong(error) => fmt::Display::fmt(error, formatter),
            Self::Lock(error) => fmt::Display::fmt(error, formatter),
            Self::Wire(error) => fmt::Display::fmt(error, formatter),
            Self::Protocol(error) => write!(formatter, "holder protocol: {error}"),
            Self::Exhausted => {
                formatter.write_str("terminal ID or core generation counter exhausted")
            }
            Self::UnknownTerminal(id) => write!(formatter, "unknown terminal {}", id.0),
            Self::Disconnected => formatter.write_str("holder connection closed"),
            Self::PromptPending => formatter.write_str("agent prompt awaiting an answer"),
            Self::InputUnconfirmed => formatter.write_str("terminal write outcome is unknown"),
            Self::TerminalUnavailable => formatter.write_str("terminal did not become available"),
            Self::Spawn(error) => write!(formatter, "cannot spawn terminal: {error}"),
            Self::SpawnUnconfirmed(id) => {
                write!(formatter, "spawn result for terminal {} is unknown", id.0)
            }
            Self::TerminalActive(id) => write!(formatter, "terminal {} is still active", id.0),
        }
    }
}

impl std::error::Error for RuntimeError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Io(error) => Some(error),
            Self::SocketPathTooLong(error) => Some(error),
            Self::Lock(error) => Some(error),
            Self::Wire(error) => Some(error),
            _ => None,
        }
    }
}

impl From<io::Error> for RuntimeError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

impl From<LockError> for RuntimeError {
    fn from(error: LockError) -> Self {
        Self::Lock(error)
    }
}

impl From<WireError> for RuntimeError {
    fn from(error: WireError) -> Self {
        Self::Wire(error)
    }
}
