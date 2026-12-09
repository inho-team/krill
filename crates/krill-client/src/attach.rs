// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/attach.rs, Apache-2.0.
//! Bidirectional terminal streams.

use std::time::Duration;

use krill_protocol::api::{self, AttachParams, AttachResult, TermId, ViewerRole};
use krill_protocol::wire::{Kind, MAX_PAYLOAD};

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

fn desktop(id: TermId, cols: u16, rows: u16) -> AttachParams {
    AttachParams {
        id,
        cols,
        rows,
        resume: None,
        role: ViewerRole::Desktop,
    }
}

/// An attached terminal delivering replayed output followed by live output.
///
/// The attachment keeps its connection alive and detaches when dropped.
pub struct Stream {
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
        match self.channel.receive()? {
            ChannelEvent::Data(bytes) => {
                self.channel.consume(bytes.len());
                Ok(StreamEvent::Output(bytes))
            }
            ChannelEvent::Closed(reason) => Ok(StreamEvent::Closed { reason }),
        }
    }

    /// Sends bytes to the terminal as input.
    ///
    /// # Errors
    /// Returns an error if the channel is closed, the daemon disconnects, or
    /// the payload exceeds the frame limit.
    pub fn write_input(&self, bytes: &[u8]) -> Result<(), ClientError> {
        if bytes.len() > MAX_PAYLOAD {
            return Err(ClientError::Protocol(
                "terminal input exceeds the frame limit".into(),
            ));
        }
        self.channel.send(Kind::Data, bytes.to_vec())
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
