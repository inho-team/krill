// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/holder_proto.rs, Apache-2.0.
//! Messages exchanged by the core and the process that owns its terminals.
//!
//! Each frame begins with a kind byte, a little-endian terminal ID (`u32`),
//! and a little-endian payload length (`u32`). Connection-wide messages use
//! terminal ID zero. Control data is JSON, while input and status bytes are
//! raw. Tail and output carry a little-endian `u64` offset before the raw bytes.
//! Release, goodbye, and drain have empty payloads.

use std::error::Error;
use std::fmt::{self, Display, Formatter};
use std::path::PathBuf;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use crate::wire::{HEADER, MAX_PAYLOAD, WireError as FrameError};

/// Holder protocol version announced during the handshake.
pub const VERSION: u32 = 1;

/// A core requesting ownership of the holder connection.
#[derive(Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct CoreHello {
    /// Holder protocol version supported by the core.
    pub version: u32,
    /// Build identifier of the core binary.
    pub build_id: String,
    /// Generation of the connecting core.
    pub generation: u64,
}

/// A holder's identity and terminal inventory at handshake time.
#[derive(Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HolderWelcome {
    /// Holder protocol version supported by the holder.
    pub version: u32,
    /// Build identifier of the holder binary.
    pub build_id: String,
    /// Process ID of the holder.
    pub pid: u32,
    /// Whether the holder refuses new spawn requests.
    pub draining: bool,
    /// The holder supports confirmed input requests and their final results.
    #[serde(default)]
    pub input_receipts: bool,
    /// Terminals retained by the holder.
    pub terms: Vec<HeldTerm>,
}

/// A terminal retained by the holder.
#[derive(Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HeldTerm {
    /// Terminal identifier.
    pub term: u32,
    /// Process ID of the program started for this terminal.
    pub pid: u32,
    /// Current width in columns.
    pub cols: u16,
    /// Current height in rows.
    pub rows: u16,
    /// Stream offset of the first byte in the replay tail.
    pub offset: u64,
    /// Whether the program has exited.
    pub exited: bool,
}

/// A request to start a program in a new terminal.
#[derive(Debug, Eq, PartialEq)]
pub struct SpawnReq {
    /// Identifier assigned to the new terminal.
    pub term: u32,
    /// Executable followed by its arguments.
    pub argv: Vec<String>,
    /// Working directory of the program.
    pub cwd: PathBuf,
    /// Environment variable names and values.
    pub env: Vec<(String, String)>,
    /// Initial width in columns.
    pub cols: u16,
    /// Initial height in rows.
    pub rows: u16,
}

/// Final result of a single confirmed input, with no implicit replay.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum InputResult {
    /// All input was accepted by the PTY.
    Accepted,
    /// The bounded input queue refused the entire request.
    QueueFull,
    /// The input closed before any bytes could be written.
    Closed,
    /// The input did not complete, possibly after a partial write.
    WriteFailed {
        /// The prefix already written to the PTY.
        written: usize,
    },
}

/// One message sent over the holder connection.
#[derive(Debug, Eq, PartialEq)]
pub enum Msg {
    /// Request ownership of the holder connection.
    Hello(CoreHello),
    /// Start a program in a new terminal.
    Spawn(SpawnReq),
    /// Write raw input to a terminal.
    Input {
        /// Destination terminal identifier.
        term: u32,
        /// Bytes to write to the terminal.
        bytes: Vec<u8>,
    },
    /// Writes input with a receipt addressed to the active core connection.
    ConfirmInput {
        /// Destination terminal identifier.
        term: u32,
        /// Core-local receipt identifier.
        request: u64,
        /// Bytes to write to the terminal.
        bytes: Vec<u8>,
    },
    /// Reports the final result of a confirmed input.
    InputReceipt {
        /// Core-local receipt identifier.
        request: u64,
        /// Result of the write.
        result: InputResult,
    },
    /// Change the terminal size.
    Resize {
        /// Destination terminal identifier.
        term: u32,
        /// New width in columns.
        cols: u16,
        /// New height in rows.
        rows: u16,
    },
    /// Send a signal to a terminal's program.
    Signal {
        /// Destination terminal identifier.
        term: u32,
        /// Signal number.
        signal: i32,
    },
    /// Release a terminal from the holder.
    Release {
        /// Terminal identifier to release.
        term: u32,
    },
    /// Announce that the sender is closing the connection.
    Goodbye,
    /// Refuse future spawn requests and retain existing terminals.
    Drain,
    /// Update the number of viewers attached to a terminal.
    Viewers {
        /// Destination terminal identifier.
        term: u32,
        /// Number of viewers currently attached.
        count: u32,
    },
    /// Acknowledge a handshake and advertise retained terminals.
    Welcome(HolderWelcome),
    /// Replay the retained tail of a terminal's output.
    Tail {
        /// Source terminal identifier.
        term: u32,
        /// Stream offset of the first replayed byte.
        offset: u64,
        /// Raw replay bytes.
        bytes: Vec<u8>,
    },
    /// Forward newly read terminal output.
    Output {
        /// Source terminal identifier.
        term: u32,
        /// Stream offset of the first byte in the chunk.
        offset: u64,
        /// Raw output bytes.
        bytes: Vec<u8>,
    },
    /// Confirm that a program was started.
    Spawned {
        /// Identifier of the new terminal.
        term: u32,
        /// Process ID of the new program.
        pid: u32,
    },
    /// Report that a spawn request failed.
    SpawnFailed {
        /// Requested terminal identifier.
        term: u32,
        /// Description of the failure.
        error: String,
    },
    /// Report the exit status of a terminal's program.
    Exited {
        /// Source terminal identifier.
        term: u32,
        /// Exit code, when the program exited normally.
        code: Option<i32>,
        /// Terminating signal, when the program was killed by a signal.
        signal: Option<i32>,
    },
    /// Report the raw body of an OSC 7501 status message.
    Status {
        /// Source terminal identifier.
        term: u32,
        /// Report bytes without the OSC prefix and terminator.
        report: Vec<u8>,
    },
}

