use std::collections::BTreeMap;
use std::io::{self, Read, Write};
use std::net::{IpAddr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::os::unix::net::UnixStream;
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use krill_protocol::{push::PushScreen, remote::KeyPair};
use rustix::event::{PollFd, PollFlags, Timespec, poll};
use rustix::io::Errno;

use crate::platform::listener_unusable;
use crate::runtime::diagnostic;
use crate::server::Server;
use crate::store_handle::StoreHandle;

use super::{DeviceConnection, lock, now, session};

const MAX_HANDSHAKES: usize = 8;
const MAX_HANDSHAKES_PER_IP: usize = 2;
const MAX_SESSIONS: usize = 256;
const HANDSHAKE_MS: u64 = 10_000;
const ACCEPT_BACKOFF: Duration = Duration::from_millis(100);
const MAX_ACCEPT_BACKOFF: Duration = Duration::from_secs(1);

pub(super) struct Active {
    pub(super) address: SocketAddr,
    pub(super) public_key: [u8; 32],
    pub(super) peers: Arc<Peers>,
    wake: Arc<UnixStream>,
    accept: JoinHandle<Vec<Pump>>,
}

pub(super) struct Retired {
    peers: Arc<Peers>,
    pumps: Vec<Pump>,
}

struct Pump {
    worker: JoinHandle<()>,
}

impl Active {
    pub(super) fn running(&self) -> bool {
        !self.accept.is_finished()
    }

    pub(super) fn start(
        listen: SocketAddr,
        identity: Arc<KeyPair>,
        server: Weak<Server>,
    ) -> io::Result<Self> {
        let listener = TcpListener::bind(listen)?;
        listener.set_nonblocking(true)?;
        let address = listener.local_addr()?;
        let public_key = identity.public;
        let (wake, changes) = UnixStream::pair()?;
        wake.set_nonblocking(true)?;
        changes.set_nonblocking(true)?;
        let wake = Arc::new(wake);
        let peers = Arc::new(Peers::default());
        let acceptor = Acceptor {
            listener,
            changes,
            wake: Arc::clone(&wake),
            peers: Arc::clone(&peers),
            identity,
            server,
            timeout: handshake_timeout(),
            backoff: AcceptBackoff::default(),
        };
        let accept = thread::Builder::new()
            .name("krill-remote-accept".into())
            .spawn(move || acceptor.run())?;
        Ok(Self {
            address,
            public_key,
            peers,
            wake,
            accept,
        })
    }

    pub(super) fn stop(self) -> Retired {
        self.peers.registry().close();
        drop(self.wake.shutdown(Shutdown::Both));
        let pumps = self.accept.join().unwrap_or_default();
        Retired {
            peers: self.peers,
            pumps,
        }
    }
}

impl Retired {
    pub(super) fn join(self) {
        for pump in self.pumps {
            drop(pump.worker.join());
        }
        let rpc_workers = std::mem::take(&mut self.peers.registry().rpc_workers);
        for worker in rpc_workers {
            drop(worker.join());
        }
    }

    pub(super) fn finished(&self) -> bool {
        self.pumps.iter().all(|pump| pump.worker.is_finished())
            && self
                .peers
                .registry()
                .rpc_workers
                .iter()
                .all(JoinHandle::is_finished)
    }
}

struct Acceptor {
    listener: TcpListener,
    changes: UnixStream,
    wake: Arc<UnixStream>,
    peers: Arc<Peers>,
    identity: Arc<KeyPair>,
    server: Weak<Server>,
    timeout: Duration,
    backoff: AcceptBackoff,
}

struct AcceptBackoff(Duration);

impl Default for AcceptBackoff {
    fn default() -> Self {
        Self(ACCEPT_BACKOFF)
    }
}

impl AcceptBackoff {
    fn reset(&mut self) {
        self.0 = ACCEPT_BACKOFF;
    }

    fn retry(&mut self, error: io::Error) -> io::Result<Duration> {
        if listener_unusable(&error) {
            return Err(error);
        }
        let delay = self.0;
        self.0 = (delay * 2).min(MAX_ACCEPT_BACKOFF);
        diagnostic(format_args!(
            "remote accept failed: {error}; retrying in {delay:?}"
        ));
        Ok(delay)
    }
}

impl Acceptor {
    fn run(mut self) -> Vec<Pump> {
        let mut pumps = Vec::new();
        loop {
            match self.step(&mut pumps) {
                Ok(true) => {}
                Ok(false) => break,
                Err(error) => {
                    diagnostic(format_args!("remote listener stopped: {error}"));
                    self.peers.registry().close();
                    break;
                }
            }
        }
        pumps
    }

    fn step(&mut self, pumps: &mut Vec<Pump>) -> io::Result<bool> {
        let mut descriptors = [
            PollFd::new(&self.changes, PollFlags::IN),
            PollFd::new(&self.listener, PollFlags::IN),
        ];
        match poll(&mut descriptors, None) {
            Ok(_) => {}
            Err(Errno::INTR) => return Ok(true),
            Err(error) => return Err(error.into()),
        }
        let [wake, listener] = descriptors.map(|descriptor| descriptor.revents());
        if !wake.is_empty() && !self.clear_wake()? {
            return Ok(false);
        }
        self.reap(pumps);
        if listener.intersects(PollFlags::ERR | PollFlags::HUP | PollFlags::NVAL) {
            return Err(io::Error::other("remote listening socket closed"));
        }
        if listener.is_empty() {
            return Ok(true);
        }
        let result = self.accept_one(pumps.len());
        let pump = match result {
            Ok(pump) => {
                self.backoff.reset();
                pump
            }
            Err(error) => {
                let delay = self.backoff.retry(error)?;
                return self.pause(delay);
            }
        };
        if let Some(pump) = pump {
            pumps.push(pump);
        }
        Ok(true)
    }

    fn pause(&mut self, delay: Duration) -> io::Result<bool> {
        let start = Instant::now();
        loop {
            let remaining = delay.saturating_sub(start.elapsed());
            if remaining.is_zero() {
                return Ok(true);
            }
            let timeout = Timespec::try_from(remaining).map_err(io::Error::other)?;
            let mut wake = [PollFd::new(&self.changes, PollFlags::IN)];
            let ready = match poll(&mut wake, Some(&timeout)) {
                Ok(0) => return Ok(true),
                Ok(_) => true,
                Err(Errno::INTR) => false,
                Err(error) => return Err(error.into()),
            };
            if ready && !self.clear_wake()? {
                return Ok(false);
            }
        }
    }

    fn clear_wake(&mut self) -> io::Result<bool> {
        let mut bytes = [0; 128];
        loop {
            match self.changes.read(&mut bytes) {
                Ok(0) => return Ok(false),
                Ok(_) => {}
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => return Ok(true),
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(error) => return Err(error),
            }
        }
    }

    fn reap(&self, pumps: &mut Vec<Pump>) {
        let mut registry = self.peers.registry();
        pumps.retain(|pump| !pump.worker.is_finished());
        registry.rpc_workers.retain(|worker| !worker.is_finished());
    }

    fn accept_one(&self, pump_count: usize) -> io::Result<Option<Pump>> {
        let (socket, source) = match self.listener.accept() {
            Ok(pair) => pair,
            Err(error)
                if matches!(
                    error.kind(),
                    io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
                ) =>
            {
                return Ok(None);
            }
            Err(error) => return Err(error),
        };
        if pump_count >= MAX_SESSIONS {
            drop(socket.shutdown(Shutdown::Both));
            return Ok(None);
        }
        let Some(reservation) =
            self.peers
                .reserve(&socket, source.ip().to_canonical(), &self.wake)?
        else {
            drop(socket.shutdown(Shutdown::Both));
            return Ok(None);
        };
        let (identity, server, timeout) = (
            Arc::clone(&self.identity),
            self.server.clone(),
            self.timeout,
        );
        let worker = thread::Builder::new()
            .name("krill-remote-pump".into())
            .spawn(move || {
                drop(session::handle(
                    socket,
                    &identity,
                    &server,
                    &reservation,
                    timeout,
                ));
                drop(reservation);
            });
        match worker {
            Ok(worker) => Ok(Some(Pump { worker })),
            Err(error) => {
                diagnostic(format_args!("cannot start remote connection: {error}"));
                Ok(None)
            }
        }
    }
}

#[derive(Default)]
pub(super) struct Peers {
    registry: Mutex<Registry>,
    pairing: Mutex<session::PairFailures>,
}

#[derive(Default)]
pub(super) struct Registry {
    entries: BTreeMap<u64, Entry>,
    next_id: u64,
    closed: bool,
    rpc_workers: Vec<JoinHandle<()>>,
}

struct Entry {
    socket: TcpStream,
    source: IpAddr,
    device: Option<Arc<DeviceConnection>>,
    host: Option<String>,
    rpc: Option<UnixStream>,
}

impl Entry {
    fn device(&self, id: &str) -> Option<&DeviceConnection> {
        self.device.as_deref().filter(|device| &*device.id == id)
    }

    fn shutdown(&self) {
        if let Some(rpc) = &self.rpc {
            drop(rpc.shutdown(Shutdown::Both));
        }
        drop(self.socket.shutdown(Shutdown::Both));
    }
}

pub(super) struct Reservation {
    peers: Arc<Peers>,
    wake: Arc<UnixStream>,
    id: u64,
    source: IpAddr,
}

impl Peers {
    pub(super) fn registry(&self) -> MutexGuard<'_, Registry> {
        lock(&self.registry)
    }

    fn reserve(
        self: &Arc<Self>,
        socket: &TcpStream,
        source: IpAddr,
        wake: &Arc<UnixStream>,
    ) -> io::Result<Option<Reservation>> {
        let mut registry = self.registry();
        if registry.closed || registry.entries.len() + registry.rpc_workers.len() >= MAX_SESSIONS {
            return Ok(None);
        }
        let socket = socket.try_clone()?;
        let id = registry.next_id;
        registry.next_id = id
            .checked_add(1)
            .ok_or_else(|| io::Error::other("remote connection IDs exhausted"))?;
        if let Some(oldest) = registry.displaced_by(source)
            && let Some(entry) = registry.entries.remove(&oldest)
        {
            entry.shutdown();
        }
        let _old = registry.entries.insert(
            id,
            Entry {
                socket,
                source,
                device: None,
                host: None,
                rpc: None,
            },
        );
        Ok(Some(Reservation {
            peers: Arc::clone(self),
            wake: Arc::clone(wake),
            id,
            source,
        }))
    }
}

