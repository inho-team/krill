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
        try_addresses(target, |address, start| {
            let session = handshake(address, target, &Intro::Resume, start)?;
            Self::negotiate(session.into_socket()?, start, target.connect_timeout)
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
    let transport = Transport {
        tcp,
        deadline: Some((start, target.connect_timeout)),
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

struct Transport {
    tcp: TcpStream,
    deadline: Option<(Instant, Duration)>,
}

impl Transport {
    fn remaining(&self) -> io::Result<Option<Duration>> {
        let remaining = self
            .deadline
            .map(|(start, timeout)| timeout.saturating_sub(start.elapsed()));
        if remaining == Some(Duration::ZERO) {
            return Err(io::ErrorKind::TimedOut.into());
        }
        Ok(remaining)
    }
}

impl Read for Transport {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if let Some(timeout) = self.remaining()? {
            self.tcp.set_read_timeout(Some(timeout))?;
        }
        self.tcp.read(out)
    }
}

impl Write for Transport {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if let Some(timeout) = self.remaining()? {
            self.tcp.set_write_timeout(Some(timeout))?;
        }
        self.tcp.write(bytes)
    }

    fn flush(&mut self) -> io::Result<()> {
        self.tcp.flush()
    }
}

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::thread;
    use std::time::{Duration, Instant};

    use krill_protocol::remote::{Intro, IntroReply, KeyPair, respond};
    use krill_protocol::wire::{self, Frame, Kind};
    use tungstenite::Message;

    use super::{RemoteTarget, handshake};

    #[test]
    fn remote_pipe_echoes_frames() {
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

        let mut socket = handshake(&address, &target, &Intro::Resume, Instant::now())
            .unwrap()
            .into_socket()
            .unwrap();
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
