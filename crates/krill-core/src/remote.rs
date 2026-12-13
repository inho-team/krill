//! Remote identity and persistent device registration.

pub mod host_sync;
pub mod hosts;

use std::fmt::Write as _;
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::Path;

#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};

use krill_protocol::errors::HOST_OFFER_ROLE;
use krill_protocol::remote::{KeyPair, OFFER_TTL_SECS, OfferRole};
use rusqlite::types::Type;
use rusqlite::{OptionalExtension, Row, Transaction, TransactionBehavior, params};
use sha2::{Digest, Sha256};

use crate::store::{Store, StoreError};

const DEVICE_COLUMNS: &str = "id, name, public_key, created_at, last_seen_at, push_handle";

/// An active device registered with the daemon.
#[derive(Debug)]
pub struct Device {
    /// Stable identifier derived from the device public key.
    pub id: String,
    /// User-facing device name.
    pub name: String,
    /// The X25519 key that authenticates the device.
    pub public_key: [u8; 32],
    /// Registration time in Unix seconds.
    pub created_at: u64,
    /// Most recent authentication time in Unix seconds.
    pub last_seen_at: Option<u64>,
    /// Opaque push gateway registration for this device.
    pub push_handle: Option<String>,
}

/// The result of attempting to use a pairing offer.
#[derive(Debug)]
pub enum Redeem {
    /// The offer authenticated and registered this device.
    Paired(Device),
    /// A stable rejection reason for the client.
    Rejected(&'static str),
}

impl Store {
    /// Store a hash of the secret and return its expiration time in Unix seconds.
    ///
    /// # Errors
    /// Returns an error if the offer cannot be inserted.
    pub fn create_offer(&self, secret: &[u8; 32], now: u64) -> Result<u64, StoreError> {
        self.create_offer_with_role(secret, now, OfferRole::Device)
    }

    /// Store a hashed pairing secret restricted to the given peer role.
    ///
    /// # Errors
    /// Returns an error if the offer cannot be inserted.
    pub fn create_offer_with_role(
        &self,
        secret: &[u8; 32],
        now: u64,
        role: OfferRole,
    ) -> Result<u64, StoreError> {
        let expires_at = now.saturating_add(OFFER_TTL_SECS);
        let hash: [u8; 32] = Sha256::digest(secret).into();
        let _rows = self.connection().execute(
            "INSERT INTO pair_offers (secret_hash, expires_at, role) VALUES (?1, ?2, ?3)",
            params![hash, sql_time(expires_at)?, role_name(role)],
        )?;
        Ok(expires_at)
    }

    /// Redeem an offer atomically or return the active device that already redeemed it.
    ///
    /// # Errors
    /// Returns an error if the database cannot read or update the offer and device.
    pub fn redeem_offer(
        &self,
        secret: &[u8; 32],
        public_key: &[u8; 32],
        name: &str,
        now: u64,
    ) -> Result<Redeem, StoreError> {
        let now = sql_time(now)?;
        let tx = Transaction::new_unchecked(self.connection(), TransactionBehavior::Immediate)?;
        let Some(offer) = StoredOffer::find(&tx, secret)? else {
            return Ok(Redeem::Rejected("unknown_offer"));
        };
        if !offer.for_role(OfferRole::Device) || hosts::registered_key(&tx, public_key)? {
            return Ok(Redeem::Rejected(HOST_OFFER_ROLE));
        }
        if offer.used {
            if offer.owner.as_ref() == Some(public_key)
                && let Some(device) = self.device_by_key(public_key)?
            {
                return Ok(Redeem::Paired(device));
            }
            return Ok(Redeem::Rejected("used"));
        }
        if offer.expires_at <= now {
            return Ok(Redeem::Rejected("expired"));
        }
        offer.consume(&tx, public_key, now)?;
        let id = format!("d_{}", key_prefix(public_key));
        let device = tx.query_row(
            &format!(
                "INSERT INTO devices (id, name, public_key, created_at) VALUES (?1, ?2, ?3, ?4)
                      ON CONFLICT(public_key) DO UPDATE SET name = excluded.name, revoked_at = NULL
                      RETURNING {DEVICE_COLUMNS}"
            ),
            params![id, name, public_key, now],
            device_from_row,
        )?;
        tx.commit()?;
        Ok(Redeem::Paired(device))
    }

