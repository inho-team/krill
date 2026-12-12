//! Persistent remote listener configuration and device management.

use std::fs;
use std::io;
use std::net::{IpAddr, SocketAddr};
use std::os::unix::fs::DirBuilderExt;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, Weak};
use std::time::{SystemTime, UNIX_EPOCH};

use krill_core::remote::load_or_create_identity;
use krill_protocol::api::{
    RemoteDevice, RemoteDevicesResult, RemotePairOfferResult, RemoteStatusResult,
};
use krill_protocol::paths::SessionPaths;
use krill_protocol::push::PushScreen;
use krill_protocol::remote::{DEFAULT_PORT, KeyPair, PairOffer};
use krill_protocol::rpc::RpcError;
use serde::{Deserialize, Serialize};

use crate::server::Server;
use crate::store_handle::StoreHandle;

mod bridge;
mod listener;
mod session;

use listener::{Active, Retired};

pub(crate) struct Remote {
    paths: SessionPaths,
    server: Weak<Server>,
    state: Mutex<State>,
    push_gateway: Mutex<Option<String>>,
}

pub(crate) struct DeviceConnection {
    pub(crate) id: Box<str>,
    screen: Mutex<Option<PushScreen>>,
}

impl DeviceConnection {
    fn new(id: String) -> Self {
        Self {
            id: id.into_boxed_str(),
            screen: Mutex::default(),
        }
    }

    pub(crate) fn set_screen(&self, screen: Option<PushScreen>) {
        *lock(&self.screen) = screen;
    }

    fn is_viewing(&self, screen: PushScreen) -> bool {
        *lock(&self.screen) == Some(screen)
    }
}

#[derive(Default)]
struct State {
    active: Option<Active>,
    retiring: Vec<Retired>,
    stopping: bool,
}

#[derive(Deserialize, Serialize)]
struct Config {
    listen: Option<SocketAddr>,
    push_gateway: Option<String>,
}

impl Remote {
    pub(crate) fn new(paths: SessionPaths, server: Weak<Server>) -> Self {
        Self {
            paths,
            server,
            state: Mutex::default(),
            push_gateway: Mutex::default(),
        }
    }

    pub(crate) fn restore(&self) -> io::Result<()> {
        let contents = match fs::read_to_string(self.paths.remote_config()) {
            Ok(contents) => contents,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
            Err(error) => return Err(error),
        };
        let config: Config = toml::from_str(&contents).map_err(io::Error::other)?;
        *lock(&self.push_gateway) = config
            .push_gateway
            .filter(|url| crate::push::valid_gateway(url));
        if let Some(listen) = config.listen {
            lock(&self.state).active = Some(self.start(listen)?);
        }
        Ok(())
    }

    pub(crate) fn status(&self, store: &StoreHandle) -> Result<RemoteStatusResult, RpcError> {
        let devices = device_count(store)?;
        Ok(lock(&self.state).status(devices))
    }

    pub(crate) fn enable(
        &self,
        listen: Option<&str>,
        store: &StoreHandle,
    ) -> Result<RemoteStatusResult, RpcError> {
        let listen = listen
            .map_or_else(
                || Ok(SocketAddr::from(([0, 0, 0, 0], DEFAULT_PORT))),
                str::parse::<SocketAddr>,
            )
            .map_err(|error| rpc_error(-32602, error.to_string()))?;
        let devices = device_count(store)?;
        let mut state = lock(&self.state);
        if state.stopping {
            return Err(rpc_error(-32000, "remote_stopping"));
        }
        if state
            .running()
            .is_some_and(|active| active.address == listen)
        {
            return Ok(state.status(devices));
        }
        let active = self.start(listen).map_err(request_failed)?;
        let config = Config {
            listen: Some(active.address),
            push_gateway: self.push_gateway(),
        };
        if let Err(error) = write_config(&self.paths.remote_config(), &config) {
            state.retire(active);
            return Err(request_failed(error));
        }
        if let Some(previous) = state.active.replace(active) {
            state.retire(previous);
        }
        Ok(state.status(devices))
    }

    pub(crate) fn disable(&self) -> Result<(), RpcError> {
        let mut state = lock(&self.state);
        let config = Config {
            listen: None,
            push_gateway: self.push_gateway(),
        };
        write_config(&self.paths.remote_config(), &config).map_err(request_failed)?;
        if let Some(active) = state.active.take() {
            state.retire(active);
        }
        Ok(())
    }

    pub(crate) fn push_gateway(&self) -> Option<String> {
        lock(&self.push_gateway).clone()
    }

    pub(crate) fn set_push_gateway(&self, url: Option<String>) -> Result<(), RpcError> {
        if url
            .as_deref()
            .is_some_and(|url| !crate::push::valid_gateway(url))
        {
            return Err(rpc_error(-32602, "invalid_push_gateway"));
        }
        let state = lock(&self.state);
        let config = Config {
            listen: state.active.as_ref().map(|active| active.address),
            push_gateway: url,
        };
        write_config(&self.paths.remote_config(), &config).map_err(request_failed)?;
        *lock(&self.push_gateway) = config.push_gateway;
        Ok(())
    }

    pub(crate) fn is_viewing(&self, id: &str, screen: PushScreen) -> bool {
        lock(&self.state)
            .running()
            .is_some_and(|active| active.peers.registry().is_viewing(id, screen))
    }