impl Registry {
    fn displaced_by(&self, source: IpAddr) -> Option<u64> {
        let pending = self
            .entries
            .iter()
            .filter(|(_, entry)| entry.device.is_none());
        let mut same_ip = pending.clone().filter(|(_, entry)| entry.source == source);
        let oldest_same_ip = same_ip.next();
        if same_ip.count() + usize::from(oldest_same_ip.is_some()) >= MAX_HANDSHAKES_PER_IP {
            oldest_same_ip.map(|(&id, _)| id)
        } else if pending.clone().count() >= MAX_HANDSHAKES {
            pending.map(|(&id, _)| id).next()
        } else {
            None
        }
    }
    pub(super) fn active_count(&self) -> u32 {
        let count = self
            .entries
            .values()
            .filter(|entry| entry.device.is_some())
            .count();
        u32::try_from(count).unwrap_or(u32::MAX)
    }

    pub(super) fn connected(&self, id: &str) -> bool {
        self.entries
            .values()
            .any(|entry| entry.device(id).is_some())
    }

    pub(super) fn is_viewing(&self, id: &str, screen: PushScreen) -> bool {
        self.entries
            .values()
            .filter_map(|entry| entry.device(id))
            .any(|device| device.is_viewing(screen))
    }

    pub(super) fn disconnect(&self, id: &str) {
        for entry in self
            .entries
            .values()
            .filter(|entry| entry.device(id).is_some())
        {
            entry.shutdown();
        }
    }

