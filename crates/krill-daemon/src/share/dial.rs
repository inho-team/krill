//! Outbound authenticated connections to other daemons.

use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

use krill_core::remote::hosts::{Host, MAX_HOST_ADDRESSES, clean_name};
use krill_protocol::remote::{Intro, IntroReply, KeyPair, MAX_PLAINTEXT, SecureChannel, initiate};
use krill_protocol::sync::{FRAME_CHUNK, FRAME_CONTROL, SYNC_CHUNK_BYTES, SyncControl};
use tungstenite::protocol::WebSocketConfig;
use tungstenite::{Bytes, Message, WebSocket};

const MAX_MESSAGE: usize = MAX_PLAINTEXT + 16;

pub(crate) struct HostTarget {
    pub(crate) key: [u8; 32],
    pub(crate) addresses: Vec<String>,
}

pub(crate) struct HostChannel {
    socket: WebSocket<Transport>,
    secure: SecureChannel,
    peer_name: String,
}

pub(crate) enum HostFrame {
    Control(SyncControl),
    Chunk(Vec<u8>),
}

impl HostChannel {
    pub(crate) const fn new(
        socket: WebSocket<Transport>,
        secure: SecureChannel,
        peer_name: String,
    ) -> Self {
        Self {
            socket,
            secure,
            peer_name,
        }
    }

    pub(crate) fn peer_name(&self) -> &str {
        &self.peer_name
    }

    pub(crate) fn send_control(&mut self, control: &SyncControl) -> io::Result<()> {
        let mut frame = ControlFrame(vec![FRAME_CONTROL]);
        serde_json::to_writer(&mut frame, control).map_err(io::Error::other)?;
        self.send(&frame.0)
    }

    pub(crate) fn send_chunk(&mut self, chunk: &[u8]) -> io::Result<()> {
        if chunk.len() > SYNC_CHUNK_BYTES {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "host chunk exceeds frame limit",
            ));
        }
        let mut frame = Vec::with_capacity(chunk.len() + 1);
        frame.push(FRAME_CHUNK);
        frame.extend_from_slice(chunk);
        self.send(&frame)
    }

    pub(crate) fn recv(&mut self) -> io::Result<HostFrame> {
        let packet = binary(&mut self.socket)?;
        self.decode(&packet)
    }

    fn decode(&mut self, packet: &[u8]) -> io::Result<HostFrame> {
        let plain = self.secure.open(packet).map_err(io::Error::other)?;
        match plain.split_first() {
            Some((&FRAME_CONTROL, bytes)) => serde_json::from_slice(bytes)
                .map(HostFrame::Control)
                .map_err(io::Error::other),
            Some((&FRAME_CHUNK, bytes)) if bytes.len() <= SYNC_CHUNK_BYTES => {
                Ok(HostFrame::Chunk(bytes.to_vec()))
            }
            _ => Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "invalid host frame",
            )),
        }
    }

    fn send(&mut self, frame: &[u8]) -> io::Result<()> {
        for packet in self.secure.seal(frame).map_err(io::Error::other)? {
            self.socket
                .send(Message::Binary(packet.into()))
                .map_err(io::Error::other)?;
        }
        Ok(())
    }

    pub(crate) fn close(mut self) {
        drop(self.socket.close(None));
    }

    pub(super) fn wait_for_close(&mut self) -> io::Result<()> {
        let Some(packet) = binary_or_close(&mut self.socket)? else {
            return Ok(());
        };
        if let HostFrame::Control(SyncControl::Error { code }) = self.decode(&packet)? {
            return Err(io::Error::other(code));
        }
        Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "expected wiki sync to close after Done",
        ))
    }
}

struct ControlFrame(Vec<u8>);

impl Write for ControlFrame {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        if bytes.len() > MAX_PLAINTEXT.saturating_sub(self.0.len()) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "host control exceeds frame limit",
            ));
        }
        self.0.extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

