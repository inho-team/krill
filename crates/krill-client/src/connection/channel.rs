use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::Receiver;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use krill_protocol::api::{self, SendParams};
use krill_protocol::wire::{Frame, Kind, WINDOW};
use serde::Deserialize;

use super::{Connection, Inbox, lock};
use crate::ClientError;

const CREDIT_BATCH: usize = WINDOW / 4;

pub(crate) struct Channel {
    connection: Arc<Connection>,
    id: u32,
    input: Mutex<Input>,
    consumed: Mutex<usize>,
    detached: AtomicBool,
}

struct Input {
    frames: Receiver<Frame>,
    closed: Option<Close>,
}

#[derive(Deserialize)]
struct Close {
    reason: Option<String>,
}

pub(crate) enum ChannelEvent {
    Data(Vec<u8>),
    Recovery(Vec<u8>),
    Closed(Option<String>),
}

impl Channel {
    pub(crate) fn new(connection: Arc<Connection>, inbox: Inbox) -> Self {
        Self {
            connection,
            id: inbox.id,
            input: Mutex::new(Input {
                frames: inbox.frames,
                closed: None,
            }),
            consumed: Mutex::new(0),
            detached: AtomicBool::new(false),
        }
    }

    pub(crate) fn receive(&self) -> Result<ChannelEvent, ClientError> {
        let mut input = lock(&self.input);
        if let Some(close) = &input.closed {
            return Ok(ChannelEvent::Closed(close.reason.clone()));
        }
        if self.detached.load(Ordering::Acquire) {
            return Ok(ChannelEvent::Closed(None));
        }
        let frame = input.frames.recv();
        if self.detached.load(Ordering::Acquire) {
            return Ok(ChannelEvent::Closed(None));
        }
        let frame = frame.map_err(|_| self.connection.disconnected())?;
        match frame.kind {
            Kind::Data => Ok(ChannelEvent::Data(frame.payload)),
            Kind::Recovery => Ok(ChannelEvent::Recovery(frame.payload)),
            Kind::Close => {
                let close = if frame.payload.is_empty() {
                    Close { reason: None }
                } else {
                    serde_json::from_slice::<Close>(&frame.payload)?
                };
                let reason = close.reason.clone();
                input.closed = Some(close);
                Ok(ChannelEvent::Closed(reason))
            }
            _ => Err(ClientError::Protocol("unexpected stream frame".into())),
        }
    }

    pub(crate) fn consume(&self, bytes: usize) {
        let grant = {
            let mut consumed = lock(&self.consumed);
            *consumed += bytes;
            if *consumed < CREDIT_BATCH {
                return;
            }
            std::mem::take(&mut *consumed)
        };
        let Ok(encoded) = u32::try_from(grant) else {
            return;
        };
        {
            let mut routes = lock(&self.connection.routes);
            let Some(route) = routes.channels.get_mut(&self.id) else {
                return;
            };
            route.credit += grant;
        }
        // A failed write closes the connection. Deliver the data already read
        // and report the transport failure on the subsequent receive.
        drop(
            self.connection
                .send(self.id, Kind::Credit, encoded.to_le_bytes().to_vec()),
        );
    }

    pub(crate) fn send(&self, kind: Kind, payload: Vec<u8>) -> Result<(), ClientError> {
        self.check_open()?;
        self.connection.send(self.id, kind, payload)
    }

    pub(crate) fn send_terminal(
        &self,
        params: &SendParams,
        timeout: Duration,
    ) -> Result<(), ClientError> {
        self.check_open()?;
        self.connection
            .call(api::SEND_CONFIRMED, params, Some(timeout), false)
            .map(|_| ())
    }

    fn check_open(&self) -> Result<(), ClientError> {
        let routes = lock(&self.connection.routes);
        routes.check()?;
        if !routes.channels.contains_key(&self.id) {
            return Err(ClientError::Protocol("stream channel is closed".into()));
        }
        Ok(())
    }

    pub(crate) fn detach(&self) -> Result<(), ClientError> {
        if self.detached.swap(true, Ordering::AcqRel) {
            return Ok(());
        }
        let active = {
            let mut routes = lock(&self.connection.routes);
            routes.check()?;
            routes.channels.remove(&self.id).is_some()
        };
        if active {
            self.connection.send(self.id, Kind::Close, Vec::new())?;
        }
        Ok(())
    }
}

impl Drop for Channel {
    fn drop(&mut self) {
        drop(self.detach());
    }
}