    pub(super) fn disconnect_host(&self, id: &str) {
        for entry in self
            .entries
            .values()
            .filter(|entry| entry.host.as_deref() == Some(id))
        {
            entry.shutdown();
        }
    }

    fn close(&mut self) {
        self.closed = true;
        for entry in self.entries.values() {
            entry.shutdown();
        }
    }
}

impl Reservation {
    pub(super) fn pairing(&self) -> (IpAddr, MutexGuard<'_, session::PairFailures>) {
        (self.source, lock(&self.peers.pairing))
    }

    pub(super) fn authenticate(
        &self,
        key: &[u8; 32],
        store: &StoreHandle,
        rpc: &UnixStream,
    ) -> io::Result<Arc<DeviceConnection>> {
        let rpc = rpc.try_clone()?;
        let mut registry = self.peers.registry();
        if registry.closed {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        let entry = registry
            .entries
            .get_mut(&self.id)
            .ok_or(io::ErrorKind::NotConnected)?;
        let device = store
            .with(|db| {
                let device = db.device_by_key(key)?;
                if let Some(device) = &device {
                    db.touch_device(&device.id, now())?;
                }
                Ok(device)
            })
            .map_err(io::Error::other)?
            .ok_or(io::ErrorKind::PermissionDenied)?;
        let device = Arc::new(DeviceConnection::new(device.id));
        entry.device = Some(Arc::clone(&device));
        entry.rpc = Some(rpc);
        Ok(device)
    }

    pub(super) fn authenticate_host(
        &self,
        key: &[u8; 32],
        store: &StoreHandle,
    ) -> io::Result<Option<krill_core::remote::hosts::Host>> {
        let mut registry = self.peers.registry();
        if registry.closed {
            return Err(io::ErrorKind::BrokenPipe.into());
        }
        let entry = registry
            .entries
            .get_mut(&self.id)
            .ok_or(io::ErrorKind::NotConnected)?;
        let host = store
            .with(|db| db.host_by_key(key))
            .map_err(io::Error::other)?;
        entry.host = host.as_ref().map(|host| host.id.clone());
        Ok(host)
    }

    pub(super) fn finish_rpc(&self, worker: JoinHandle<()>) {
        self.peers.registry().rpc_workers.push(worker);
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        let entry = self.peers.registry().entries.remove(&self.id);
        drop(entry);
        drop(self.wake.as_ref().write(&[1]));
    }
}

fn handshake_timeout() -> Duration {
    let ms = std::env::var("KRILL_REMOTE_HANDSHAKE_MS")
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|ms| (1..=HANDSHAKE_MS).contains(ms))
        .unwrap_or(HANDSHAKE_MS);
    Duration::from_millis(ms)
}