/// Dial candidate addresses in order, sharing one deadline across attempts and transport I/O.
#[expect(
    clippy::needless_pass_by_value,
    reason = "the dialer owns the introduction and any pairing secret until the handshake ends"
)]
pub(crate) fn connect(
    target: &HostTarget,
    identity: &KeyPair,
    intro: Intro,
    deadline: Duration,
) -> io::Result<HostChannel> {
    if !matches!(intro, Intro::PairHost { .. } | Intro::ResumeHost) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "expected host mode",
        ));
    }
    if target.addresses.is_empty() || target.addresses.len() > MAX_HOST_ADDRESSES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "invalid_host_addresses",
        ));
    }
    let started = Instant::now();
    let mut last = io::ErrorKind::NotConnected.into();
    for (index, address) in target.addresses.iter().enumerate() {
        let remaining = time_left(started, deadline)?;
        let candidates = u32::try_from(target.addresses.len() - index).map_err(io::Error::other)?;
        let attempt = (Instant::now(), remaining / candidates);
        match dial_address(address, &target.key, identity, &intro, attempt) {
            Ok(mut channel) => {
                channel
                    .socket
                    .get_mut()
                    .set_deadline(Some((started, deadline)));
                return Ok(channel);
            }
            Err(error) if error.kind() == io::ErrorKind::PermissionDenied => return Err(error),
            Err(error) => last = error,
        }
    }
    Err(last)
}

fn dial_address(
    address: &str,
    key: &[u8; 32],
    identity: &KeyPair,
    intro: &Intro,
    attempt: (Instant, Duration),
) -> io::Result<HostChannel> {
    let address = address.parse::<SocketAddr>().map_err(io::Error::other)?;
    let tcp = TcpStream::connect_timeout(&address, time_left(attempt.0, attempt.1)?)?;
    tcp.set_nodelay(true)?;
    let transport = Transport::new(tcp, attempt);
    let (mut socket, _) = tungstenite::client::client_with_config(
        format!("ws://{address}/krill"),
        transport,
        Some(config(MAX_MESSAGE + 14)),
    )
    .map_err(io::Error::other)?;
    let (initiator, first) = initiate(key, identity, intro).map_err(io::Error::other)?;
    socket
        .send(Message::Binary(first.into()))
        .map_err(io::Error::other)?;
    let (secure, reply) = initiator
        .finish(&binary(&mut socket)?)
        .map_err(io::Error::other)?;
    match reply {
        IntroReply::HostAccepted { host_id, host_name } if host_id == Host::id_for(key) => {
            let name = clean_name(&host_name)
                .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "invalid_host_name"))?;
            Ok(HostChannel::new(socket, secure, name.to_owned()))
        }
        IntroReply::Rejected { reason } => {
            Err(io::Error::new(io::ErrorKind::PermissionDenied, reason))
        }
        _ => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "unexpected host authentication reply",
        )),
    }
}

pub(crate) fn config(max_write_buffer: usize) -> WebSocketConfig {
    WebSocketConfig::default()
        .read_buffer_size(8 * 1024)
        .write_buffer_size(0)
        .max_write_buffer_size(max_write_buffer)
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE))
}

pub(crate) fn binary(socket: &mut WebSocket<Transport>) -> io::Result<Bytes> {
    binary_or_close(socket)?.ok_or_else(|| io::ErrorKind::UnexpectedEof.into())
}

fn binary_or_close(socket: &mut WebSocket<Transport>) -> io::Result<Option<Bytes>> {
    loop {
        match socket.read().map_err(io::Error::other)? {
            Message::Binary(message) => return Ok(Some(message)),
            Message::Ping(_) | Message::Pong(_) => socket.flush().map_err(io::Error::other)?,
            Message::Close(_) => return Ok(None),
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "expected remote binary message",
                ));
            }
        }
    }
}

pub(crate) struct Transport {
    pub(crate) tcp: TcpStream,
    deadline: Option<(Instant, Duration)>,
}

impl Transport {
    pub(crate) const fn new(tcp: TcpStream, deadline: (Instant, Duration)) -> Self {
        Self {
            tcp,
            deadline: Some(deadline),
        }
    }

    pub(crate) const fn set_deadline(&mut self, deadline: Option<(Instant, Duration)>) {
        self.deadline = deadline;
    }

