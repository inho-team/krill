//! Wire methods for the daemon's push gateway.

use serde::{Deserialize, Serialize};

/// Returns the public signing key and configured gateway.
pub const PUSH_INFO: &str = "push.info";
/// Associates a gateway handle with the calling remote device.
pub const PUSH_REGISTER: &str = "push.register";
/// Clears the calling remote device's gateway handle.
pub const PUSH_UNREGISTER: &str = "push.unregister";
/// Reports the foreground screen for the calling remote connection.
pub const PUSH_VIEW: &str = "push.view";
/// Sends a test notification to the calling remote device.
pub const PUSH_TEST: &str = "push.test";
/// Updates the gateway URL from a local connection.
pub const PUSH_GATEWAY_SET: &str = "push.gateway.set";

/// Information the app needs to register a push handle.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushInfoResult {
    /// The unpadded base64url Ed25519 public key.
    pub signing_key: String,
    /// The configured push gateway URL, if set.
    pub gateway: Option<String>,
}

/// A handle returned by the push gateway.
#[derive(Deserialize, Serialize)]
pub struct PushRegisterParams {
    /// Opaque registration handle, up to 64 characters.
    pub handle: String,
}

/// The screen visible to a device while its app is in the foreground.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case", tag = "kind", content = "id")]
pub enum PushScreen {
    /// A terminal or its associated agent chat.
    Terminal(u32),
    /// A specific Inbox item.
    Inbox(i64),
    /// A specific orchestration decision.
    Decision(i64),
}

/// Replaces the foreground screen reported by this connection.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushViewParams {
    /// The screen, or null when backgrounded or viewing an unrelated screen.
    pub screen: Option<PushScreen>,
}

/// The gateway's response to the test request.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushTestResult {
    /// Gateway HTTP status for the test notification.
    pub status: u16,
}

/// Updates persistent gateway configuration.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct PushGatewaySetParams {
    /// HTTPS gateway URL, or null to clear it.
    pub url: Option<String>,
}
