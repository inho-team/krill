use std::collections::{BTreeMap, VecDeque};
use std::io::{self, Read, Write};
use std::net::{IpAddr, TcpStream};
use std::os::unix::net::UnixStream;
use std::sync::Weak;
use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_core::remote::Redeem;
use krill_protocol::remote::{
    Intro, IntroReply, KeyPair, MAX_OFFER_FAILURES, MAX_PLAINTEXT, respond,
};
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::StatusCode;
use tungstenite::protocol::WebSocketConfig;
use tungstenite::{Bytes, Message, WebSocket, accept_hdr_with_config};

use crate::server::{ConnectionOrigin, Server, start_connection};
use crate::store_handle::StoreHandle;

use super::bridge;
use super::listener::Reservation;
use super::now;

const MAX_MESSAGE: usize = MAX_PLAINTEXT + 16;
const UPGRADE_TIMEOUT: Duration = Duration::from_secs(2);
const FAILURE_WINDOW: Duration = Duration::from_mins(1);
const MAX_TRACKED_IPS: usize = 4096;
const MAX_DEVICE_NAME_CHARS: usize = 64;

pub(super) fn handle(
    tcp: TcpStream,
    daemon: &KeyPair,
    server: &Weak<Server>,
    reservation: &Reservation,
    timeout: Duration,
) -> io::Result<()> {
    let mut socket = upgrade(tcp)?;
    socket.get_mut().deadline = Some((Instant::now(), timeout));
    let (responder, key, intro) =
        respond(daemon, &binary(&mut socket)?).map_err(io::Error::other)?;
    let server = server.upgrade().ok_or(io::ErrorKind::NotConnected)?;
    let pairing = matches!(intro, Intro::Pair { .. });
    let decision = authorize(&server.store, &key, intro, reservation)?;
    let resume = !pairing && matches!(decision, IntroReply::Accepted { .. });
    let (mut channel, response) = responder.finish(&decision).map_err(io::Error::other)?;
    socket
        .send(Message::Binary(response.into()))
        .map_err(io::Error::other)?;
    if !resume {
        return Ok(());
    }

    // An IK introduction can be replayed. Count a session only after the peer
    // proves possession of the fresh transport key and the device is still active.
    let first = channel
        .open(&binary(&mut socket)?)
        .map_err(io::Error::other)?;
    socket.get_mut().make_nonblocking()?;
    let (unix, rpc) = UnixStream::pair()?;
    unix.set_nonblocking(true)?;
    let device = reservation.authenticate(&key, &server.store, &rpc)?;
    let connection = start_connection(rpc, server, ConnectionOrigin::Remote(device))?;
    let result = bridge::run(socket, channel, unix, first);
    reservation.finish_rpc(connection.stop());
    result
}

fn upgrade(tcp: TcpStream) -> io::Result<WebSocket<Transport>> {
    tcp.set_nonblocking(false)?;
    tcp.set_nodelay(true)?;
    let transport = Transport {
        tcp,
        deadline: Some((Instant::now(), UPGRADE_TIMEOUT)),
    };
    let config = WebSocketConfig::default()
        .read_buffer_size(8 * 1024)
        .write_buffer_size(0)
        .max_write_buffer_size(bridge::PENDING_HIGH_WATER)
        .max_message_size(Some(MAX_MESSAGE))
        .max_frame_size(Some(MAX_MESSAGE));
    accept_hdr_with_config(
        transport,
        |request: &Request, response: Response| {
            if request.uri().path() == "/krill" {
                return Ok(response);
            }
            let mut not_found = ErrorResponse::new(None);
            *not_found.status_mut() = StatusCode::NOT_FOUND;
            Err(not_found)
        },
        Some(config),
    )
    .map_err(|error| io::Error::other(error.to_string()))
}

fn binary(socket: &mut WebSocket<Transport>) -> io::Result<Bytes> {
    loop {
        match socket.read().map_err(io::Error::other)? {
            Message::Binary(message) => return Ok(message),
            Message::Ping(_) | Message::Pong(_) => socket.flush().map_err(io::Error::other)?,
            _ => {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "expected remote binary message",
                ));
            }
        }
    }
}

