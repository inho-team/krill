use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::net::Shutdown;
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;

use krill_protocol::remote::MAX_PLAINTEXT;
use krill_protocol::wire::MAX_PENDING;
use mio::Waker;

const RESUME_RECEIVE_AT: usize = MAX_PENDING - MAX_PLAINTEXT;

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

pub(super) struct Peer {
    incoming: Direction,
    outgoing: Direction,
    wake: Waker,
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
    pub(super) fn pair(wake: Waker) -> (Self, Arc<Peer>) {
        let peer = Arc::new(Peer {
            incoming: Direction::default(),
            outgoing: Direction::default(),
            wake,
        });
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
        self.client.peer.notify();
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
        let paused = state.bytes.len() > RESUME_RECEIVE_AT;
        let count = state.bytes.read(buf)?;
        if count != 0 {
            direction.changed.notify_all();
        }
        if paused && state.bytes.len() <= RESUME_RECEIVE_AT {
            self.client.peer.notify();
        }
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
        let was_empty = state.bytes.is_empty();
        state.bytes.extend(bytes.iter().take(count));
        drop(state);
        if was_empty {
            self.client.peer.notify();
        }
        Ok(count)
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

impl Peer {
    fn notify(&self) {
        drop(self.wake.wake());
    }

    pub(super) fn can_receive(&self) -> bool {
        self.incoming.lock().bytes.len() <= RESUME_RECEIVE_AT
    }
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
        if bytes.len() > MAX_PENDING {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let mut incoming = self
            .incoming
            .changed
            .wait_while(self.incoming.lock(), |state| {
                !state.closed && state.bytes.len() + bytes.len() > MAX_PENDING
            })
            .unwrap_or_else(PoisonError::into_inner);
        if incoming.closed {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        incoming.bytes.extend(bytes);
        self.incoming.changed.notify_all();
        Ok(())
    }

    pub(super) fn finish(&self, failure: Option<String>) {
        self.incoming.close(failure);
        self.outgoing.close(None);
        self.notify();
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

#[cfg(test)]
mod tests {
    use super::{MAX_PENDING, Pipe};
    use mio::{Poll, Token, Waker};
    use std::io::Read;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    #[test]
    fn slow_consumer_receives_all_bytes_without_disconnect() {
        let poll = Poll::new().unwrap();
        let (mut pipe, peer) = Pipe::pair(Waker::new(poll.registry(), Token(0)).unwrap());
        let (full, filled) = mpsc::channel();
        let (sent, completed) = mpsc::channel();
        let writer = thread::spawn(move || {
            peer.push(vec![1; MAX_PENDING]).unwrap();
            full.send(()).unwrap();
            sent.send(peer.push(vec![2; 2])).unwrap();
        });
        filled.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(matches!(
            completed.recv_timeout(Duration::from_millis(40)),
            Err(mpsc::RecvTimeoutError::Timeout)
        ));
        let mut first = vec![0; MAX_PENDING];
        pipe.read_exact(&mut first).unwrap();
        assert!(first.iter().all(|&value| value == 1));
        completed
            .recv_timeout(Duration::from_secs(2))
            .unwrap()
            .unwrap();
        let mut last = [0; 2];
        pipe.read_exact(&mut last).unwrap();
        assert_eq!(last, [2; 2]);
        writer.join().unwrap();
    }
}
