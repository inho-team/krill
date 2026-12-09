//! Persistent key and signing format for gateway requests.

use std::fmt::Write as _;
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::Path;

use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signer, SigningKey};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

use crate::remote::publish_private_file;

/// The daemon's Ed25519 signing key for push requests.
pub struct PushKey(SigningKey);

impl PushKey {
    /// Return the 32-byte verifying key as unpadded base64url.
    pub fn public_b64(&self) -> String {
        URL_SAFE_NO_PAD.encode(self.0.verifying_key().as_bytes())
    }

    /// Sign the timestamp, nonce, and SHA-256 digest of the exact request bytes.
    pub fn sign_request(&self, time: u64, nonce: &[u8; 16], body: &[u8]) -> String {
        let nonce = URL_SAFE_NO_PAD.encode(nonce);
        let mut message = format!("krill-push-v1\n{time}\n{nonce}\n");
        for byte in Sha256::digest(body) {
            let _result = write!(message, "{byte:02x}");
        }
        URL_SAFE_NO_PAD.encode(self.0.sign(message.as_bytes()).to_bytes())
    }
}

/// Load the signing seed, atomically creating a private file on first use.
///
/// # Errors
/// Returns an error if the seed is malformed, secure randomness fails, or the file cannot be read or created.
pub fn load_or_create_push_key(path: &Path) -> io::Result<PushKey> {
    match read_key(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => create_key(path),
        result => result,
    }
}

fn read_key(path: &Path) -> io::Result<PushKey> {
    let mut seed = Zeroizing::new([0; 32]);
    let mut file = File::open(path)?;
    file.read_exact(&mut *seed)?;
    if file.read(&mut [0])? != 0 {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid push key length",
        ));
    }
    Ok(PushKey(SigningKey::from_bytes(&seed)))
}

fn create_key(path: &Path) -> io::Result<PushKey> {
    let mut seed = Zeroizing::new([0; 32]);
    getrandom::fill(&mut *seed).map_err(|error| io::Error::other(error.to_string()))?;
    let key = PushKey(SigningKey::from_bytes(&seed));
    let name = format!(".push-key-{}-{}", std::process::id(), key.public_b64());
    match publish_private_file(path, &name, |file| file.write_all(&*seed)) {
        Ok(()) => Ok(key),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => read_key(path),
        Err(error) => Err(error),
    }
}