fn authorize(
    store: &StoreHandle,
    key: &[u8; 32],
    intro: Intro,
    reservation: &Reservation,
) -> io::Result<IntroReply> {
    store
        .with(|db| match intro {
            Intro::Pair {
                secret,
                device_name,
            } => {
                let Some(secret) = decode_secret(&secret) else {
                    return Ok(rejected("unknown_offer"));
                };
                let Some(device_name) = validate_device_name(device_name) else {
                    return Ok(rejected("invalid_device_name"));
                };
                let (source, mut failures) = reservation.pairing();
                let attempt = Instant::now();
                if failures.limited(source, attempt) {
                    return Ok(rejected("rate_limited"));
                }
                let now = now();
                match db.redeem_offer(&secret, key, &device_name, now)? {
                    Redeem::Paired(device) => {
                        db.touch_device(&device.id, now)?;
                        Ok(IntroReply::Accepted {
                            device_id: device.id,
                        })
                    }
                    Redeem::Rejected("unknown_offer") if !failures.record(source, attempt) => {
                        Ok(rejected("rate_limited"))
                    }
                    Redeem::Rejected(reason) => Ok(rejected(reason)),
                }
            }
            Intro::Resume => Ok(db.device_by_key(key)?.map_or_else(
                || rejected("unknown_device"),
                |device| IntroReply::Accepted {
                    device_id: device.id,
                },
            )),
            Intro::PairHost { .. } | Intro::ResumeHost => Ok(rejected("host_mode_unsupported")),
        })
        .map_err(io::Error::other)
}

fn validate_device_name(mut name: String) -> Option<String> {
    if name.chars().any(char::is_control) {
        return None;
    }
    if let Some((end, _)) = name.char_indices().nth(MAX_DEVICE_NAME_CHARS) {
        name.truncate(end);
    }
    Some(name)
}

#[derive(Default)]
pub(super) struct PairFailures(BTreeMap<IpAddr, VecDeque<Instant>>);

impl PairFailures {
    fn limited(&mut self, source: IpAddr, now: Instant) -> bool {
        self.0.retain(|_, attempts| {
            while attempts
                .front()
                .is_some_and(|time| now.saturating_duration_since(*time) >= FAILURE_WINDOW)
            {
                let _expired = attempts.pop_front();
            }
            !attempts.is_empty()
        });
        self.0
            .get(&source)
            .is_some_and(|attempts| attempts.len() >= MAX_OFFER_FAILURES as usize)
    }

    fn record(&mut self, source: IpAddr, now: Instant) -> bool {
        if self.0.len() >= MAX_TRACKED_IPS && !self.0.contains_key(&source) {
            return false;
        }
        self.0.entry(source).or_default().push_back(now);
        true
    }
}

fn rejected(reason: &str) -> IntroReply {
    IntroReply::Rejected {
        reason: reason.into(),
    }
}

fn decode_secret(value: &str) -> Option<[u8; 32]> {
    let mut secret = [0; 32];
    let len = URL_SAFE_NO_PAD.decode_slice(value, &mut secret).ok()?;
    (len == secret.len()).then_some(secret)
}

pub(super) struct Transport {
    pub(super) tcp: TcpStream,
    deadline: Option<(Instant, Duration)>,
}

impl Transport {
    fn make_nonblocking(&mut self) -> io::Result<()> {
        self.deadline = None;
        self.tcp.set_nonblocking(true)
    }

    fn remaining(&self) -> io::Result<Option<Duration>> {
        let remaining = self
            .deadline
            .map(|(started, timeout)| timeout.saturating_sub(started.elapsed()));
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
    use super::{FAILURE_WINDOW, MAX_OFFER_FAILURES, PairFailures};
    use std::net::IpAddr;
    use std::time::{Duration, Instant};

    #[test]
    fn pairing_rate_window_is_per_ip_and_expires() {
        let first = IpAddr::from([127, 0, 0, 1]);
        let second = IpAddr::from([127, 0, 0, 2]);
        let start = Instant::now();
        let mut rates = PairFailures::default();
        for offset in 0..MAX_OFFER_FAILURES {
            let time = start + Duration::from_secs(u64::from(offset));
            assert!(!rates.limited(first, time));
            assert!(rates.record(first, time));
        }
        assert!(rates.limited(first, start + Duration::from_secs(5)));
        assert!(!rates.limited(second, start + Duration::from_secs(5)));
        assert!(!rates.limited(first, start + FAILURE_WINDOW));
    }
}
