//! Persistent host identities and host pairing offers.

use std::net::SocketAddr;

use krill_protocol::errors::{HOST_LIMIT, HOST_OFFER_ROLE};
use krill_protocol::hosts::MAX_HOSTS;
use krill_protocol::remote::OfferRole;
use rusqlite::types::Type;
use rusqlite::{Connection, OptionalExtension, Row, Transaction, TransactionBehavior, params};

use crate::store::{Store, StoreError};

use super::{StoredOffer, key_prefix, read_time, sql_time};

/// Maximum number of socket addresses advertised by one host.
pub const MAX_HOST_ADDRESSES: usize = 8;
const MAX_HOST_NAME_CHARS: usize = 64;
const COLUMNS: &str = "id, name, public_key, addresses, paired_at, removed_at";

/// A daemon identity in the local host roster.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Host {
    /// Stable identifier derived from the daemon key.
    pub id: String,
    /// User-facing name, unique within this roster.
    pub name: String,
    /// Static Noise key used to authenticate the peer.
    pub public_key: [u8; 32],
    /// Known candidate socket addresses in dial order.
    pub addresses: Vec<String>,
    /// First registration time in Unix seconds.
    pub paired_at: u64,
    /// Removal time in Unix seconds, when access has been revoked.
    pub removed_at: Option<u64>,
}

impl Host {
    /// Derive the stable host identifier from its public key.
    #[must_use]
    pub fn id_for(public_key: &[u8; 32]) -> String {
        format!("h_{}", key_prefix(public_key))
    }
}

/// The result of attempting to redeem a host pairing offer.
#[derive(Debug)]
pub enum RedeemHost {
    /// The host was enrolled or the same key retried its successful redemption.
    Paired(Host),
    /// A stable rejection reason for the peer.
    Rejected(&'static str),
}

impl Store {
    /// Redeem a host offer and enroll the peer in the same transaction.
    ///
    /// # Errors
    /// Returns a store error if the offer or roster cannot be read or written.
    pub fn redeem_host_offer(
        &self,
        secret: &[u8; 32],
        key: &[u8; 32],
        name: &str,
        addresses: &[String],
        now: u64,
    ) -> Result<RedeemHost, StoreError> {
        let tx = Transaction::new_unchecked(self.connection(), TransactionBehavior::Immediate)?;
        let Some(offer) = StoredOffer::find(&tx, secret)? else {
            return Ok(RedeemHost::Rejected("unknown_offer"));
        };
        if !offer.for_role(OfferRole::Host) || device_key_registered(&tx, key)? {
            return Ok(RedeemHost::Rejected(HOST_OFFER_ROLE));
        }
        if offer.used {
            if offer.owner.as_ref() == Some(key)
                && let Some(host) = active_host(&tx, key)?
            {
                return Ok(RedeemHost::Paired(host));
            }
            return Ok(RedeemHost::Rejected("used"));
        }
        if offer.expires_at <= sql_time(now)? {
            return Ok(RedeemHost::Rejected("expired"));
        }
        let host = Host {
            id: Host::id_for(key),
            name: name.to_owned(),
            public_key: *key,
            addresses: addresses.to_vec(),
            paired_at: now,
            removed_at: None,
        };
        let host = match write_host(&tx, &host) {
            Ok(host) => host,
            Err(StoreError::Orchestration { code, .. }) => return Ok(RedeemHost::Rejected(code)),
            Err(error) => return Err(error),
        };
        offer.consume(&tx, key, sql_time(now)?)?;
        tx.commit()?;
        Ok(RedeemHost::Paired(host))
    }

    /// Look up a host eligible for authentication by its static public key.
    ///
    /// # Errors
    /// Returns an error if the roster cannot be read.
    pub fn host_by_key(&self, key: &[u8; 32]) -> Result<Option<Host>, StoreError> {
        Ok(active_host(self.connection(), key)?)
    }

    /// List known hosts in pairing order, including removed hosts.
    ///
    /// # Errors
    /// Returns an error if the roster cannot be read.
    pub fn hosts(&self) -> Result<Vec<Host>, StoreError> {
        let mut cursor = self.connection().prepare(&format!(
            "SELECT {COLUMNS} FROM hosts ORDER BY paired_at, id"
        ))?;
        Ok(cursor
            .query_map([], host_from_row)?
            .collect::<Result<_, _>>()?)
    }

    /// Look up the active roster entry with this exact display name.
    ///
    /// # Errors
    /// Returns an error if the roster cannot be read.
    pub fn host_by_name(&self, name: &str) -> Result<Option<Host>, StoreError> {
        Ok(self
            .connection()
            .query_row(
                &format!("SELECT {COLUMNS} FROM hosts WHERE name = ?1 AND removed_at IS NULL"),
                [name],
                host_from_row,
            )
            .optional()?)
    }

    /// Check whether a new registration for this key fits the local roster.
    ///
    /// # Errors
    /// Returns an error if the key belongs to a device, the roster is full, or the query fails.
    pub fn check_host_registration(&self, key: &[u8; 32]) -> Result<(), StoreError> {
        check_registration(self.connection(), key)
    }

