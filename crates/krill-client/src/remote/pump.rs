use std::io;
use std::sync::Arc;
use std::thread;

use krill_protocol::remote::{MAX_PLAINTEXT, SecureChannel};
use mio::{Events, Poll, Token, Waker};
use tungstenite::{Error, Message, WebSocket};

use super::pipe::{Peer, Pipe};
use super::{Transport, retry_interrupted};

const SOCKET: Token = Token(0);
const PIPE: Token = Token(1);

pub(super) fn start(mut socket: WebSocket<Transport>, channel: SecureChannel) -> io::Result<Pipe> {
    let poll = Poll::new()?;
    socket.get_mut().register(poll.registry(), SOCKET)?;
    let (pipe, peer) = Pipe::pair(Waker::new(poll.registry(), PIPE)?);
    let mut pump = Pump {
        socket,
        channel,
        peer,
        write_pending: false,
    };
    let _worker = thread::Builder::new()
        .name("krill-remote-pump".into())
        .spawn(move || {
            let failure = pump.run(poll).err().map(|error| error.to_string());
            pump.peer.finish(failure);
        })?;
    Ok(pipe)
}

struct Pump {
    socket: WebSocket<Transport>,
    channel: SecureChannel,
    peer: Arc<Peer>,
    write_pending: bool,
}

impl Pump {
    fn run(&mut self, mut poll: Poll) -> io::Result<()> {
        let mut events = Events::with_capacity(4);
        while self.peer.active() {
            let wrote = self.write()?;
            let read = self.read()?;
            if !wrote && !read {
                retry_interrupted(|| poll.poll(&mut events, None))?;
            }
        }
        Ok(())
    }

    fn write(&mut self) -> io::Result<bool> {
        if self.write_pending {
            self.write_pending = !flushed(self.socket.flush())?;
            if self.write_pending {
                return Ok(false);
            }
        }
        let bytes = self.peer.take(MAX_PLAINTEXT);
        for message in self.channel.seal(&bytes).map_err(io::Error::other)? {
            self.write_pending = !flushed(self.socket.send(Message::Binary(message.into())))?;
        }
        Ok(!bytes.is_empty())
    }

    fn read(&mut self) -> io::Result<bool> {
        if !self.peer.can_receive() {
            return Ok(false);
        }
        match self.socket.read() {
            Ok(Message::Binary(message)) => self
                .peer
                .push(self.channel.open(&message).map_err(io::Error::other)?)?,
            Ok(Message::Ping(_)) => self.write_pending = true,
            Ok(Message::Pong(_)) => {}
            Err(Error::Io(error)) if error.kind() == io::ErrorKind::WouldBlock => return Ok(false),
            Ok(Message::Close(_)) | Err(Error::ConnectionClosed | Error::AlreadyClosed) => {
                return Err(io::Error::other("remote daemon closed the connection"));
            }
            Ok(_) => return Err(io::Error::other("expected a binary remote message")),
            Err(error) => return Err(io::Error::other(error)),
        }
        Ok(true)
    }
}

fn flushed(result: tungstenite::Result<()>) -> io::Result<bool> {
    match result {
        Ok(()) => Ok(true),
        Err(Error::Io(error)) if error.kind() == io::ErrorKind::WouldBlock => Ok(false),
        Err(error) => Err(io::Error::other(error)),
    }
}