/// A holder frame or its payload could not be encoded or decoded.
#[derive(Debug)]
pub enum WireError {
    /// A frame has an unknown kind or exceeds the payload limit.
    Frame(FrameError),
    /// A control payload could not be encoded or decoded as JSON.
    Json(serde_json::Error),
    /// A binary payload has an invalid length for its kind.
    InvalidPayload {
        /// Message kind from the header.
        kind: u8,
        /// Payload length in bytes.
        len: usize,
    },
}

impl Display for WireError {
    fn fmt(&self, formatter: &mut Formatter<'_>) -> fmt::Result {
        match self {
            Self::Frame(error) => Display::fmt(error, formatter),
            Self::Json(error) => write!(formatter, "invalid holder JSON payload: {error}"),
            Self::InvalidPayload { kind, len } => {
                write!(
                    formatter,
                    "invalid payload of {len} bytes for holder kind {kind}"
                )
            }
        }
    }
}

impl Error for WireError {
    fn source(&self) -> Option<&(dyn Error + 'static)> {
        match self {
            Self::Frame(error) => Some(error),
            Self::Json(error) => Some(error),
            Self::InvalidPayload { .. } => None,
        }
    }
}

#[derive(Clone, Copy)]
#[repr(u8)]
enum Kind {
    Hello = 1,
    Spawn = 2,
    Input = 3,
    Resize = 4,
    Signal = 5,
    Release = 6,
    Goodbye = 7,
    Drain = 9,
    Viewers = 10,
    ConfirmInput = 11,
    Welcome = 101,
    Tail = 102,
    Output = 103,
    Spawned = 104,
    SpawnFailed = 105,
    Exited = 106,
    Status = 107,
    InputReceipt = 108,
}

impl TryFrom<u8> for Kind {
    type Error = WireError;

    fn try_from(byte: u8) -> Result<Self, Self::Error> {
        match byte {
            1 => Ok(Self::Hello),
            2 => Ok(Self::Spawn),
            3 => Ok(Self::Input),
            4 => Ok(Self::Resize),
            5 => Ok(Self::Signal),
            6 => Ok(Self::Release),
            7 => Ok(Self::Goodbye),
            9 => Ok(Self::Drain),
            10 => Ok(Self::Viewers),
            11 => Ok(Self::ConfirmInput),
            101 => Ok(Self::Welcome),
            102 => Ok(Self::Tail),
            103 => Ok(Self::Output),
            104 => Ok(Self::Spawned),
            105 => Ok(Self::SpawnFailed),
            106 => Ok(Self::Exited),
            107 => Ok(Self::Status),
            108 => Ok(Self::InputReceipt),
            _ => Err(WireError::Frame(FrameError::UnknownKind(byte))),
        }
    }
}

#[derive(Deserialize, Serialize)]
struct SpawnPayload<Argv, Cwd, Env> {
    argv: Argv,
    cwd: Cwd,
    env: Env,
    cols: u16,
    rows: u16,
}

#[derive(Deserialize, Serialize)]
struct Size {
    cols: u16,
    rows: u16,
}

#[derive(Deserialize, Serialize)]
struct Signal {
    signal: i32,
}

#[derive(Deserialize, Serialize)]
struct Receipt {
    request: u64,
    result: InputResult,
}

#[derive(Deserialize, Serialize)]
struct Viewers {
    count: u32,
}

#[derive(Deserialize, Serialize)]
struct Spawned {
    pid: u32,
}

