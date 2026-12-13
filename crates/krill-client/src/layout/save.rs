//! Saving layout edits with one retry after a revision conflict.

use std::fmt;
use std::time::Duration;

use krill_protocol::api::{Empty, STALE_REV};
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
}

impl SaveError {
    /// Returns whether the daemon is temporarily unavailable and the save can be retried later.
    pub fn is_unavailable(&self) -> bool {
        match self {
            Self::Rpc(ClientError::Unavailable) => true,
            Self::Rpc(ClientError::Rpc(error)) => error.code == UNAVAILABLE_CODE,
            Self::Edit(_) | Self::Rpc(_) => false,
        }
    }
}

impl fmt::Display for SaveError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Edit(error) => error.fmt(f),
            Self::Rpc(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for SaveError {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Edit(error) => Some(error),
            Self::Rpc(error) => Some(error),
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
