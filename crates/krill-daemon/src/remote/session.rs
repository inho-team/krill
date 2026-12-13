use std::collections::{BTreeMap, VecDeque};
use std::io;
use std::net::{IpAddr, TcpStream};
use std::os::unix::net::UnixStream;
use std::sync::Weak;
use std::time::{Duration, Instant};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use krill_core::remote::Redeem;
use krill_core::remote::hosts::{Host, RedeemHost};
use krill_core::store::{Store, StoreError};
use krill_protocol::errors::{HOST_NOT_FOUND, HOST_OFFER_ROLE};
use krill_protocol::remote::{
    Intro, IntroReply, KeyPair, MAX_OFFER_FAILURES, SecureChannel, respond,
};
use tungstenite::handshake::server::{ErrorResponse, Request, Response};
use tungstenite::http::StatusCode;
use tungstenite::{Message, WebSocket, accept_hdr_with_config};

use crate::runtime::DomainEvent;
use crate::server::{ConnectionOrigin, Server, start_connection};
use crate::share::dial::{HostChannel, binary, config};

use super::bridge;
use super::listener::Reservation;
use super::{host_name, now};

pub(super) use crate::share::dial::Transport;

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
    socket
        .get_mut()
        .set_deadline(Some((Instant::now(), timeout)));
    let (responder, key, intro) =
        respond(daemon, &binary(&mut socket)?).map_err(io::Error::other)?;
    let server = server.upgrade().ok_or(io::ErrorKind::NotConnected)?;
    let resume_device = matches!(intro, Intro::Resume);
    let (decision, peer) = if matches!(intro, Intro::ResumeHost) {
        let peer = reservation.authenticate_host(&key, &server.store)?;
        let reply = if peer.is_some() {
            host_reply(daemon)
        } else {
            rejected(HOST_NOT_FOUND)
        };
        (reply, peer)
    } else {
        (authorize(&server, daemon, &key, intro, reservation)?, None)
    };
    let (channel, response) = responder.finish(&decision).map_err(io::Error::other)?;
    socket
        .send(Message::Binary(response.into()))
        .map_err(io::Error::other)?;
    if let Some(peer) = peer {
        let channel = HostChannel::new(socket, channel, peer.name.clone());
        crate::share::session::accept(&server, peer, channel);
    } else if resume_device && matches!(decision, IntroReply::Accepted { .. }) {
        return run_device(socket, channel, server, &key, reservation);
    }
    Ok(())
}

fn run_device(
    mut socket: WebSocket<Transport>,
    mut channel: SecureChannel,
    server: std::sync::Arc<Server>,
    key: &[u8; 32],
    reservation: &Reservation,
) -> io::Result<()> {
    // An IK introduction can be replayed. Count a session only after the peer
    // proves possession of the fresh transport key and the device is still active.
    let first = channel
        .open(&binary(&mut socket)?)
        .map_err(io::Error::other)?;
    socket.get_mut().make_nonblocking()?;
    let (unix, rpc) = UnixStream::pair()?;
    unix.set_nonblocking(true)?;
    let device = reservation.authenticate(key, &server.store, &rpc)?;
    let connection = start_connection(rpc, server, ConnectionOrigin::Remote(device))?;
    let result = bridge::run(socket, channel, unix, first);
    reservation.finish_rpc(connection.stop());
    result
}

fn upgrade(tcp: TcpStream) -> io::Result<WebSocket<Transport>> {
    tcp.set_nonblocking(false)?;
    tcp.set_nodelay(true)?;
    let transport = Transport::new(tcp, (Instant::now(), UPGRADE_TIMEOUT));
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
        Some(config(bridge::PENDING_HIGH_WATER)),
    )
    .map_err(|error| io::Error::other(error.to_string()))
}

fn authorize(
    server: &Server,
    daemon: &KeyPair,
    key: &[u8; 32],
    intro: Intro,
    reservation: &Reservation,
) -> io::Result<IntroReply> {
    match intro {
        Intro::Pair {
            secret,
            device_name,
        } => {
            let Some(device_name) = validate_device_name(device_name) else {
                return Ok(rejected("invalid_device_name"));
            };
            pair(&secret, reservation, |secret| {
                server
                    .store
                    .with(|db| pair_device(db, secret, key, &device_name))
            })
        }
        Intro::Resume => server
            .store
            .with(|db| {
                Ok(db.device_by_key(key)?.map_or_else(
                    || rejected("unknown_device"),
                    |device| IntroReply::Accepted {
                        device_id: device.id,
                    },
                ))
            })
            .map_err(io::Error::other),
        Intro::PairHost {
            secret,
            host_name,
            addresses,
        } => {
            if key == &daemon.public {
                return Ok(rejected(HOST_OFFER_ROLE));
            }
            pair(&secret, reservation, |secret| {
                let result = server
                    .store
                    .with(|db| db.redeem_host_offer(secret, key, &host_name, &addresses, now()))?;
                Ok(match result {
                    RedeemHost::Paired(_) => {
                        server.runtime.publish_domain(DomainEvent::HostsChanged);
                        host_reply(daemon)
                    }
                    RedeemHost::Rejected(reason) => rejected(reason),
                })
            })
        }
        Intro::ResumeHost => Err(io::Error::new(
            io::ErrorKind::InvalidInput,
            "host resume requires host admission",
        )),
    }
}

fn pair_device(
    db: &Store,
    secret: &[u8; 32],
    key: &[u8; 32],
    name: &str,
) -> Result<IntroReply, StoreError> {
    let time = now();
    match db.redeem_offer(secret, key, name, time)? {
        Redeem::Paired(device) => {
            db.touch_device(&device.id, time)?;
            Ok(IntroReply::Accepted {
                device_id: device.id,
            })
        }
        Redeem::Rejected(reason) => Ok(rejected(reason)),
    }
}

fn host_reply(daemon: &KeyPair) -> IntroReply {
    IntroReply::HostAccepted {
        host_id: Host::id_for(&daemon.public),
        host_name: host_name(&daemon.public),
    }
}

fn pair(
    secret: &str,
    reservation: &Reservation,
    redeem: impl FnOnce(&[u8; 32]) -> Result<IntroReply, StoreError>,
) -> io::Result<IntroReply> {
    let Some(secret) = decode_secret(secret) else {
        return Ok(rejected("unknown_offer"));
    };
    let (source, mut failures) = reservation.pairing();
    let attempt = Instant::now();
    if failures.limited(source, attempt) {
        return Ok(rejected("rate_limited"));
    }
    let reply = redeem(&secret).map_err(io::Error::other)?;
    if matches!(&reply, IntroReply::Rejected { reason } if reason == "unknown_offer")
        && !failures.record(source, attempt)
    {
        return Ok(rejected("rate_limited"));
    }
    Ok(reply)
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
