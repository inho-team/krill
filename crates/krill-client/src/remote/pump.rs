use std::io;
use std::net::Shutdown;
use std::thread;
use std::time::Duration;

use krill_protocol::remote::{MAX_PLAINTEXT, SecureChannel};
use tungstenite::{Error, Message, WebSocket};

use super::Transport;
use super::pipe::{Peer, Pipe};

const READ_TIMEOUT: Duration = Duration::from_millis(20);
const WRITE_TIMEOUT: Duration = Duration::from_secs(5);

pub(super) fn start(
    mut socket: WebSocket<Transport>,
    mut channel: SecureChannel,
) -> io::Result<Pipe> {
    let transport = socket.get_mut();
    transport.deadline = None;
    transport.tcp.set_read_timeout(Some(READ_TIMEOUT))?;
    transport.tcp.set_write_timeout(Some(WRITE_TIMEOUT))?;
    let (pipe, peer) = Pipe::pair();
    let _worker = thread::Builder::new()
        .name("krill-remote-pump".into())
        .spawn(move || {
            let failure = run(&mut socket, &mut channel, &peer)
                .err()
                .map(|error| error.to_string());
            peer.finish(failure);
            drop(socket.get_mut().tcp.shutdown(Shutdown::Both));
        })?;
    Ok(pipe)
}

fn run(
    socket: &mut WebSocket<Transport>,
    channel: &mut SecureChannel,
    peer: &Peer,
) -> io::Result<()> {
    while peer.active() {
        let outgoing = peer.take(MAX_PLAINTEXT);
        for message in channel.seal(&outgoing).map_err(io::Error::other)? {
            socket
                .send(Message::Binary(message.into()))
                .map_err(io::Error::other)?;
        }
        match socket.read() {
            Ok(Message::Binary(message)) => {
                peer.push(channel.open(&message).map_err(io::Error::other)?)?;
            }
            Ok(Message::Ping(_) | Message::Pong(_)) => socket.flush().map_err(io::Error::other)?,
            Err(Error::Io(error))
                if matches!(
                    error.kind(),
                    io::ErrorKind::TimedOut
                        | io::ErrorKind::WouldBlock
                        | io::ErrorKind::Interrupted
                ) => {}
            Ok(Message::Close(_)) | Err(Error::ConnectionClosed | Error::AlreadyClosed) => {
                return Err(io::Error::other("remote daemon closed the connection"));
            }
            Ok(_) => return Err(io::Error::other("expected a binary remote message")),
            Err(error) => return Err(io::Error::other(error)),
        }
    }
    Ok(())
}
