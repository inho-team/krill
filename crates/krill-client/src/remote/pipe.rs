use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use krill_protocol::wire::MAX_PENDING;

#[derive(Clone)]
pub(crate) struct Pipe {
    client: Arc<ClientEnd>,
}

struct ClientEnd {
    peer: Arc<Peer>,
}

impl Drop for ClientEnd {
    fn drop(&mut self) {
        self.peer.finish(None);
    }
}

#[derive(Default)]
pub(super) struct Peer {
    incoming: Direction,
    outgoing: Direction,
}

#[derive(Default)]
struct Direction {
    state: Mutex<Buffer>,
    changed: Condvar,
}

#[derive(Default)]
struct Buffer {
    bytes: VecDeque<u8>,
    closed: bool,
    failure: Option<String>,
    timeout: Option<Duration>,
}

impl Pipe {
    pub(super) fn pair() -> (Self, Arc<Peer>) {
        let peer = Arc::new(Peer::default());
        let client = Arc::new(ClientEnd {
            peer: Arc::clone(&peer),
        });
        (Self { client }, peer)
    }

    pub(crate) fn set_write_timeout(&self, timeout: Option<Duration>) -> io::Result<()> {
        if timeout == Some(Duration::ZERO) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        self.client.peer.outgoing.lock().timeout = timeout;
        Ok(())
    }

    pub(crate) fn shutdown(&self, how: Shutdown) {
        if matches!(how, Shutdown::Read | Shutdown::Both) {
            self.client.peer.incoming.close(None);
        }
        if matches!(how, Shutdown::Write | Shutdown::Both) {
            self.client.peer.outgoing.close(None);
        }
    }
}

impl Read for Pipe {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if buf.is_empty() {
            return Ok(0);
        }
        let direction = &self.client.peer.incoming;
        let mut state = direction
            .changed
            .wait_while(direction.lock(), |state| {
                state.bytes.is_empty() && !state.closed
            })
            .unwrap_or_else(PoisonError::into_inner);
        let count = state.bytes.read(buf)?;
        if count == 0
            && let Some(failure) = state.failure.take()
        {
            return Err(io::Error::other(failure));
        }
        Ok(count)
    }
}

impl Write for Pipe {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.is_empty() {
            return Ok(0);
        }
        let direction = &self.client.peer.outgoing;
        let mut state = direction.wait_to_write()?;
        if state.closed {
            return Err(io::Error::other("remote write pipe closed"));
        }
        let count = bytes.len().min(MAX_PENDING - state.bytes.len());
        state.bytes.extend(bytes.iter().take(count));
        Ok(count)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Peer {
    pub(super) fn active(&self) -> bool {
        !self.outgoing.lock().closed && !self.incoming.lock().closed
    }

    pub(super) fn take(&self, max: usize) -> Vec<u8> {
        let mut outgoing = self.outgoing.lock();
        let count = outgoing.bytes.len().min(max);
        let bytes = outgoing.bytes.drain(..count).collect();
        if count != 0 {
            self.outgoing.changed.notify_all();
        }
        bytes
    }

    pub(super) fn push(&self, bytes: Vec<u8>) -> io::Result<()> {
        let mut incoming = self.incoming.lock();
        if incoming.closed {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        if incoming.bytes.len() + bytes.len() > MAX_PENDING {
            return Err(io::Error::other("remote read pipe is full"));
        }
        incoming.bytes.extend(bytes);
        self.incoming.changed.notify_all();
        Ok(())
    }

    pub(super) fn finish(&self, failure: Option<String>) {
        self.incoming.close(failure);
        self.outgoing.close(None);
    }
}

impl Direction {
    fn lock(&self) -> MutexGuard<'_, Buffer> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn wait_to_write(&self) -> io::Result<MutexGuard<'_, Buffer>> {
        let state = self.lock();
        let full = |state: &mut Buffer| state.bytes.len() == MAX_PENDING && !state.closed;
        let Some(timeout) = state.timeout else {
            return Ok(self
                .changed
                .wait_while(state, full)
                .unwrap_or_else(PoisonError::into_inner));
        };
        let (mut state, _) = self
            .changed
            .wait_timeout_while(state, timeout, full)
            .unwrap_or_else(PoisonError::into_inner);
        if full(&mut state) {
            return Err(io::ErrorKind::TimedOut.into());
        }
        Ok(state)
    }

    fn close(&self, failure: Option<String>) {
        let mut state = self.lock();
        if !state.closed {
            state.closed = true;
            state.failure = failure;
            self.changed.notify_all();
        }
    }
}