    /// Look up an active device by its authentication key.
    ///
    /// # Errors
    /// Returns an error if the database cannot read the device.
    pub fn device_by_key(&self, key: &[u8; 32]) -> Result<Option<Device>, StoreError> {
        Ok(self.connection().query_row(
            &format!("SELECT {DEVICE_COLUMNS} FROM devices WHERE public_key = ?1 AND revoked_at IS NULL"),
            [key],
            device_from_row,
        ).optional()?)
    }

    /// List all active devices in registration order.
    ///
    /// # Errors
    /// Returns an error if the database cannot enumerate devices.
    pub fn devices(&self) -> Result<Vec<Device>, StoreError> {
        let mut cursor = self.connection().prepare(&format!(
            "SELECT {DEVICE_COLUMNS} FROM devices WHERE revoked_at IS NULL ORDER BY created_at, id"
        ))?;
        Ok(cursor
            .query_map([], device_from_row)?
            .collect::<Result<_, _>>()?)
    }

    /// Revoke an active device and report whether it was found.
    ///
    /// # Errors
    /// Returns an error if the database cannot update the device.
    pub fn revoke_device(&self, id: &str, now: u64) -> Result<bool, StoreError> {
        Ok(self.connection().execute(
            "UPDATE devices SET revoked_at = ?2, push_handle = NULL WHERE id = ?1 AND revoked_at IS NULL",
            params![id, sql_time(now)?],
        )? != 0)
    }

    /// Set or clear the handle of an active device and report whether it was found.
    ///
    /// # Errors
    /// Returns an error if the database cannot update the device.
    pub fn set_push_handle(
        &self,
        device_id: &str,
        handle: Option<&str>,
    ) -> Result<bool, StoreError> {
        Ok(self.connection().execute(
            "UPDATE devices SET push_handle = ?2 WHERE id = ?1 AND revoked_at IS NULL",
            params![device_id, handle],
        )? != 0)
    }

    /// Clear the handle if it still matches a completed send.
    ///
    /// # Errors
    /// Returns an error if the database cannot update the device.
    pub fn clear_push_handle_if(&self, device_id: &str, handle: &str) -> Result<(), StoreError> {
        let _rows = self.connection().execute(
            "UPDATE devices SET push_handle = NULL WHERE id = ?1 AND push_handle = ?2",
            params![device_id, handle],
        )?;
        Ok(())
    }

    /// Look up a push handle on a single active device.
    ///
    /// # Errors
    /// Returns an error if the database cannot read the device.
    pub fn push_handle(&self, device_id: &str) -> Result<Option<String>, StoreError> {
        Ok(self
            .connection()
            .query_row(
                "SELECT push_handle FROM devices WHERE id = ?1 AND revoked_at IS NULL",
                [device_id],
                |row| row.get(0),
            )
            .optional()?
            .flatten())
    }

    /// List active devices that have registered a push handle.
    ///
    /// # Errors
    /// Returns an error if the database cannot enumerate the handles.
    pub fn push_handles(&self) -> Result<Vec<(String, String)>, StoreError> {
        let mut cursor = self.connection().prepare(
            "SELECT id, push_handle FROM devices WHERE revoked_at IS NULL AND push_handle IS NOT NULL",
        )?;
        Ok(cursor
            .query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?
            .collect::<Result<_, _>>()?)
    }

    /// Record authentication time for an active device.
    ///
    /// # Errors
    /// Returns an error if the database cannot update the device.
    pub fn touch_device(&self, id: &str, now: u64) -> Result<(), StoreError> {
        let _rows = self.connection().execute(
            "UPDATE devices SET last_seen_at = ?2 WHERE id = ?1 AND revoked_at IS NULL",
            params![id, sql_time(now)?],
        )?;
        Ok(())
    }
}

struct StoredOffer {
    hash: [u8; 32],
    expires_at: i64,
    used: bool,
    owner: Option<[u8; 32]>,
    role: String,
}

impl StoredOffer {
    fn find(tx: &Transaction<'_>, secret: &[u8; 32]) -> rusqlite::Result<Option<Self>> {
        let hash: [u8; 32] = Sha256::digest(secret).into();
        tx.query_row(
            "SELECT expires_at, used_at IS NOT NULL, used_by, role
             FROM pair_offers WHERE secret_hash = ?1",
            [hash],
            |row| {
                Ok(Self {
                    hash,
                    expires_at: row.get(0)?,
                    used: row.get(1)?,
                    owner: row.get(2)?,
                    role: row.get(3)?,
                })
            },
        )
        .optional()
    }

