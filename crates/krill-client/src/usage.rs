//! Reads agent subscription limits through the daemon.

use krill_protocol::api::Empty;
use krill_protocol::usage::{LIMITS, LimitsResult};

use crate::{Client, ClientError};

impl Client {
    /// Reads the latest observation and failure state for each subscription provider.
    ///
    /// # Errors
    ///
    /// Returns an error if the daemon call fails or its response cannot be decoded.
    pub fn usage_limits(&self) -> Result<LimitsResult, ClientError> {
        self.call(LIMITS, &Empty {})
    }
}
