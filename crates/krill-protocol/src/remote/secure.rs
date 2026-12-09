use serde::{Serialize, de::DeserializeOwned};
use snow::{Builder, HandshakeState, TransportState};

use super::{Intro, IntroReply, MAX_PLAINTEXT, NOISE_PATTERN, RemoteError};

const TAG_LEN: usize = 16;
const MAX_MESSAGE: usize = MAX_PLAINTEXT + TAG_LEN;
const MAX_HANDSHAKE_OVERHEAD: usize = 96;

/// A static X25519 key pair.
pub struct KeyPair {
    /// Public X25519 key.
    pub public: [u8; 32],
    /// Private X25519 key.
    pub private: [u8; 32],
}

impl KeyPair {
    /// Generate a fresh key pair using the Noise resolver's randomness.
    ///
    /// # Errors
    /// Returns a cryptographic error if key generation fails.
    pub fn generate() -> Result<Self, RemoteError> {
        let pair = builder()?.generate_keypair()?;
        Ok(Self {
            public: pair.public.try_into().map_err(|_| RemoteError::Crypto)?,
            private: pair.private.try_into().map_err(|_| RemoteError::Crypto)?,
        })
    }
}

/// Client-side state awaiting the daemon's handshake reply.
pub struct Initiator(HandshakeState);

/// Daemon-side state awaiting the authentication decision.
pub struct Responder(HandshakeState);

/// Bidirectional Noise transport with independent send and receive nonce counters.
pub struct SecureChannel(TransportState);

/// Start a handshake for a daemon with the given pinned public key.
///
/// # Errors
/// Returns an error if the payload cannot be encoded or the Noise handshake fails.
pub fn initiate(
    daemon_key: &[u8; 32],
    device: &KeyPair,
    intro: &Intro,
) -> Result<(Initiator, Vec<u8>), RemoteError> {
    let mut state = builder()?
        .local_private_key(&device.private)?
        .remote_public_key(daemon_key)?
        .build_initiator()?;
    let first = write_payload(&mut state, intro)?;
    Ok((Initiator(state), first))
}

/// Read the initial client message and recover the device's public key and intent.
///
/// # Errors
/// Returns an error if authentication of the message or decoding of the payload fails.
pub fn respond(
    daemon: &KeyPair,
    first: &[u8],
) -> Result<(Responder, [u8; 32], Intro), RemoteError> {
    let mut state = builder()?
        .local_private_key(&daemon.private)?
        .build_responder()?;
    let intro = read_payload(&mut state, first)?;
    let key = state
        .get_remote_static()
        .and_then(|key| key.try_into().ok())
        .ok_or(RemoteError::Crypto)?;
    Ok((Responder(state), key, intro))
}

impl Initiator {
    /// Complete the client handshake and decode the daemon's decision.
    ///
    /// # Errors
    /// Returns an error if the reply is invalid or fails authentication.
    pub fn finish(self, reply: &[u8]) -> Result<(SecureChannel, IntroReply), RemoteError> {
        let Self(mut state) = self;
        let reply = read_payload(&mut state, reply)?;
        Ok((SecureChannel(state.into_transport_mode()?), reply))
    }
}

impl Responder {
    /// Complete the daemon handshake and encode the authentication decision.
    ///
    /// # Errors
    /// Returns an error if the reply cannot be encoded or encrypted.
    pub fn finish(self, reply: &IntroReply) -> Result<(SecureChannel, Vec<u8>), RemoteError> {
        let Self(mut state) = self;
        let reply = write_payload(&mut state, reply)?;
        Ok((SecureChannel(state.into_transport_mode()?), reply))
    }
}

impl SecureChannel {
    /// Split plaintext into ordered, authenticated Noise transport messages.
    ///
    /// # Errors
    /// Returns an error if any chunk fails to encrypt.
    pub fn seal(&mut self, plain: &[u8]) -> Result<Vec<Vec<u8>>, RemoteError> {
        plain
            .chunks(MAX_PLAINTEXT)
            .map(|chunk| {
                let mut message = vec![0; chunk.len() + TAG_LEN];
                let len = self.0.write_message(chunk, &mut message)?;
                message.truncate(len);
                Ok(message)
            })
            .collect()
    }

    /// Authenticate and decrypt the next Noise transport message.
    ///
    /// # Errors
    /// Returns an error if the message has an invalid length or fails authentication.
    pub fn open(&mut self, message: &[u8]) -> Result<Vec<u8>, RemoteError> {
        if !(TAG_LEN..=MAX_MESSAGE).contains(&message.len()) {
            return Err(RemoteError::Crypto);
        }
        let mut plain = vec![0; message.len() - TAG_LEN];
        let len = self.0.read_message(message, &mut plain)?;
        plain.truncate(len);
        Ok(plain)
    }
}

fn builder<'a>() -> Result<Builder<'a>, RemoteError> {
    Ok(Builder::new(NOISE_PATTERN.parse()?))
}

fn write_payload(
    state: &mut HandshakeState,
    value: &impl Serialize,
) -> Result<Vec<u8>, RemoteError> {
    let payload = serde_json::to_vec(value)?;
    let mut message = vec![0; (payload.len() + MAX_HANDSHAKE_OVERHEAD).min(MAX_MESSAGE)];
    let len = state.write_message(&payload, &mut message)?;
    message.truncate(len);
    Ok(message)
}

fn read_payload<T: DeserializeOwned>(
    state: &mut HandshakeState,
    message: &[u8],
) -> Result<T, RemoteError> {
    if message.len() > MAX_MESSAGE {
        return Err(RemoteError::Crypto);
    }
    let mut payload = vec![0; message.len()];
    let len = state.read_message(message, &mut payload)?;
    payload.truncate(len);
    Ok(serde_json::from_slice(&payload)?)
}