    pub(crate) fn offer(&self, store: &StoreHandle) -> Result<RemotePairOfferResult, RpcError> {
        let state = lock(&self.state);
        let active = state
            .running()
            .ok_or_else(|| rpc_error(-32000, "remote_disabled"))?;
        let addresses = candidates(active.address).map_err(request_failed)?;
        let secret = KeyPair::generate().map_err(request_failed)?.private;
        let expires_at = store
            .with(|db| db.create_offer(&secret, now()))
            .map_err(request_failed)?;
        let offer = PairOffer {
            addresses,
            daemon_key: active.public_key,
            secret,
            expires_at,
        };
        Ok(RemotePairOfferResult {
            uri: offer.to_uri(),
            addresses: offer.addresses,
            expires_at,
        })
    }

    pub(crate) fn devices(&self, store: &StoreHandle) -> Result<RemoteDevicesResult, RpcError> {
        let devices = store.with(|db| db.devices()).map_err(request_failed)?;
        let state = lock(&self.state);
        let peers = state.running().map(|active| active.peers.registry());
        let devices = devices
            .into_iter()
            .map(|device| {
                let connected = peers
                    .as_ref()
                    .is_some_and(|peers| peers.connected(&device.id));
                RemoteDevice {
                    id: device.id,
                    name: device.name,
                    created_at: device.created_at,
                    last_seen_at: device.last_seen_at,
                    connected,
                    push: device.push_handle.is_some(),
                }
            })
            .collect();
        Ok(RemoteDevicesResult { devices })
    }

    pub(crate) fn revoke(&self, store: &StoreHandle, id: &str) -> Result<(), RpcError> {
        let state = lock(&self.state);
        // Lock admission before the store so no connection can race past revocation.
        let peers = state.active.as_ref().map(|active| active.peers.registry());
        let revoked = store
            .with(|db| db.revoke_device(id, now()))
            .map_err(request_failed)?;
        if !revoked {
            return Err(rpc_error(-32602, "unknown_device"));
        }
        if let Some(peers) = peers {
            peers.disconnect(id);
        }
        Ok(())
    }

    pub(crate) fn shutdown(&self) {
        let retiring = {
            let mut state = lock(&self.state);
            state.stopping = true;
            *lock(&self.push_gateway) = None;
            if let Some(active) = state.active.take() {
                state.retire(active);
            }
            std::mem::take(&mut state.retiring)
        };
        for generation in retiring {
            generation.join();
        }
    }

    fn start(&self, listen: SocketAddr) -> io::Result<Active> {
        let identity = load_or_create_identity(&self.paths.remote_identity())?;
        Active::start(listen, Arc::new(identity), self.server.clone())
    }
}

impl State {
    fn running(&self) -> Option<&Active> {
        self.active.as_ref().filter(|active| active.running())
    }

    fn status(&self, devices: u32) -> RemoteStatusResult {
        let active = self.running();
        RemoteStatusResult {
            enabled: active.is_some(),
            listen: active.map(|active| active.address.to_string()),
            connections: active.map_or(0, |active| active.peers.registry().active_count()),
            devices,
        }
    }

    fn retire(&mut self, active: Active) {
        self.retiring.retain(|generation| !generation.finished());
        self.retiring.push(active.stop());
    }
}

fn candidates(listen: SocketAddr) -> io::Result<Vec<String>> {
    if !listen.ip().is_unspecified() {
        return Ok(vec![listen.to_string()]);
    }
    let mut addresses: Vec<_> = if_addrs::get_if_addrs()?
        .into_iter()
        .map(|interface| interface.ip())
        .filter(|ip| ip.is_ipv4() == listen.is_ipv4() && reachable(*ip))
        .map(|ip| SocketAddr::new(ip, listen.port()).to_string())
        .collect();
    addresses.sort_unstable();
    addresses.dedup();
    Ok(addresses)
}

fn reachable(ip: IpAddr) -> bool {
    !ip.is_loopback()
        && !ip.is_unspecified()
        && match ip {
            IpAddr::V4(ip) => !ip.is_link_local(),
            IpAddr::V6(ip) => !ip.is_unicast_link_local(),
        }
}

fn device_count(store: &StoreHandle) -> Result<u32, RpcError> {
    let devices = store.with(|db| db.devices()).map_err(request_failed)?;
    Ok(u32::try_from(devices.len()).unwrap_or(u32::MAX))
}

fn write_config(path: &Path, config: &Config) -> io::Result<()> {
    if config.listen.is_none() && config.push_gateway.is_none() {
        return match fs::remove_file(path) {
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        };
    }
    if let Some(parent) = path.parent() {
        fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(parent)?;
    }
    let contents = toml::to_string(config).map_err(io::Error::other)?;
    let temporary = path.with_extension("toml.pending");
    let result = fs::write(&temporary, contents).and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        drop(fs::remove_file(temporary));
    }
    result
}

pub(crate) fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

fn request_failed(error: impl std::fmt::Display) -> RpcError {
    rpc_error(-32000, error.to_string())
}

fn rpc_error(code: i32, message: impl Into<String>) -> RpcError {
    RpcError {
        code,
        message: message.into(),
        data: None,
    }
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}
