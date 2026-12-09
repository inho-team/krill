use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_protocol::remote::{
    Intro, IntroReply, KeyPair, MAX_PLAINTEXT, PairOffer, SecureChannel, initiate,
};
use krill_protocol::wire::MAX_PENDING;
use tungstenite::protocol::WebSocketConfig;
use tungstenite::{Message, WebSocket, client};

use crate::platform::Socket;
use crate::{Client, ClientError};

mod pipe;
mod pump;

pub(crate) use pipe::Pipe;

const MAX_MESSAGE: usize = MAX_PLAINTEXT + 16;

/// The addresses and static credentials for resuming a remote connection.
pub struct RemoteTarget {
    /// Candidate socket addresses in connection order.
    pub addresses: Vec<String>,
    /// Pinned public key of the daemon.
    pub daemon_key: [u8; 32],
    /// Device key accepted by the daemon.
    pub device: KeyPair,
    /// Time allowed to establish a connection at each address.
    pub connect_timeout: Duration,
}

/// Result of registering a device with a remote daemon.
pub struct Paired {
    /// The daemon's stable identifier for the registered device.
    pub device_id: String,
    /// Credentials and addresses to use for subsequent connections.
    pub target: RemoteTarget,
}

impl Client {
    /// Resumes a paired connection and performs the same version check as a local client.
    ///
    /// # Errors
    /// Returns an error if no address responds, authentication is rejected or hello fails.
    pub fn connect_remote(target: &RemoteTarget) -> Result<Self, ClientError> {
        Self::connect_remote_as(target, None)
    }

    /// Connects remotely and optionally includes a client kind in the hello offer.
    ///
    /// # Errors
    /// Returns the same errors as [`Self::connect_remote`].
    pub fn connect_remote_as(
        target: &RemoteTarget,
        kind: Option<&str>,
    ) -> Result<Self, ClientError> {
        try_addresses(target, |address, start| {
            let session = handshake(address, target, &Intro::Resume, start)?;
            Self::negotiate(session.into_socket()?, start, target.connect_timeout, kind)
        })
    }

    /// Redeems a pairing offer and closes the registration connection.
    ///
    /// # Errors
    /// Returns an error if the daemon cannot be reached or rejects the offer.
    pub fn pair(
        offer: &PairOffer,
        device_name: &str,
        device: KeyPair,
        connect_timeout: Duration,
    ) -> Result<Paired, ClientError> {
        let target = RemoteTarget {
            addresses: offer.addresses.clone(),
            daemon_key: offer.daemon_key,
            device,
            connect_timeout,
        };
        let intro = Intro::Pair {
            secret: URL_SAFE_NO_PAD.encode(offer.secret),
            device_name: device_name.into(),
        };
        let session = try_addresses(&target, |address, start| {
            handshake(address, &target, &intro, start)
        })?;
        let Session { device_id, .. } = session;
        Ok(Paired { device_id, target })
    }
}

fn try_addresses<T>(
    target: &RemoteTarget,
    mut attempt: impl FnMut(&str, Instant) -> Result<T, ClientError>,
) -> Result<T, ClientError> {
    let mut last = ClientError::Remote("no remote socket addresses".into());
    for address in &target.addresses {
        match attempt(address, Instant::now()) {
            Err(error @ (ClientError::Rejected(_) | ClientError::Mismatch { .. })) => {
                return Err(error);
            }
            Err(error) => last = error,
            success => return success,
        }
    }
    Err(last)
}

struct Session {
    socket: WebSocket<Transport>,
    channel: SecureChannel,
    device_id: String,
}

impl Session {
    fn into_socket(self) -> Result<Socket, ClientError> {
        Ok(Socket::Remote(pump::start(self.socket, self.channel)?))
    }
}

fn handshake(
    address: &str,
    target: &RemoteTarget,
    intro: &Intro,
    start: Instant,
) -> Result<Session, ClientError> {
    let address = address.parse::<SocketAddr>().map_err(remote_error)?;
    let (initiator, first) =
        initiate(&target.daemon_key, &target.device, intro).map_err(remote_error)?;
    let timeout = target.connect_timeout.saturating_sub(start.elapsed());
    if timeout.is_zero() {
        return Err(ClientError::Timeout);
    }
    let tcp = TcpStream::connect_timeout(&address, timeout)?;
    tcp.set_nodelay(true)?;
    let transport = Transport::Handshake {
        tcp,
        start,
        timeout: target.connect_timeout,
    };
    let config = WebSocketConfig::default()
        .read_buffer_size(8 * 1024)
        .write_buffer_size(0)
        .max_write_buffer_size(MAX_PENDING)
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE));
    let (mut socket, _response) =
        client::client_with_config(format!("ws://{address}/krill"), transport, Some(config))
            .map_err(remote_error)?;
    socket
        .send(Message::Binary(first.into()))
        .map_err(remote_error)?;
    let Message::Binary(reply) = socket.read().map_err(remote_error)? else {
        return Err(ClientError::Remote(
            "expected a binary handshake reply".into(),
        ));
    };
    let (channel, intro_reply) = initiator.finish(&reply).map_err(remote_error)?;
    match intro_reply {
        IntroReply::Accepted { device_id } => Ok(Session {
            socket,
            channel,
            device_id,
        }),
        IntroReply::Rejected { reason } => Err(ClientError::Rejected(reason)),
    }
}