    fn consume(&self, tx: &Transaction<'_>, key: &[u8; 32], now: i64) -> rusqlite::Result<()> {
        let _rows = tx.execute(
            "UPDATE pair_offers SET used_at = ?2, used_by = ?3 WHERE secret_hash = ?1",
            params![self.hash, now, key],
        )?;
        Ok(())
    }

    fn for_role(&self, role: OfferRole) -> bool {
        self.role == role_name(role)
    }
}

const fn role_name(role: OfferRole) -> &'static str {
    match role {
        OfferRole::Device => "device",
        OfferRole::Host => "host",
    }
}

fn device_from_row(row: &Row<'_>) -> rusqlite::Result<Device> {
    Ok(Device {
        id: row.get(0)?,
        name: row.get(1)?,
        public_key: row.get(2)?,
        created_at: read_time(row.get(3)?, 3)?,
        last_seen_at: row
            .get::<_, Option<i64>>(4)?
            .map(|time| read_time(time, 4))
            .transpose()?,
        push_handle: row.get(5)?,
    })
}

fn sql_time(time: u64) -> rusqlite::Result<i64> {
    i64::try_from(time).map_err(|error| rusqlite::Error::ToSqlConversionFailure(Box::new(error)))
}

fn read_time(time: i64, column: usize) -> rusqlite::Result<u64> {
    u64::try_from(time).map_err(|error| {
        rusqlite::Error::FromSqlConversionFailure(column, Type::Integer, Box::new(error))
    })
}

pub(crate) fn key_prefix(key: &[u8; 32]) -> String {
    let mut hex = String::with_capacity(12);
    for byte in Sha256::digest(key).iter().take(6) {
        let _result = write!(hex, "{byte:02x}");
    }
    hex
}

/// Load the daemon identity, atomically creating a private file on first use.
///
/// # Errors
/// Returns an error if the stored identity is malformed or cannot be read or created.
pub fn load_or_create_identity(path: &Path) -> io::Result<KeyPair> {
    match read_identity(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => create_identity(path),
        result => result,
    }
}

fn read_identity(path: &Path) -> io::Result<KeyPair> {
    let mut public = [0; 32];
    let mut private = [0; 32];
    let mut file = File::open(path)?;
    file.read_exact(&mut public)?;
    file.read_exact(&mut private)?;
    if file.read(&mut [0])? != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid remote identity length",
        ));
    }
    Ok(KeyPair { public, private })
}

fn create_identity(path: &Path) -> io::Result<KeyPair> {
    let pair = KeyPair::generate().map_err(io::Error::other)?;
    let name = format!(
        ".identity-{}-{}",
        std::process::id(),
        key_prefix(&pair.public)
    );
    match publish_private_file(path, &name, |file| {
        file.write_all(&pair.public)?;
        file.write_all(&pair.private)
    }) {
        Ok(()) => Ok(pair),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => read_identity(path),
        Err(error) => Err(error),
    }
}

pub(crate) fn publish_private_file(
    path: &Path,
    temporary_name: &str,
    write: impl FnOnce(&mut File) -> io::Result<()>,
) -> io::Result<()> {
    if let Some(parent) = path.parent().filter(|path| !path.as_os_str().is_empty()) {
        let mut builder = DirBuilder::new();
        #[cfg(unix)]
        let _builder = builder.mode(0o700);
        builder.recursive(true).create(parent)?;
    }
    let temporary = path.with_file_name(temporary_name);
    let mut options = OpenOptions::new();
    #[cfg(unix)]
    let _options = options.mode(0o600);
    let mut file = options.create_new(true).write(true).open(&temporary)?;
    let result = write(&mut file).and_then(|()| file.sync_all());
    drop(file);
    // A hard link publishes the complete key without replacing a concurrent winner.
    let result = result.and_then(|()| fs::hard_link(&temporary, path));
    let cleanup = fs::remove_file(&temporary);
    result.and(cleanup)
}
