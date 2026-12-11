// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/wire.rs, Apache-2.0.
//! Framing for RPC messages on channel zero and terminal streams on other channels.

use std::error::Error;
use std::fmt::{self, Display, Formatter};

/// Header size in bytes, including channel, kind, and payload length.
pub const HEADER: usize = 9;
/// Maximum payload size in bytes.
pub const MAX_PAYLOAD: usize = 16 << 20;
/// Initial stream credit in bytes.
pub const WINDOW: usize = 256 * 1024;
/// Maximum queued output in bytes for a viewer.
pub const MAX_PENDING: usize = 4 << 20;
/// Encoded length of a terminal recovery marker.
pub const RECOVERY_BYTES: usize = 16;

/// Discriminator stored in the frame header.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u8)]
pub enum Kind {
    /// RPC message or terminal bytes.
    Data = 0,
    /// Number of bytes consumed, as a little-endian `u32`.
    Credit = 1,
    /// End of the channel.
    Close = 2,
    /// Terminal columns and rows, each as a little-endian `u16`.
    Resize = 3,
    /// Replaces terminal state before the next replay bytes on an opted-in channel.
    /// The payload holds replay length and the first live offset as little-endian `u64`s.
    Recovery = 4,
}

impl TryFrom<u8> for Kind {
    type Error = WireError;

    fn try_from(value: u8) -> Result<Self, Self::Error> {
        match value {
            0 => Ok(Self::Data),
            1 => Ok(Self::Credit),
            2 => Ok(Self::Close),
            3 => Ok(Self::Resize),
            4 => Ok(Self::Recovery),
            _ => Err(WireError::UnknownKind(value)),
        }
    }
}

/// One complete message on a channel.
#[derive(Debug, Eq, PartialEq)]
pub struct Frame {
    /// Channel identifier, with zero reserved for RPC.
    pub channel: u32,
    /// Interpretation of the payload.
    pub kind: Kind,
    /// Message bytes.
    pub payload: Vec<u8>,
}

/// An invalid frame header or payload length.
#[derive(Debug, Eq, PartialEq)]
pub enum WireError {
    /// A payload exceeds the frame size limit.
    TooLarge {
        /// Payload size in bytes.
        len: usize,
    },
    /// The kind byte has no assigned meaning.
    UnknownKind(u8),
}

impl Display for WireError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        match self {
            Self::TooLarge { len } => {
                write!(
                    formatter,
                    "frame payload of {len} bytes exceeds {MAX_PAYLOAD}"
                )
            }
            Self::UnknownKind(kind) => write!(formatter, "unknown frame kind {kind}"),
        }
    }
}

impl Error for WireError {}

/// Encodes a frame with little-endian channel and length fields.
///
/// # Errors
///
/// Returns [`WireError::TooLarge`] when the payload exceeds [`MAX_PAYLOAD`].
pub fn encode(frame: &Frame) -> Result<Vec<u8>, WireError> {
    let len = frame.payload.len();
    if len > MAX_PAYLOAD {
        return Err(WireError::TooLarge { len });
    }
    let wire_len = u32::try_from(len).map_err(|_| WireError::TooLarge { len })?;
    let mut bytes = Vec::with_capacity(HEADER + len);
    bytes.extend_from_slice(&frame.channel.to_le_bytes());
    bytes.push(frame.kind as u8);
    bytes.extend_from_slice(&wire_len.to_le_bytes());
    bytes.extend_from_slice(&frame.payload);
    Ok(bytes)
}

/// Reads frames from successive chunks of a byte stream.
#[derive(Default)]
pub struct FrameReader {
    buffer: Vec<u8>,
    consumed: usize,
}

impl FrameReader {
    /// Creates a reader with no buffered data.
    pub fn new() -> Self {
        Self::default()
    }

    /// Appends a chunk of bytes from the stream.
    ///
    /// Drain available frames between reads to limit the buffered data.
    pub fn push(&mut self, bytes: &[u8]) {
        if self.consumed > 0 && self.consumed >= self.buffer.len() - self.consumed {
            drop(self.buffer.drain(..self.consumed));
            self.consumed = 0;
        }
        self.buffer.extend_from_slice(bytes);
    }

    /// Removes the next complete frame, or returns `None` while awaiting bytes.
    ///
    /// # Errors
    ///
    /// Returns an error as soon as a complete header declares an oversized
    /// payload or unknown kind. The invalid frame remains at the front.
    #[expect(
        clippy::should_implement_trait,
        reason = "A fallible read with temporary absence differs from an iterator item"
    )]
    pub fn next(&mut self) -> Result<Option<Frame>, WireError> {
        let Some(pending) = self.buffer.get(self.consumed..) else {
            return Ok(None);
        };
        let Some((&[c0, c1, c2, c3, kind, n0, n1, n2, n3], rest)) =
            pending.split_first_chunk::<HEADER>()
        else {
            return Ok(None);
        };
        let len = u32::from_le_bytes([n0, n1, n2, n3]) as usize;
        if len > MAX_PAYLOAD {
            return Err(WireError::TooLarge { len });
        }
        let kind = Kind::try_from(kind)?;
        let Some(payload) = rest.get(..len) else {
            return Ok(None);
        };
        let frame = Frame {
            channel: u32::from_le_bytes([c0, c1, c2, c3]),
            kind,
            payload: payload.to_vec(),
        };
        self.consumed += HEADER + len;
        if self.consumed == self.buffer.len() {
            self.buffer.clear();
            self.consumed = 0;
        }
        Ok(Some(frame))
    }
}