fn remote_error(error: impl std::fmt::Display) -> ClientError {
    ClientError::Remote(error.to_string())
}

enum Transport {
    Handshake {
        tcp: TcpStream,
        start: Instant,
        timeout: Duration,
    },
    Ready(mio::net::TcpStream),
}

impl Transport {
    fn register(&mut self, registry: &mio::Registry, token: mio::Token) -> io::Result<()> {
        let Self::Handshake { tcp, .. } = self else {
            return Err(io::ErrorKind::AlreadyExists.into());
        };
        tcp.set_read_timeout(None)?;
        tcp.set_write_timeout(None)?;
        tcp.set_nonblocking(true)?;
        let mut socket = mio::net::TcpStream::from_std(tcp.try_clone()?);
        registry.register(
            &mut socket,
            token,
            mio::Interest::READABLE | mio::Interest::WRITABLE,
        )?;
        *self = Self::Ready(socket);
        Ok(())
    }
}

fn remaining(start: Instant, timeout: Duration) -> io::Result<Duration> {
    let remaining = timeout.saturating_sub(start.elapsed());
    if remaining.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    Ok(remaining)
}

fn retry_interrupted<T>(mut operation: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    loop {
        match operation() {
            Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
            result => return result,
        }
    }
}

impl Read for Transport {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        match self {
            Self::Handshake {
                tcp,
                start,
                timeout,
            } => {
                tcp.set_read_timeout(Some(remaining(*start, *timeout)?))?;
                tcp.read(out)
            }
            Self::Ready(tcp) => retry_interrupted(|| tcp.read(out)),
        }
    }
}

impl Write for Transport {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        match self {
            Self::Handshake {
                tcp,
                start,
                timeout,
            } => {
                tcp.set_write_timeout(Some(remaining(*start, *timeout)?))?;
                tcp.write(bytes)
            }
            Self::Ready(tcp) => retry_interrupted(|| tcp.write(bytes)),
        }
    }

    fn flush(&mut self) -> io::Result<()> {
        match self {
            Self::Handshake { tcp, .. } => tcp.flush(),
            Self::Ready(tcp) => retry_interrupted(|| tcp.flush()),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread::{self, JoinHandle};
    use std::time::{Duration, Instant};

    use krill_protocol::remote::{Intro, IntroReply, KeyPair, respond};
    use krill_protocol::wire::{self, Frame, Kind};
    use tungstenite::Message;

    use super::{RemoteTarget, Session, Transport, handshake};

    fn echo_session() -> (Session, JoinHandle<()>) {
        let daemon = KeyPair::generate().unwrap();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap().to_string();
        let target = RemoteTarget {
            addresses: vec![address.clone()],
            daemon_key: daemon.public,
            device: KeyPair::generate().unwrap(),
            connect_timeout: Duration::from_secs(2),
        };
        let worker = thread::spawn(move || serve_echo(&listener, &daemon));

        let session = handshake(&address, &target, &Intro::Resume, Instant::now()).unwrap();
        (session, worker)
    }

    #[test]
    #[cfg_attr(
        windows,
        ignore = "Windows keeps socket timeouts per duplicated handle, so a clone cannot observe the pump's socket"
    )]
    fn remote_pump_clears_idle_read_timeout() {
        let (session, worker) = echo_session();
        let Transport::Handshake { tcp, .. } = session.socket.get_ref() else {
            unreachable!("handshake transport expected")
        };
        let observer = tcp.try_clone().unwrap();
        let pipe = session.into_socket().unwrap();
        assert_eq!(observer.read_timeout().unwrap(), None);
        drop(observer);
        drop(pipe);
        worker.join().unwrap();
    }

    #[test]
    fn remote_pipe_echoes_frames() {
        let (session, worker) = echo_session();
        let mut socket = session.into_socket().unwrap();
        let expected: Vec<u8> = [(1, 4), (2, 4096), (3, 100 * 1024)]
            .into_iter()
            .flat_map(|(id, len)| {
                wire::encode(&Frame {
                    channel: u32::from(id),
                    kind: Kind::Data,
                    payload: vec![id; len],
                })
                .unwrap()
            })
            .collect();
        socket.write_all(&expected).unwrap();
        let mut received = vec![0; expected.len()];
        socket.read_exact(&mut received).unwrap();
        assert_eq!(received, expected);
        drop(socket);
        worker.join().unwrap();
    }

    fn serve_echo(listener: &TcpListener, daemon: &KeyPair) {
        let (tcp, _) = listener.accept().unwrap();
        let mut websocket = tungstenite::accept(tcp).unwrap();
        let Message::Binary(first) = websocket.read().unwrap() else {
            unreachable!("binary handshake required");
        };
        let (responder, _, intro) = respond(daemon, &first).unwrap();
        assert!(matches!(intro, Intro::Resume));
        let (mut channel, reply) = responder
            .finish(&IntroReply::Accepted {
                device_id: "d1".into(),
            })
            .unwrap();
        websocket.send(Message::Binary(reply.into())).unwrap();
        while let Ok(Message::Binary(bytes)) = websocket.read() {
            let plain = channel.open(&bytes).unwrap();
            for message in channel.seal(&plain).unwrap() {
                websocket.send(Message::Binary(message.into())).unwrap();
            }
        }
    }
}
