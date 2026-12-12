//! Subscribes to daemon snapshots and changes.

use std::sync::Mutex;
use std::time::Duration;

use krill_protocol::agent::{CHAT_SUBSCRIBE, ChatSubscribeParams, ChatSubscribeResult};
use krill_protocol::api::{self, Empty, Event, EventsSubscribeResult, TermId};
use krill_protocol::wire::MAX_PAYLOAD;

use crate::connection::{Channel, ChannelEvent, lock};
use crate::{Client, ClientError};

/// A subscription delivering a snapshot followed by lifecycle and status events.
///
/// Dropping the subscription closes its channel.
pub struct Events {
    lines: EventLines,
}

impl Events {
    /// Opens an event channel on a negotiated connection.
    ///
    /// # Errors
    /// Returns an error on RPC rejection, malformed response, or transport failure.
    pub fn subscribe(client: &Client) -> Result<Self, ClientError> {
        Ok(Self {
            lines: EventLines::events(client, None)?,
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
        Ok(serde_json::from_str(&self.lines.next_line()?)?)
    }
}

/// A subscription to the daemon's newline-delimited event or chat messages.
pub struct EventLines {
    channel: Channel,
    read: Mutex<ReadBuffer>,
}

#[derive(Default)]
struct ReadBuffer {
    chunk: Vec<u8>,
    offset: usize,
}

impl EventLines {
    /// Opens a daemon event subscription with an optional response deadline.
    ///
    /// # Errors
    /// Returns an error on RPC rejection, malformed response, or transport failure.
    pub fn events(client: &Client, timeout: Option<Duration>) -> Result<Self, ClientError> {
        let (_, channel): (EventsSubscribeResult, _) =
            client.open_inner(api::EVENTS_SUBSCRIBE, &Empty {}, timeout)?;
        Ok(Self::new(channel))
    }

    /// Opens a chat subscription, optionally resuming at a transcript cursor.
    ///
    /// # Errors
    /// Returns an error on RPC rejection, malformed response, or transport failure.
    pub fn chat(
        client: &Client,
        id: TermId,
        cursor: Option<u64>,
        timeout: Duration,
    ) -> Result<Self, ClientError> {
        let params = ChatSubscribeParams { id, cursor };
        let (_, channel): (ChatSubscribeResult, _) =
            client.open_inner(CHAT_SUBSCRIBE, &params, Some(timeout))?;
        Ok(Self::new(channel))
    }

    fn new(channel: Channel) -> Self {
        Self {
            channel,
            read: Mutex::default(),
        }
    }

    /// Returns the next complete message as UTF-8, without its terminating newline.
    ///
    /// # Errors
    /// Returns an error if the stream closes, the line is too large, or UTF-8 is invalid.
    pub fn next_line(&self) -> Result<String, ClientError> {
        let mut read = lock(&self.read);
        let mut line = Vec::new();
        loop {
            if read.offset == read.chunk.len() {
                self.refill(&mut read)?;
            }
            let pending = read
                .chunk
                .get(read.offset..)
                .ok_or_else(|| ClientError::Protocol("invalid event buffer offset".into()))?;
            let newline = pending.iter().position(|&byte| byte == b'\n');
            let len = newline.unwrap_or(pending.len());
            if line.len() + len > MAX_PAYLOAD {
                self.close();
                return Err(ClientError::Protocol(
                    "event exceeds the wire payload limit".into(),
                ));
            }
            let Some(bytes) = pending.get(..len) else {
                return Err(ClientError::Protocol("invalid event line length".into()));
            };
            line.extend_from_slice(bytes);
            let consumed = len + usize::from(newline.is_some());
            read.offset += consumed;
            self.channel.consume(consumed);
            if newline.is_some() {
                return String::from_utf8(line)
                    .map_err(|error| ClientError::Protocol(error.to_string()));
            }
        }
    }

    /// Detaches the channel and wakes a reader waiting for data.
    pub fn close(&self) {
        drop(self.channel.detach());
    }

    fn refill(&self, read: &mut ReadBuffer) -> Result<(), ClientError> {
        match self.channel.receive()? {
            ChannelEvent::Data(bytes) => {
                read.chunk = bytes;
                read.offset = 0;
                Ok(())
            }
            ChannelEvent::Closed(reason) => {
                let reason = reason.as_deref().unwrap_or("no reason supplied");
                Err(ClientError::Protocol(format!(
                    "event channel closed: {reason}"
                )))
            }
            ChannelEvent::Recovery(_) => Err(ClientError::Protocol(
                "unexpected terminal recovery on an event stream".into(),
            )),
        }
    }
}