    pub(crate) fn make_nonblocking(&mut self) -> io::Result<()> {
        self.set_deadline(None);
        self.tcp.set_nonblocking(true)
    }

    fn remaining(&self) -> io::Result<Option<Duration>> {
        self.deadline
            .map(|(started, timeout)| time_left(started, timeout))
            .transpose()
    }
}

fn time_left(started: Instant, timeout: Duration) -> io::Result<Duration> {
    let remaining = timeout.saturating_sub(started.elapsed());
    if remaining.is_zero() {
        return Err(io::ErrorKind::TimedOut.into());
    }
    Ok(remaining)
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

impl HostChannel {
    pub(super) fn socket_handle(&self) -> io::Result<TcpStream> {
        self.socket.get_ref().tcp.try_clone()
    }

    pub(super) fn begin_sync(&mut self, duration: Duration) {
        self.socket
            .get_mut()
            .set_deadline(Some((Instant::now(), duration)));
    }
}

#[cfg(test)]
mod tests {
    use std::io;
    use std::net::TcpListener;
    use std::thread;
    use std::time::{Duration, Instant};

    use krill_core::remote::hosts::Host;
    use krill_protocol::remote::{Intro, IntroReply, KeyPair, MAX_PLAINTEXT, respond};
    use krill_protocol::sync::{SYNC_CHUNK_BYTES, SyncControl};
    use tungstenite::Message;

    use super::{
        HostChannel, HostFrame, HostTarget, MAX_MESSAGE, Transport, binary, config, connect,
    };

    const TIMEOUT: Duration = Duration::from_secs(5);

    #[test]
    fn host_channel_round_trips_bounded_control_and_chunk_frames() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let server = KeyPair::generate().unwrap();
        let identity = KeyPair::generate().unwrap();
        let target = HostTarget {
            key: server.public,
            addresses: vec![listener.local_addr().unwrap().to_string()],
        };
        thread::scope(|scope| {
            let peer = scope.spawn(|| {
                let mut channel = accept(&listener, &server, &identity.public);
                assert!(matches!(
                    channel.recv().unwrap(),
                    HostFrame::Control(SyncControl::Nothing)
                ));
                channel.send_chunk(&vec![42; SYNC_CHUNK_BYTES]).unwrap();
            });
            let mut channel = connect(&target, &identity, Intro::ResumeHost, TIMEOUT).unwrap();
            assert_eq!(channel.peer_name(), "fixture");
            assert_eq!(
                channel
                    .send_chunk(&vec![0; SYNC_CHUNK_BYTES + 1])
                    .unwrap_err()
                    .kind(),
                io::ErrorKind::InvalidInput
            );
            assert!(
                channel
                    .send_control(&SyncControl::Error {
                        code: "x".repeat(MAX_PLAINTEXT)
                    })
                    .is_err()
            );
            channel.send_control(&SyncControl::Nothing).unwrap();
            let HostFrame::Chunk(chunk) = channel.recv().unwrap() else {
                unreachable!("expected a chunk frame");
            };
            assert_eq!(chunk, vec![42; SYNC_CHUNK_BYTES]);
            peer.join().unwrap();
        });
    }

    fn accept(listener: &TcpListener, server: &KeyPair, client: &[u8; 32]) -> HostChannel {
        let (tcp, _) = listener.accept().unwrap();
        let transport = Transport::new(tcp, (Instant::now(), TIMEOUT));
        let mut socket =
            tungstenite::accept_with_config(transport, Some(config(MAX_MESSAGE + 14))).unwrap();
        let (responder, key, intro) = respond(server, &binary(&mut socket).unwrap()).unwrap();
        assert_eq!(&key, client);
        assert!(matches!(intro, Intro::ResumeHost));
        let reply = IntroReply::HostAccepted {
            host_id: Host::id_for(&server.public),
            host_name: "fixture".into(),
        };
        let (secure, response) = responder.finish(&reply).unwrap();
        socket.send(Message::Binary(response.into())).unwrap();
        HostChannel::new(socket, secure, "client".into())
    }
}
