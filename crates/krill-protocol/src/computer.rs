//! Local daemon RPC and newline-delimited helper messages.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

/// Calls a computer operation in the current daemon session.
pub const COMPUTER_CALL: &str = "computer.call";

/// Helper method and its arguments, without a helper ID or token.
#[derive(Debug, Deserialize, Serialize)]
pub struct ComputerCall {
    /// Name of the requested operation.
    pub method: String,
    /// Method-specific arguments.
    #[serde(default)]
    pub params: Map<String, Value>,
}

/// The computer operation's JSON result.
pub type ComputerResult = Value;

/// One request line from the daemon to the macOS helper.
#[derive(Debug, Deserialize, Serialize)]
pub struct HelperRequest {
    /// Connection-local request identifier.
    pub id: u64,
    /// Helper method and arguments.
    #[serde(flatten)]
    pub call: ComputerCall,
    /// Secret read from the launch-specific token file.
    pub token: String,
}

/// One response line from the macOS helper.
#[derive(Debug, Deserialize, Serialize)]
pub struct HelperResponse {
    /// Identifier from the corresponding request.
    pub id: u64,
    /// Result or error, discriminated by the helper's boolean status field.
    #[serde(flatten)]
    pub outcome: HelperOutcome,
}

/// Payload of a helper response.
#[derive(Debug, Deserialize, Serialize)]
pub struct HelperOutcome {
    /// Whether the helper completed the operation.
    pub ok: bool,
    /// Operation result for a successful response.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result: Option<Value>,
    /// Helper error for an unsuccessful response.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub error: Option<HelperError>,
}

/// Error reported by the helper.
#[derive(Debug, Deserialize, Serialize)]
pub struct HelperError {
    /// Helper-specific error code.
    pub code: String,
    /// Human-readable explanation.
    pub message: String,
}
