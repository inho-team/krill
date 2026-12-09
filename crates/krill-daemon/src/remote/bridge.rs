use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::os::unix::net::UnixStream;
use std::time::{Duration, Instant};

use krill_protocol::remote::SecureChannel;
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;
use tungstenite::{Error, Message, WebSocket};

use super::session::Transport;

pub(super) const PENDING_HIGH_WATER: usize = 1 << 20;
const PING_INTERVAL: Duration = Duration::from_secs(30);
const IDLE_TIMEOUT: Duration = Duration::from_secs(75);

pub(super) fn run(
    socket: WebSocket<Transport>,
    channel: SecureChannel,
    unix: UnixStream,
    first: Vec<u8>,
) -> io::Result<()> {
    let now = Instant::now();
    let (ping_interval, idle_timeout) = heartbeat_periods();
    let mut pump = Pump {
        socket,
        channel,
        unix,
        to_local: first.into(),
        web_pending: false,
        local_eof: false,
        ping_interval,
        idle_timeout,
        next_ping: now + ping_interval,
        last_received: now,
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
    ping_interval: Duration,
    idle_timeout: Duration,
    next_ping: Instant,
    last_received: Instant,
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
        let now = Instant::now();
        if from_web == Transfer::Moved {
            self.last_received = now;
        }
        if now.duration_since(self.last_received) >= self.idle_timeout {
            return Ok(false);
        }
        let pinged = self.ping(now)?;
        if !wrote_web
            && !wrote_local
            && !pinged
            && from_local == Transfer::Idle
            && from_web == Transfer::Idle
        {
            self.wait()?;
        }
        Ok(true)
    }

    fn ping(&mut self, now: Instant) -> io::Result<bool> {
        if self.web_pending || now < self.next_ping {
            return Ok(false);
        }
        self.next_ping = now + self.ping_interval;
        self.web_pending = !web_write(self.socket.send(Message::Ping(Vec::new().into())))?;
        Ok(true)
    }

    fn wait(&self) -> io::Result<()> {
        let mut web_flags = PollFlags::empty();
        web_flags.set(PollFlags::IN, self.can_read_web());
        web_flags.set(PollFlags::OUT, self.web_pending);
        let mut local_flags = PollFlags::empty();
        local_flags.set(PollFlags::IN, self.can_read_local());
        local_flags.set(PollFlags::OUT, !self.to_local.is_empty());
        let web = PollFd::new(&self.socket.get_ref().tcp, web_flags);
        let local = PollFd::new(&self.unix, local_flags);
        let idle = self.last_received + self.idle_timeout;
        let deadline = if self.web_pending {
            idle
        } else {
            idle.min(self.next_ping)
        };
        let timeout = Timespec::try_from(deadline.saturating_duration_since(Instant::now()))
            .map_err(io::Error::other)?;
        let result = match (web_flags.is_empty(), local_flags.is_empty()) {
            (false, false) => poll(&mut [web, local], Some(&timeout)),
            (false, true) => poll(&mut [web], Some(&timeout)),
            (true, false) => poll(&mut [local], Some(&timeout)),
            (true, true) => return Err(io::Error::other("remote bridge has no I/O to wait for")),
        };
        match result {
            Ok(_) | Err(Errno::INTR) => Ok(()),
            Err(error) => Err(error.into()),
        }
    }

    fn can_read_local(&self) -> bool {
        !self.local_eof && !self.web_pending
    }

    fn can_read_web(&self) -> bool {
        !self.local_eof && self.to_local.len() < PENDING_HIGH_WATER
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
        if !self.can_read_local() {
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
        if !self.can_read_web() {
            return Ok(Transfer::Idle);
        }
        match self.socket.read() {
            Ok(Message::Binary(message)) => {
                let bytes = self.channel.open(&message).map_err(io::Error::other)?;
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

fn heartbeat_periods() -> (Duration, Duration) {
    #[cfg(debug_assertions)]
    if let Some(ms) = std::env::var("KRILL_REMOTE_PING_MS")
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|ms| (1..=30_000).contains(ms))
    {
        let interval = Duration::from_millis(ms);
        return (interval, interval * 5 / 2);
    }
    (PING_INTERVAL, IDLE_TIMEOUT)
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