#[derive(Deserialize, Serialize)]
struct SpawnFailed<T> {
    error: T,
}

#[derive(Deserialize, Serialize)]
struct Exit {
    code: Option<i32>,
    signal: Option<i32>,
}

/// Encodes one holder message with a little-endian terminal ID and length.
///
/// # Errors
///
/// Returns an error if JSON serialization fails or the payload exceeds 16 MiB.
pub fn encode(msg: &Msg) -> Result<Vec<u8>, WireError> {
    match msg {
        Msg::Hello(hello) => encode_json(Kind::Hello, 0, hello),
        Msg::Spawn(req) => encode_json(
            Kind::Spawn,
            req.term,
            &SpawnPayload {
                argv: &req.argv,
                cwd: &req.cwd,
                env: &req.env,
                cols: req.cols,
                rows: req.rows,
            },
        ),
        Msg::Input { term, bytes } => encode_frame(Kind::Input, *term, &[], bytes),
        Msg::ConfirmInput {
            term,
            request,
            bytes,
        } => encode_frame(Kind::ConfirmInput, *term, &request.to_le_bytes(), bytes),
        Msg::InputReceipt { request, result } => encode_json(
            Kind::InputReceipt,
            0,
            &Receipt {
                request: *request,
                result: *result,
            },
        ),
        Msg::Resize { term, cols, rows } => encode_json(
            Kind::Resize,
            *term,
            &Size {
                cols: *cols,
                rows: *rows,
            },
        ),
        Msg::Signal { term, signal } => {
            encode_json(Kind::Signal, *term, &Signal { signal: *signal })
        }
        Msg::Release { term } => encode_frame(Kind::Release, *term, &[], &[]),
        Msg::Goodbye => encode_frame(Kind::Goodbye, 0, &[], &[]),
        Msg::Drain => encode_frame(Kind::Drain, 0, &[], &[]),
        Msg::Viewers { term, count } => {
            encode_json(Kind::Viewers, *term, &Viewers { count: *count })
        }
        Msg::Welcome(welcome) => encode_json(Kind::Welcome, 0, welcome),
        Msg::Tail {
            term,
            offset,
            bytes,
        } => encode_frame(Kind::Tail, *term, &offset.to_le_bytes(), bytes),
        Msg::Output {
            term,
            offset,
            bytes,
        } => encode_frame(Kind::Output, *term, &offset.to_le_bytes(), bytes),
        Msg::Spawned { term, pid } => encode_json(Kind::Spawned, *term, &Spawned { pid: *pid }),
        Msg::SpawnFailed { term, error } => {
            encode_json(Kind::SpawnFailed, *term, &SpawnFailed { error })
        }
        Msg::Exited { term, code, signal } => encode_json(
            Kind::Exited,
            *term,
            &Exit {
                code: *code,
                signal: *signal,
            },
        ),
        Msg::Status { term, report } => encode_frame(Kind::Status, *term, &[], report),
    }
}

fn encode_json(kind: Kind, term: u32, value: &impl Serialize) -> Result<Vec<u8>, WireError> {
    let payload = serde_json::to_vec(value).map_err(WireError::Json)?;
    encode_frame(kind, term, &[], &payload)
}

fn encode_frame(
    kind: Kind,
    term: u32,
    prefix: &[u8],
    payload: &[u8],
) -> Result<Vec<u8>, WireError> {
    let len = prefix.len() + payload.len();
    let too_large = || WireError::Frame(FrameError::TooLarge { len });
    if len > MAX_PAYLOAD {
        return Err(too_large());
    }
    let wire_len = u32::try_from(len).map_err(|_| too_large())?;
    let mut bytes = Vec::with_capacity(HEADER + len);
    bytes.push(kind as u8);
    bytes.extend_from_slice(&term.to_le_bytes());
    bytes.extend_from_slice(&wire_len.to_le_bytes());
    bytes.extend_from_slice(prefix);
    bytes.extend_from_slice(payload);
    Ok(bytes)
}

/// Reads holder messages from successive chunks of a byte stream.
#[derive(Default)]
pub struct Reader {
    buffer: Vec<u8>,
    consumed: usize,
}

impl Reader {
    /// Creates a reader with no buffered data.
    pub fn new() -> Self {
        Self::default()
    }

    /// Appends bytes from the stream.
    ///
    /// Drain available messages between reads to limit the buffered data.
    pub fn push(&mut self, bytes: &[u8]) {
        if self.consumed > 0 && self.consumed >= self.buffer.len() - self.consumed {
            drop(self.buffer.drain(..self.consumed));
            self.consumed = 0;
        }
        self.buffer.extend_from_slice(bytes);
    }

