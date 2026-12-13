//! Saving layout edits with one retry after a revision conflict.

use std::fmt;
use std::time::Duration;

use krill_protocol::api::{Empty, STALE_REV, TermId};
use krill_protocol::errors::REQUEST_UNCONFIRMED;
use krill_protocol::layout::{LAYOUT_GET, LAYOUT_SET, Layout, LayoutSetParams};

use super::EditError;
use crate::connect::{Client, ClientError};

/// Time limit for each layout RPC.
pub const RPC_TIMEOUT: Duration = Duration::from_secs(10);

/// Code of the RPC error that reports a temporarily unavailable daemon.
const UNAVAILABLE_CODE: i32 = -32004;

/// A layout edit could not be saved.
#[derive(Debug)]
pub enum SaveError {
    /// The edit does not apply, or it conflicted twice with other clients.
    Edit(EditError),
    /// The daemon call failed.
    Rpc(ClientError),
    /// A terminal was sent a hangup but did not exit in time, so it is still running.
    NotExited(TermId),
    /// A terminal launched for a layout change could not be placed or removed.
    Unplaced {
        /// Why the terminal could not be placed.
        error: Box<SaveError>,
        /// Why the unplaced terminal could not be removed.
        cleanup: Box<SaveError>,
        /// The terminal left running outside every pane.
        terminal: TermId,
    },
}

impl SaveError {
    /// Returns whether the daemon is temporarily unavailable and the save can be retried later.
    pub fn is_unavailable(&self) -> bool {
        match self {
            Self::Rpc(ClientError::Unavailable) => true,
            Self::Rpc(ClientError::Rpc(error)) => error.code == UNAVAILABLE_CODE,
            Self::Edit(_) | Self::Rpc(_) | Self::NotExited(_) | Self::Unplaced { .. } => false,
        }
    }

    /// Returns whether the request may have been cut off midway, so it should be sent again.
    ///
    /// This covers an unavailable daemon, a `request_unconfirmed` reply, and a connection that
    /// dropped or timed out before the reply. A resend with the same request ID is safe because
    /// the daemon replays what it already did. Every other error is final for the request.
    pub fn is_retryable(&self) -> bool {
        if self.is_unavailable() {
            return true;
        }
        match self {
            Self::Rpc(ClientError::Rpc(error)) => error.message == REQUEST_UNCONFIRMED,
            Self::Rpc(ClientError::DaemonExited | ClientError::Io(_) | ClientError::Timeout) => {
                true
            }
            Self::Edit(_) | Self::Rpc(_) | Self::NotExited(_) | Self::Unplaced { .. } => false,
        }
    }
}

impl fmt::Display for SaveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Edit(error) => error.fmt(f),
            Self::Rpc(error) => error.fmt(f),
            Self::NotExited(terminal) => {
                write!(f, "터미널 {terminal}번이 종료되지 않아 아직 실행 중입니다")
            }
            Self::Unplaced {
                error,
                cleanup,
                terminal,
            } => write!(
                f,
                "{error} (배치하지 못한 터미널 {terminal}번을 정리하지 못했습니다: {cleanup})"
            ),
        }
    }
}

impl std::error::Error for SaveError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Edit(error) => Some(error),
            Self::Rpc(error) => Some(error),
            Self::NotExited(_) => None,
            Self::Unplaced { error, .. } => Some(error.as_ref()),
        }
    }
}

impl From<EditError> for SaveError {
    fn from(error: EditError) -> Self {
        Self::Edit(error)
    }
}

impl From<ClientError> for SaveError {
    fn from(error: ClientError) -> Self {
        Self::Rpc(error)
    }
}

/// Applies `edit` to `base` and saves the result.
///
/// An edit that leaves the layout equal sends nothing and returns a copy of `base`. If the
/// daemon reports a stale revision, the layout is read again and the edit is applied once more.
///
/// # Errors
///
/// Returns [`SaveError::Edit`] if the edit fails or the revision is stale on both attempts
/// ([`EditError::Conflict`]), and [`SaveError::Rpc`] for any other daemon failure.
pub fn apply(
    client: &Client,
    base: &Layout,
    edit: &dyn Fn(&Layout) -> Result<Layout, EditError>,
) -> Result<Layout, SaveError> {
    match attempt(client, base, edit) {
        Err(SaveError::Rpc(error)) if is_stale(&error) => {
            let fresh: Layout = client.call_with_timeout(LAYOUT_GET, &Empty {}, RPC_TIMEOUT)?;
            match attempt(client, &fresh, edit) {
                Err(SaveError::Rpc(error)) if is_stale(&error) => {
                    Err(SaveError::Edit(EditError::Conflict))
                }
                other => other,
            }
        }
        other => other,
    }
}

fn attempt(
    client: &Client,
    base: &Layout,
    edit: &dyn Fn(&Layout) -> Result<Layout, EditError>,
) -> Result<Layout, SaveError> {
    let edited = edit(base)?;
    if edited == *base {
        return Ok(base.clone());
    }
    let params = LayoutSetParams {
        expect_rev: base.rev,
        spaces: edited.spaces,
    };
    Ok(client.call_with_timeout(LAYOUT_SET, &params, RPC_TIMEOUT)?)
}

pub(super) fn is_stale(error: &ClientError) -> bool {
    matches!(error, ClientError::Rpc(error) if error.code == STALE_REV)
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::RpcError;

    use super::*;

    fn rpc(code: i32, message: &str) -> SaveError {
        SaveError::Rpc(ClientError::Rpc(RpcError {
            code,
            message: message.to_owned(),
            data: None,
        }))
    }

    #[test]
    fn lost_or_unconfirmed_requests_are_retryable() {
        assert!(SaveError::Rpc(ClientError::Unavailable).is_retryable());
        assert!(SaveError::Rpc(ClientError::DaemonExited).is_retryable());
        assert!(SaveError::Rpc(ClientError::Timeout).is_retryable());
        assert!(rpc(UNAVAILABLE_CODE, "unavailable").is_retryable());
        assert!(rpc(-32000, REQUEST_UNCONFIRMED).is_retryable());
        assert!(!rpc(-32602, "invalid params").is_retryable());
        assert!(!rpc(-32003, krill_protocol::errors::REQUEST_CONFLICT).is_retryable());
        assert!(!SaveError::Edit(EditError::Conflict).is_retryable());
        assert!(!SaveError::NotExited(1).is_retryable());
    }
}
