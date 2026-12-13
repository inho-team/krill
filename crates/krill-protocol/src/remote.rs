//! Pairing offers and Noise messages for the remote transport.

mod offer;
mod secure;

use std::fmt;

pub use offer::{OfferRole, PairOffer};
pub use secure::{Initiator, KeyPair, Responder, SecureChannel, initiate, respond};
use serde::{Deserialize, Serialize};

/// Noise pattern shared by both peers.
pub const NOISE_PATTERN: &str = "Noise_IK_25519_ChaChaPoly_BLAKE2s";
/// Largest plaintext that fits in a Noise transport message.
pub const MAX_PLAINTEXT: usize = 65_519;
/// Default port of the remote listener.
pub const DEFAULT_PORT: u16 = 7731;
/// Lifetime of an unused pairing offer, in seconds.
pub const OFFER_TTL_SECS: u64 = 300;
/// Number of failed attempts that lock a pairing offer.
pub const MAX_OFFER_FAILURES: u32 = 5;

/// Encrypted payload of the first handshake message.
#[derive(Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "mode", rename_all = "snake_case")]
pub enum Intro {
    /// Register a device using a pairing offer.
    Pair {
        /// URL-safe base64 pairing secret, without padding.
        secret: String,
        /// User-facing device name.
        device_name: String,
    },
    /// Authenticate a device that is already registered.
    Resume,
    /// Register a daemon using a host pairing offer.
    PairHost {
        /// URL-safe base64 pairing secret, without padding.
        secret: String,
        /// Display name of the initiating daemon's host.
        host_name: String,
        /// Candidate socket addresses of the initiating daemon.
        addresses: Vec<String>,
    },
    /// Authenticate a daemon for host synchronization.
    ResumeHost,
}

/// Encrypted payload of the second handshake message.
#[derive(Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "result", rename_all = "snake_case")]
pub enum IntroReply {
    /// The daemon authenticated the device.
    Accepted {
        /// Stable identifier of the device.
        device_id: String,
    },
    /// The daemon authenticated a host for the host protocol.
    HostAccepted {
        /// Stable identifier of the responding daemon's host.
        host_id: String,
        /// Display name of the responding daemon's host.
        host_name: String,
    },
    /// The daemon rejected authentication.
    Rejected {
        /// Machine-readable rejection reason.
        reason: String,
    },
}

/// An invalid pairing URI or secure-channel message.
#[derive(Debug)]
pub enum RemoteError {
    /// The pairing URI is malformed or its version is unsupported.
    InvalidUri(String),
    /// The cryptographic operation failed.
    Crypto,
    /// The handshake payload could not be encoded or decoded.
    Payload(String),
}

impl fmt::Display for RemoteError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidUri(reason) => write!(f, "invalid pairing URI: {reason}"),
            Self::Crypto => f.write_str("Noise operation failed"),
            Self::Payload(reason) => write!(f, "invalid remote handshake payload: {reason}"),
        }
    }
}

impl std::error::Error for RemoteError {}

impl From<snow::Error> for RemoteError {
    fn from(_: snow::Error) -> Self {
        Self::Crypto
    }
}

impl From<serde_json::Error> for RemoteError {
    fn from(error: serde_json::Error) -> Self {
        Self::Payload(format!(
            "invalid JSON at line {}, column {}",
            error.line(),
            error.column()
        ))
    }
}