    /// Insert or refresh a roster entry and preserve its original pairing time.
    ///
    /// # Errors
    /// Returns an error if the entry is invalid, the active roster is full, or the write fails.
    pub fn upsert_host(&self, host: &Host) -> Result<(), StoreError> {
        let tx = Transaction::new_unchecked(self.connection(), TransactionBehavior::Immediate)?;
        drop(write_host(&tx, host)?);
        tx.commit()?;
        Ok(())
    }

    /// Mark the specified host as removed, returning whether access was revoked.
    ///
    /// # Errors
    /// Returns an error if the change cannot be saved.
    pub fn remove_host(&self, id: &str, now: u64) -> Result<bool, StoreError> {
        let changed = self.connection().execute(
            "UPDATE hosts SET removed_at = ?2 WHERE id = ?1 AND removed_at IS NULL",
            params![id, sql_time(now)?],
        )?;
        Ok(changed != 0)
    }
}

pub(super) fn registered_key(connection: &Connection, key: &[u8; 32]) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM hosts WHERE public_key = ?1)",
        [key],
        |row| row.get(0),
    )
}

fn device_key_registered(connection: &Connection, key: &[u8; 32]) -> rusqlite::Result<bool> {
    connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM devices WHERE public_key = ?1)",
        [key],
        |row| row.get(0),
    )
}

fn check_registration(connection: &Connection, key: &[u8; 32]) -> Result<(), StoreError> {
    if device_key_registered(connection, key)? {
        return Err(reject(HOST_OFFER_ROLE));
    }
    let other_peers: u32 = connection.query_row(
        "SELECT COUNT(*) FROM hosts WHERE removed_at IS NULL AND public_key != ?1",
        [key],
        |row| row.get(0),
    )?;
    // This daemon occupies one slot without a row of its own.
    if usize::try_from(other_peers).unwrap_or(usize::MAX) >= MAX_HOSTS - 1 {
        return Err(reject(HOST_LIMIT));
    }
    Ok(())
}

fn active_host(connection: &Connection, key: &[u8; 32]) -> rusqlite::Result<Option<Host>> {
    connection
        .query_row(
            &format!("SELECT {COLUMNS} FROM hosts WHERE public_key = ?1 AND removed_at IS NULL"),
            [key],
            host_from_row,
        )
        .optional()
}

fn write_host(tx: &Transaction<'_>, host: &Host) -> Result<Host, StoreError> {
    if host.removed_at.is_none() {
        check_registration(tx, &host.public_key)?;
    }
    if host.id != Host::id_for(&host.public_key) {
        return Err(reject("invalid_host_id"));
    }
    let name = clean_name(&host.name).ok_or_else(|| reject("invalid_host_name"))?;
    if host.addresses.len() > MAX_HOST_ADDRESSES
        || host
            .addresses
            .iter()
            .any(|a| a.parse::<SocketAddr>().is_err())
    {
        return Err(reject("invalid_host_addresses"));
    }
    let name = unique_name(tx, &host.id, name)?;
    Ok(tx.query_row(
        &format!(
            "INSERT INTO hosts (id, name, public_key, addresses, paired_at, removed_at)
                  VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                  ON CONFLICT(public_key) DO UPDATE SET name = excluded.name,
                       addresses = excluded.addresses, removed_at = excluded.removed_at
                  RETURNING {COLUMNS}"
        ),
        params![
            host.id,
            name,
            host.public_key,
            serde_json::to_string(&host.addresses)?,
            sql_time(host.paired_at)?,
            host.removed_at.map(sql_time).transpose()?
        ],
        host_from_row,
    )?)
}

/// Validate and trim a display name without applying folder naming rules.
#[must_use]
pub fn clean_name(name: &str) -> Option<&str> {
    if name.chars().any(char::is_control) {
        return None;
    }
    let name = name.trim();
    let end = name
        .char_indices()
        .nth(MAX_HOST_NAME_CHARS)
        .map_or(name.len(), |(end, _)| end);
    name.get(..end).filter(|name| !name.is_empty())
}

fn unique_name(tx: &Transaction<'_>, id: &str, name: &str) -> rusqlite::Result<String> {
    let mut occupied =
        tx.prepare("SELECT EXISTS(SELECT 1 FROM hosts WHERE name = ?1 AND id != ?2)")?;
    let mut candidate = name.to_owned();
    let mut suffix = 2_u64;
    while occupied.query_row(params![candidate, id], |row| row.get(0))? {
        candidate = format!("{name}-{suffix}");
        suffix += 1;
    }
    Ok(candidate)
}

fn host_from_row(row: &Row<'_>) -> rusqlite::Result<Host> {
    let addresses: String = row.get(3)?;
    let addresses = serde_json::from_str(&addresses).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(3, Type::Text, Box::new(error))
    })?;
    Ok(Host {
        id: row.get(0)?,
        name: row.get(1)?,
        public_key: row.get(2)?,
        addresses,
        paired_at: read_time(row.get(4)?, 4)?,
        removed_at: row
            .get::<_, Option<i64>>(5)?
            .map(|time| read_time(time, 5))
            .transpose()?,
    })
}

fn reject(code: &'static str) -> StoreError {
    StoreError::Orchestration {
        code,
        message: code.into(),
    }
}
