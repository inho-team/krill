use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;

use krill_protocol::remote::SecureChannel;
use krill_protocol::wire::MAX_PENDING;
use rustix::event::{PollFd, PollFlags, poll};
use rustix::io::Errno;
use tungstenite::{Error, Message, WebSocket};

use super::session::Transport;

pub(super) fn run(
    socket: WebSocket<Transport>,
    channel: SecureChannel,
    unix: UnixStream,
    first: Vec<u8>,
) -> io::Result<()> {
    let mut pump = Pump {
        socket,
        channel,
        unix,
        to_local: first.into(),
        web_pending: false,
        local_eof: false,
    };
    let mut bytes = [0; 16 * 1024];
    loop {
        if !pump.step(&mut bytes)? {
            return Ok(());
        }
    }
}

struct Pump {
    socket: WebSocket<Transport>,
    channel: SecureChannel,
    unix: UnixStream,
    to_local: VecDeque<u8>,
    web_pending: bool,
    local_eof: bool,
}

#[derive(PartialEq, Eq)]
enum Transfer {
    Idle,
    Moved,
    Closed,
}

impl Pump {
    fn step(&mut self, bytes: &mut [u8]) -> io::Result<bool> {
        let wrote_web = self.flush_web()?;
        let wrote_local = self.flush_local()?;
        let from_local = self.read_local(bytes)?;
        if self.local_eof && !self.web_pending {
            return Ok(false);
        }
        let from_web = self.read_web()?;
        if from_web == Transfer::Closed {
            return Ok(false);
        }
        if !wrote_web && !wrote_local && from_local == Transfer::Idle && from_web == Transfer::Idle
        {
            self.wait()?;
        }
        Ok(true)
    }

    fn wait(&self) -> io::Result<()> {
        let mut web_flags = PollFlags::IN;
        web_flags.set(PollFlags::OUT, self.web_pending);
        let mut local_flags = PollFlags::empty();
        local_flags.set(PollFlags::IN, !self.local_eof);
        local_flags.set(PollFlags::OUT, !self.to_local.is_empty());
        let web = PollFd::new(&self.socket.get_ref().tcp, web_flags);
        let result = if local_flags.is_empty() {
            poll(&mut [web], None)
        } else {
            poll(&mut [web, PollFd::new(&self.unix, local_flags)], None)
        };
        match result {
            Ok(_) | Err(Errno::INTR) => Ok(()),
            Err(error) => Err(error.into()),
        }
    }

    fn flush_web(&mut self) -> io::Result<bool> {
        if !self.web_pending {
            return Ok(false);
        }
        self.web_pending = !web_write(self.socket.flush())?;
        Ok(!self.web_pending)
    }

    fn flush_local(&mut self) -> io::Result<bool> {
        if self.to_local.is_empty() {
            return Ok(false);
        }
        let bytes = self.to_local.as_slices().0;
        match self.unix.write(bytes) {
            Ok(0) => Err(io::ErrorKind::WriteZero.into()),
            Ok(count) => {
                drop(self.to_local.drain(..count));
                Ok(true)
            }
            Err(error) if retry(&error) => Ok(false),
            Err(error) => Err(error),
        }
    }

    fn read_local(&mut self, bytes: &mut [u8]) -> io::Result<Transfer> {
        if self.local_eof {
            return Ok(Transfer::Idle);
        }
        let count = match self.unix.read(bytes) {
            Ok(0) => {
                self.local_eof = true;
                return Ok(Transfer::Closed);
            }
            Ok(count) => count,
            Err(error) if retry(&error) => return Ok(Transfer::Idle),
            Err(error) => return Err(error),
        };
        let plain = bytes.get(..count).ok_or(io::ErrorKind::InvalidData)?;
        for message in self.channel.seal(plain).map_err(io::Error::other)? {
            self.web_pending = !web_write(self.socket.send(Message::Binary(message.into())))?;
        }
        Ok(Transfer::Moved)
    }

    fn read_web(&mut self) -> io::Result<Transfer> {
        match self.socket.read() {
            Ok(Message::Binary(message)) => {
                let bytes = self.channel.open(&message).map_err(io::Error::other)?;
                if self.to_local.len() + bytes.len() > MAX_PENDING {
                    return Err(io::Error::other("remote socket write queue is full"));
                }
                self.to_local.extend(bytes);
                Ok(Transfer::Moved)
            }
            Ok(Message::Ping(_)) => {
                self.web_pending = true;
                Ok(Transfer::Moved)
            }
            Ok(Message::Pong(_)) => Ok(Transfer::Moved),
            Ok(Message::Close(_)) | Err(Error::ConnectionClosed | Error::AlreadyClosed) => {
                Ok(Transfer::Closed)
            }
            Err(Error::Io(error)) if retry(&error) => Ok(Transfer::Idle),
            Err(error) => Err(io::Error::other(error)),
            Ok(_) => Err(io::ErrorKind::InvalidData.into()),
        }
    }
}

fn web_write(result: tungstenite::Result<()>) -> io::Result<bool> {
    match result {
        Ok(()) => Ok(true),
        Err(Error::Io(error)) if retry(&error) => Ok(false),
        Err(error) => Err(io::Error::other(error)),
    }
}

fn retry(error: &io::Error) -> bool {
    matches!(
        error.kind(),
        io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
    )
}