#[cfg(test)]
mod tests {
    use super::{AcceptBackoff, DeviceConnection, Entry, Registry};
    use rustix::io::Errno;
    use std::io::Read;
    use std::net::{TcpListener, TcpStream};
    use std::os::unix::net::UnixStream;
    use std::sync::Arc;
    use std::time::Duration;

    #[test]
    fn transient_accept_errors_back_off_until_socket_failure() {
        let mut backoff = AcceptBackoff::default();
        let delays = [
            Errno::MFILE,
            Errno::NFILE,
            Errno::NOBUFS,
            Errno::CONNABORTED,
            Errno::MFILE,
            Errno::NFILE,
        ]
        .map(|error| backoff.retry(error.into()).unwrap());
        assert_eq!(
            delays,
            [100, 200, 400, 800, 1000, 1000].map(Duration::from_millis)
        );
        backoff.reset();
        assert_eq!(
            backoff.retry(Errno::MFILE.into()).unwrap(),
            Duration::from_millis(100)
        );
        assert!(backoff.retry(Errno::BADF.into()).is_err());
    }

    #[test]
    fn revocation_closes_rpc_socket_directly() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let _network_peer = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (socket, source) = listener.accept().unwrap();
        let (rpc, mut bridge) = UnixStream::pair().unwrap();
        bridge
            .set_read_timeout(Some(Duration::from_millis(250)))
            .unwrap();
        let mut registry = Registry::default();
        let _old = registry.entries.insert(
            0,
            Entry {
                socket,
                source: source.ip(),
                device: Some(Arc::new(DeviceConnection::new("fixture".into()))),
                host: None,
                rpc: Some(rpc),
            },
        );
        registry.disconnect("fixture");
        assert_eq!(bridge.read(&mut [0]).unwrap(), 0);
    }
}
