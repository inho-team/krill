// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/attach.rs, Apache-2.0.
//! Bidirectional terminal streams.

use std::time::Duration;

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_protocol::api::{self, AttachParams, AttachResult, SendParams, TermId, ViewerRole};
use krill_protocol::wire::{Kind, MAX_PAYLOAD, RECOVERY_BYTES};

use crate::connection::{Channel, ChannelEvent};
use crate::{Client, ClientError};

/// Terminal output or notification that the stream has ended.
#[derive(Debug, Eq, PartialEq)]
pub enum StreamEvent {
    /// Bytes of replayed or live terminal output.
    Output(Vec<u8>),
    /// The daemon closed the terminal stream.
    Closed {
        /// Reason reported by the daemon, such as `eof` or `lagged`.
        reason: Option<String>,
    },
}

/// An output batch or a replacement replay on a manually credited attachment.
pub enum TerminalEvent {
    /// Ordinary terminal data or bytes of the current replay.
    Output(Vec<u8>),
    /// Clear the terminal before parsing this many replay bytes.
    Recovery {
        /// Length of the replay following this marker.
        replay_bytes: u64,
        /// Absolute offset of the live output following the replay.
        live_start: u64,
    },
    /// The channel closed with an optional daemon reason.
    Closed(Option<String>),
}

fn desktop(id: TermId, cols: u16, rows: u16) -> AttachParams {
    AttachParams {
        id,
        cols,
        rows,
        resume: None,
        role: ViewerRole::Desktop,
        recover: false,
    }
}

/// An attached terminal delivering replayed output followed by live output.
///
/// The attachment keeps its connection alive and detaches when dropped.
pub struct Stream {
    terminal: TermId,
    attachment: AttachResult,
    channel: Channel,
}

impl Stream {
    /// Attaches to a terminal with the requested geometry.
    ///
    /// # Errors
    /// Returns [`ClientError::Unavailable`] when the terminal may be ready
    /// on a later attempt, or another error on RPC or transport failure.
    pub fn open(client: &Client, id: TermId, cols: u16, rows: u16) -> Result<Self, ClientError> {
        Self::open_with(client, &desktop(id, cols, rows), None)
    }

    /// Opens an attachment with a time limit for the daemon's response.
    ///
    /// The daemon may still process a request whose response arrives too late.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::open`] or [`ClientError::Timeout`].
    pub fn open_with_timeout(
        client: &Client,
        id: TermId,
        cols: u16,
        rows: u16,
        timeout: Duration,
    ) -> Result<Self, ClientError> {
        Self::open_with(client, &desktop(id, cols, rows), Some(timeout))
    }

    /// Attaches with every attach parameter, such as a resume offset or a phone role.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::open_with_timeout`].
    pub fn open_with(
        client: &Client,
        params: &AttachParams,
        timeout: Option<Duration>,
    ) -> Result<Self, ClientError> {
        let (attachment, channel) = client.open_inner(api::ATTACH, params, timeout)?;
        Ok(Self {
            terminal: params.id,
            attachment,
            channel,
        })
    }

    /// Returns the channel and the offset and truncation flag of the initial replay.
    pub fn attachment(&self) -> &AttachResult {
        &self.attachment
    }

    /// Waits for terminal output or the channel's close notification.
    ///
    /// Credit is returned as output is consumed. Further reads after a close
    /// notification repeat that notification.
    ///
    /// # Errors
    /// Returns an error if the daemon disconnects or a received frame is invalid.
    pub fn read(&self) -> Result<StreamEvent, ClientError> {
        match self.read_uncredited()? {
            TerminalEvent::Output(bytes) => {
                self.consume_output(bytes.len());
                Ok(StreamEvent::Output(bytes))
            }
            TerminalEvent::Closed(reason) => Ok(StreamEvent::Closed { reason }),
            TerminalEvent::Recovery { .. } => Err(ClientError::Protocol(
                "terminal recovery requires a manual output consumer".into(),
            )),
        }
    }

    /// Receives an event without acknowledging its bytes.
    ///
    /// # Errors
    /// Returns an error if the daemon disconnects or sends an invalid frame.
    pub fn read_uncredited(&self) -> Result<TerminalEvent, ClientError> {
        match self.channel.receive()? {
            ChannelEvent::Data(bytes) => Ok(TerminalEvent::Output(bytes)),
            ChannelEvent::Closed(reason) => Ok(TerminalEvent::Closed(reason)),
            ChannelEvent::Recovery(payload) => {
                let (replay_bytes, live_start) = payload
                    .split_first_chunk::<8>()
                    .and_then(|(a, rest)| Some((a, <&[u8; 8]>::try_from(rest).ok()?)))
                    .ok_or_else(|| ClientError::Protocol("invalid terminal recovery".into()))?;
                self.channel.consume(RECOVERY_BYTES);
                Ok(TerminalEvent::Recovery {
                    replay_bytes: u64::from_le_bytes(*replay_bytes),
                    live_start: u64::from_le_bytes(*live_start),
                })
            }
        }
    }

    /// Returns output credit for bytes that the consumer has parsed.
    pub fn consume_output(&self, bytes: usize) {
        self.channel.consume(bytes);
    }

    /// Sends bytes to the terminal as input.
    ///
    /// # Errors
    /// Returns an error if the queue is full, the PTY write fails or closes,
    /// the result is unknown, or the payload exceeds the frame limit.
    pub fn write_input(&self, bytes: &[u8]) -> Result<(), ClientError> {
        if bytes.len() > (MAX_PAYLOAD - 256) / 4 * 3 {
            return Err(ClientError::Protocol(
                "terminal input exceeds the frame limit".into(),
            ));
        }
        self.channel.send_terminal(
            &SendParams {
                id: self.terminal,
                bytes_b64: STANDARD.encode(bytes),
            },
            Duration::from_secs(5),
        )
    }

    /// Sets the terminal geometry.
    ///
    /// # Errors
    /// Returns an error if the channel is closed or the daemon disconnects.
    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), ClientError> {
        let [col_lo, col_hi] = cols.to_le_bytes();
        let [row_lo, row_hi] = rows.to_le_bytes();
        self.channel
            .send(Kind::Resize, vec![col_lo, col_hi, row_lo, row_hi])
    }

    /// Closes this attachment, leaving its terminal and other channels running.
    ///
    /// A blocked read wakes with a close notification.
    ///
    /// # Errors
    /// Returns a transport error if the close frame cannot be sent.
    pub fn detach(&self) -> Result<(), ClientError> {
        self.channel.detach()
    }
}