    /// Removes the next complete message or returns `None` while awaiting bytes.
    ///
    /// # Errors
    ///
    /// Returns an error for an unknown kind, an oversized frame, or a malformed
    /// payload. The invalid frame remains at the front.
    #[expect(
        clippy::should_implement_trait,
        reason = "A fallible read with temporary absence differs from an iterator item"
    )]
    pub fn next(&mut self) -> Result<Option<Msg>, WireError> {
        let Some(pending) = self.buffer.get(self.consumed..) else {
            return Ok(None);
        };
        let Some((&[kind, t0, t1, t2, t3, n0, n1, n2, n3], rest)) =
            pending.split_first_chunk::<HEADER>()
        else {
            return Ok(None);
        };
        let len = u32::from_le_bytes([n0, n1, n2, n3]) as usize;
        if len > MAX_PAYLOAD {
            return Err(WireError::Frame(FrameError::TooLarge { len }));
        }
        let kind = Kind::try_from(kind)?;
        let Some(payload) = rest.get(..len) else {
            return Ok(None);
        };
        let msg = decode(kind, u32::from_le_bytes([t0, t1, t2, t3]), payload)?;
        self.consumed += HEADER + len;
        if self.consumed == self.buffer.len() {
            self.buffer.clear();
            self.consumed = 0;
        }
        Ok(Some(msg))
    }
}

fn decode(kind: Kind, term: u32, payload: &[u8]) -> Result<Msg, WireError> {
    match kind {
        Kind::Hello => decode_json(payload).map(Msg::Hello),
        Kind::Spawn => {
            let SpawnPayload {
                argv,
                cwd,
                env,
                cols,
                rows,
            } = decode_json(payload)?;
            Ok(Msg::Spawn(SpawnReq {
                term,
                argv,
                cwd,
                env,
                cols,
                rows,
            }))
        }
        Kind::Input => Ok(Msg::Input {
            term,
            bytes: payload.to_vec(),
        }),
        Kind::ConfirmInput => {
            let (request, bytes) = payload
                .split_first_chunk::<8>()
                .ok_or_else(|| invalid_payload(kind, payload))?;
            Ok(Msg::ConfirmInput {
                term,
                request: u64::from_le_bytes(*request),
                bytes: bytes.to_vec(),
            })
        }
        Kind::InputReceipt => {
            let Receipt { request, result } = decode_json(payload)?;
            Ok(Msg::InputReceipt { request, result })
        }
        Kind::Resize => {
            let Size { cols, rows } = decode_json(payload)?;
            Ok(Msg::Resize { term, cols, rows })
        }
        Kind::Signal => {
            let Signal { signal } = decode_json(payload)?;
            Ok(Msg::Signal { term, signal })
        }
        Kind::Release if payload.is_empty() => Ok(Msg::Release { term }),
        Kind::Goodbye if payload.is_empty() => Ok(Msg::Goodbye),
        Kind::Drain if payload.is_empty() => Ok(Msg::Drain),
        Kind::Release | Kind::Goodbye | Kind::Drain => Err(invalid_payload(kind, payload)),
        Kind::Viewers => {
            let Viewers { count } = decode_json(payload)?;
            Ok(Msg::Viewers { term, count })
        }
        Kind::Welcome => decode_json(payload).map(Msg::Welcome),
        Kind::Tail | Kind::Output => decode_terminal_output(kind, term, payload),
        Kind::Spawned => {
            let Spawned { pid } = decode_json(payload)?;
            Ok(Msg::Spawned { term, pid })
        }
        Kind::SpawnFailed => {
            let SpawnFailed { error } = decode_json(payload)?;
            Ok(Msg::SpawnFailed { term, error })
        }
        Kind::Exited => {
            let Exit { code, signal } = decode_json(payload)?;
            Ok(Msg::Exited { term, code, signal })
        }
        Kind::Status => Ok(Msg::Status {
            term,
            report: payload.to_vec(),
        }),
    }
}

fn decode_json<T: DeserializeOwned>(payload: &[u8]) -> Result<T, WireError> {
    serde_json::from_slice(payload).map_err(WireError::Json)
}

fn invalid_payload(kind: Kind, payload: &[u8]) -> WireError {
    WireError::InvalidPayload {
        kind: kind as u8,
        len: payload.len(),
    }
}

fn decode_terminal_output(kind: Kind, term: u32, payload: &[u8]) -> Result<Msg, WireError> {
    let Some((&offset, bytes)) = payload.split_first_chunk::<8>() else {
        return Err(invalid_payload(kind, payload));
    };
    let offset = u64::from_le_bytes(offset);
    let bytes = bytes.to_vec();
    if matches!(kind, Kind::Tail) {
        Ok(Msg::Tail {
            term,
            offset,
            bytes,
        })
    } else {
        Ok(Msg::Output {
            term,
            offset,
            bytes,
        })
    }
}
