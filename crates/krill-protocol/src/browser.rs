//! Wire contract for terminal-scoped browser sessions.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::api::TermId;

/// Runs a batch of browser commands.
pub const BROWSER_EXEC: &str = "browser.exec";
/// Closes a terminal's browser session.
pub const BROWSER_CLOSE: &str = "browser.close";

/// Default and maximum execution deadline in milliseconds.
pub const TIMEOUT_MS: u64 = 90_000;

/// Browser batch and its execution deadline.
#[derive(Debug, Deserialize, Serialize)]
pub struct BrowserExecParams {
    /// Terminal whose browser session receives the commands.
    pub terminal: TermId,
    /// Argument tokens for each command, in execution order.
    pub commands: Vec<Vec<String>>,
    /// An optional shorter deadline in milliseconds.
    #[serde(default)]
    pub timeout_ms: Option<u64>,
}

/// Results of a successful batch.
#[derive(Debug, Deserialize, Serialize)]
pub struct BrowserExecResult {
    /// Individual command results in execution order.
    pub results: Vec<Value>,
}

/// Session identifier for browser close.
#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
pub struct BrowserCloseParams {
    /// Terminal whose browser session is closed.
    pub terminal: TermId,
}
