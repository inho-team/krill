//! Version information exchanged when a client connects.

use std::error::Error;
use std::fmt::{self, Display, Formatter};

use serde::{Deserialize, Serialize};

/// Protocol version spoken by this crate.
pub const PROTOCOL: u32 = 2;

/// Protocol version, build identity, and methods advertised by a peer.
#[derive(Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Hello {
    /// Protocol version spoken by this peer.
    pub protocol: u32,
    /// Identifier of the running build.
    pub build_id: String,
    /// RPC methods offered by this peer.
    pub methods: Vec<String>,
}

/// The client and server announced different protocol versions.
#[derive(Debug, Eq, PartialEq)]
pub struct Mismatch {
    /// Protocol version announced by the client.
    pub client_protocol: u32,
    /// Protocol version announced by the server.
    pub server_protocol: u32,
}

impl Display for Mismatch {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        write!(
            formatter,
            "protocol_mismatch: client uses {}, server uses {}",
            self.client_protocol, self.server_protocol
        )
    }
}

impl Error for Mismatch {}

/// Checks that the client and server use the same protocol version.
///
/// # Errors
///
/// Returns [`Mismatch`] when the announced versions differ.
pub fn check(client: &Hello, server: &Hello) -> Result<(), Mismatch> {
    if client.protocol == server.protocol {
        Ok(())
    } else {
        Err(Mismatch {
            client_protocol: client.protocol,
            server_protocol: server.protocol,
        })
    }
}
