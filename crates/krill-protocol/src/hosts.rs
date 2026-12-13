//! RPC contracts for host pairing and the shared wiki roster.

use serde::{Deserialize, Serialize};

use crate::api::Empty;
use crate::orch::Caller;

/// RPC method for issuing a host pairing offer.
pub const HOSTS_OFFER: &str = "hosts.offer";
/// RPC method for redeeming another daemon's host pairing offer.
pub const HOSTS_JOIN: &str = "hosts.join";
/// RPC method for listing the host roster.
pub const HOSTS_LIST: &str = "hosts.list";
/// RPC method for removing a host from the roster.
pub const HOSTS_REMOVE: &str = "hosts.remove";
/// Maximum number of participating hosts in a shared wiki.
pub const MAX_HOSTS: usize = 16;

/// Reported availability of a host's remote listener.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ListenerState {
    /// The listener is enabled.
    Enabled,
    /// The listener is disabled.
    Disabled,
    /// The state is unavailable.
    #[default]
    Unknown,
}

/// Public information about a participating host.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HostSummary {
    /// Stable host identifier derived from the daemon key.
    pub id: String,
    /// Display name of the host.
    pub name: String,
    /// Whether this host is the current curator.
    pub curator: bool,
    /// Last known state of the host's listener.
    pub listener: ListenerState,
    /// Last successful synchronization time in Unix milliseconds.
    pub last_sync_at: Option<i64>,
    /// First failed attempt in the current outage, in Unix milliseconds.
    pub unreachable_since: Option<i64>,
    /// Whether access for this host was removed.
    pub removed: bool,
}

/// Parameters for `hosts.offer`.
pub type HostsOfferParams = Empty;

/// One-time host pairing offer.
#[derive(Deserialize, Serialize)]
pub struct HostsOfferResult {
    /// Host pairing URI containing a one-time secret.
    pub uri: String,
    /// Candidate socket addresses in connection order.
    pub addresses: Vec<String>,
    /// Offer expiration in Unix seconds.
    pub expires_at: u64,
}

/// Parameters for `hosts.join`.
#[derive(Deserialize, Serialize)]
pub struct HostsJoinParams {
    /// Pairing URI issued by the peer.
    pub uri: String,
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Registered peer returned by `hosts.join`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HostsJoinResult {
    /// The host whose offer was redeemed.
    pub host: HostSummary,
}

/// Parameters for `hosts.list`.
pub type HostsListParams = Empty;

/// Host roster returned by `hosts.list`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HostsListResult {
    /// Stable identifier of the daemon answering the request.
    pub self_id: String,
    /// Known hosts and their synchronization state.
    pub hosts: Vec<HostSummary>,
}

/// Parameters for `hosts.remove`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HostsRemoveParams {
    /// Name of the host whose access should be removed.
    pub name: String,
    /// Calling terminal, when invoked from a terminal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub caller: Option<Caller>,
}

/// Successful removal acknowledgement.
pub type HostsRemoveResult = Empty;
