use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use std::net::SocketAddr;

use serde::{Deserialize, Serialize};

use super::RemoteError;

const PREFIX: &str = "krill://pair?";

/// Peer role that may redeem a pairing offer.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OfferRole {
    /// A device authorized for remote RPC.
    #[default]
    Device,
    /// A daemon peer authorized for shared wiki synchronization.
    Host,
}

/// A short-lived credential and the information needed to reach its daemon.
#[derive(PartialEq, Eq)]
pub struct PairOffer {
    /// Which kind of peer can redeem this offer.
    pub role: OfferRole,
    /// Candidate socket addresses, in connection order.
    pub addresses: Vec<String>,
    /// Public half of the daemon's static key.
    pub daemon_key: [u8; 32],
    /// Single-use pairing secret.
    pub secret: [u8; 32],
    /// Expiration time in Unix seconds.
    pub expires_at: u64,
}

impl PairOffer {
    /// Encode the offer as a version-one pairing URI.
    pub fn to_uri(&self) -> String {
        let role = match self.role {
            OfferRole::Device => "",
            OfferRole::Host => "&r=host",
        };
        format!(
            "{PREFIX}v=1&a={}&k={}&s={}&e={}{role}",
            self.addresses.join(","),
            URL_SAFE_NO_PAD.encode(self.daemon_key),
            URL_SAFE_NO_PAD.encode(self.secret),
            self.expires_at
        )
    }

    /// Decode a version-one pairing URI.
    ///
    /// # Errors
    /// Returns an error if the scheme, version, fields or field values are invalid.
    pub fn parse(uri: &str) -> Result<Self, RemoteError> {
        let query = uri
            .strip_prefix(PREFIX)
            .ok_or_else(|| invalid("expected krill://pair"))?;
        let (mut version, mut addresses, mut key, mut secret, mut expiry, mut role) =
            (None, None, None, None, None, None);
        for parameter in query.split('&') {
            let (field, value) = parameter
                .split_once('=')
                .ok_or_else(|| invalid("malformed parameter"))?;
            let slot = match field {
                "v" => &mut version,
                "a" => &mut addresses,
                "k" => &mut key,
                "s" => &mut secret,
                "e" => &mut expiry,
                "r" => &mut role,
                _ => return Err(invalid("unrecognized parameter")),
            };
            if slot.replace(value).is_some() {
                return Err(invalid("duplicate parameter"));
            }
        }
        if version != Some("1") {
            return Err(invalid("unsupported version"));
        }
        Ok(Self {
            role: match role {
                None => OfferRole::Device,
                Some("host") => OfferRole::Host,
                Some(_) => return Err(invalid("invalid role")),
            },
            addresses: parse_addresses(addresses)?,
            daemon_key: parse_key(key)?,
            secret: parse_key(secret)?,
            expires_at: expiry
                .and_then(|value| value.parse().ok())
                .ok_or_else(|| invalid("invalid expiration"))?,
        })
    }
}

fn parse_addresses(value: Option<&str>) -> Result<Vec<String>, RemoteError> {
    let addresses = value.ok_or_else(|| invalid("missing addresses"))?;
    if addresses.is_empty() {
        return Ok(Vec::new());
    }
    addresses
        .split(',')
        .map(|address| {
            let _socket_address = address
                .parse::<SocketAddr>()
                .map_err(|_| invalid("invalid socket address"))?;
            Ok(address.to_owned())
        })
        .collect()
}

fn parse_key(value: Option<&str>) -> Result<[u8; 32], RemoteError> {
    let encoded = value
        .filter(|value| value.len() == 43)
        .ok_or_else(|| invalid("expected a 32-byte key"))?;
    URL_SAFE_NO_PAD
        .decode(encoded)
        .ok()
        .and_then(|bytes| bytes.try_into().ok())
        .ok_or_else(|| invalid("invalid key encoding"))
}

fn invalid(message: &str) -> RemoteError {
    RemoteError::InvalidUri(message.into())
}
