//! Control messages and frame limits for authenticated host synchronization.

use serde::{Deserialize, Serialize};

/// Maximum Git bundle data in one chunk, excluding its frame tag.
pub const SYNC_CHUNK_BYTES: usize = 60 * 1024;
/// Maximum incoming Git bundle bytes per session.
pub const MAX_SYNC_SESSION_BYTES: u64 = 512 * 1024 * 1024;
/// Frame tag for a JSON control message.
pub const FRAME_CONTROL: u8 = 0;
/// Frame tag for binary bundle data.
pub const FRAME_CHUNK: u8 = 1;

/// A JSON control message exchanged by daemon peers.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SyncControl {
    /// Advertise locally known ref tips.
    Hello(SyncHello),
    /// Start sending one bundle.
    BundleStart {
        /// Byte length of the complete bundle.
        bytes: u64,
    },
    /// Finish sending the bundle.
    BundleEnd {
        /// Hexadecimal SHA-256 of the bundle bytes.
        sha256: String,
    },
    /// Finish a sending turn without a bundle.
    Nothing,
    /// Report the outcome of the peer's sending turn.
    Done {
        /// Ref tips the receiver accepted.
        accepted: Vec<RefTip>,
        /// Ref updates the receiver rejected.
        rejected: Vec<RefRejection>,
    },
    /// Abort the session.
    Error {
        /// Machine-readable failure code.
        code: String,
    },
}

/// The opening state announcement for a synchronization session.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SyncHello {
    /// Stable identifier of the sending host.
    pub host_id: String,
    /// Ref tips available on the sending host.
    pub refs: Vec<RefTip>,
    /// Pending batch on the sender if it is the curator.
    pub pending_batch: Option<i64>,
}

/// One full Git ref name and its commit.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RefTip {
    /// Full ref name.
    pub name: String,
    /// Commit object ID.
    pub commit: String,
}

/// An offered ref update the receiver declined.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RefRejection {
    /// Full ref name.
    pub name: String,
    /// Machine-readable rejection reason.
    pub reason: String,
}
