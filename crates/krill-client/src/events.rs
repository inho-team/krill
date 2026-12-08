//! Subscribes to daemon snapshots and changes.

use krill_protocol::api::{self, Empty, Event, EventsSubscribeResult};
use krill_protocol::wire::MAX_PAYLOAD;

use crate::connection::{Channel, ChannelEvent};
use crate::{Client, ClientError};

/// A subscription delivering a snapshot followed by lifecycle and status events.
///
/// Dropping the subscription closes its channel.
pub struct Events {
    channel: Channel,
    chunk: Vec<u8>,
    offset: usize,
}

impl Events {
    /// Opens an event channel on a negotiated connection.
    ///
    /// # Errors
    /// Returns an error on RPC rejection, malformed response, or transport failure.
    pub fn subscribe(client: &Client) -> Result<Self, ClientError> {
        let (_, channel): (EventsSubscribeResult, _) =
            client.open(api::EVENTS_SUBSCRIBE, &Empty {})?;
        Ok(Self {
            channel,
            chunk: Vec::new(),
            offset: 0,
        })
    }

    /// Waits for and decodes the next newline-delimited event.
    ///
    /// # Errors
    /// Returns an error if the channel or connection closes, or the daemon
    /// sends a malformed event or an event larger than the wire payload limit.
    #[expect(
        clippy::should_implement_trait,
        reason = "A closed event channel is a fallible read"
    )]
    pub fn next(&mut self) -> Result<Event, ClientError> {
        let mut line = Vec::new();
        loop {
            if self.offset == self.chunk.len() {
                self.refill()?;
            }
            let pending = self
                .chunk
                .get(self.offset..)
                .ok_or_else(|| ClientError::Protocol("invalid event buffer offset".into()))?;
            let newline = pending.iter().position(|&byte| byte == b'\n');
            let len = newline.unwrap_or(pending.len());
            if line.len() + len > MAX_PAYLOAD {
                drop(self.channel.detach());
                return Err(ClientError::Protocol(
                    "event exceeds the wire payload limit".into(),
                ));
            }
            let Some(bytes) = pending.get(..len) else {
                return Err(ClientError::Protocol("invalid event line length".into()));
            };
            line.extend_from_slice(bytes);
            let consumed = len + usize::from(newline.is_some());
            self.offset += consumed;
            self.channel.consume(consumed);
            if newline.is_some() {
                return Ok(serde_json::from_slice(&line)?);
            }
        }
    }

    fn refill(&mut self) -> Result<(), ClientError> {
        match self.channel.receive()? {
            ChannelEvent::Data(bytes) => {
                self.chunk = bytes;
                self.offset = 0;
                Ok(())
            }
            ChannelEvent::Closed(reason) => {
                let reason = reason.as_deref().unwrap_or("no reason supplied");
                Err(ClientError::Protocol(format!(
                    "event channel closed: {reason}"
                )))
            }
        }
    }
}
