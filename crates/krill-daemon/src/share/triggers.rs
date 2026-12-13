//! Event-driven synchronization triggers and retries.

use std::io;
use std::net::{Shutdown, TcpStream};
use std::sync::{Arc, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant};

use krill_ai::wiki::share::plan::{give_up, retry_after};
use krill_core::remote::hosts::Host;

use crate::bots::clock::wall_ms;
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::Server;

use super::session::{ShareError, SyncOutcome, replicated, send_plan, tips};
use super::{ShareService, State};

pub(super) const DEBOUNCE: Duration = Duration::from_secs(2);

impl ShareService {
    /// Makes one attempt to every shared wiki participant with a registered address.
    pub(crate) fn on_start(self: &Arc<Self>) {
        self.dispatch(true, None);
    }

    /// Coalesces local replicated ref updates into one synchronization round.
    pub(crate) fn on_local_ref_changed(self: &Arc<Self>, name: &str) {
        if !replicated(name) {
            return;
        }
        let mut state = self.lock();
        if state.stopping || state.debouncing {
            return;
        }
        state.debouncing = true;
        let service = Arc::clone(self);
        if let Err(error) = thread::Builder::new()
            .name("wiki-sync-debounce".into())
            .spawn(move || service.run_debounce())
        {
            state.debouncing = false;
            diagnostic(format_args!("cannot schedule wiki sync: {error}"));
        }
    }

    fn run_debounce(self: &Arc<Self>) {
        let until = Instant::now() + DEBOUNCE;
        let state = self.lock();
        let state = self
            .wake
            .wait_timeout_while(state, DEBOUNCE, |state| {
                !state.stopping && Instant::now() < until
            })
            .unwrap_or_else(PoisonError::into_inner)
            .0;
        let stopping = state.stopping;
        drop(state);
        if !stopping {
            self.dispatch(false, None);
        }
        self.lock().debouncing = false;
        self.wake.notify_all();
    }

    /// Schedules relays to peers still missing an accepted commit.
    pub(super) fn relay(self: &Arc<Self>, from: &str) {
        self.dispatch(false, Some(from));
    }

    fn dispatch(self: &Arc<Self>, startup: bool, from: Option<&str>) {
        let Some(server) = self.server.upgrade() else {
            return;
        };
        let result = server.store.with(|db| db.hosts());
        let peers = match result {
            Ok(peers) => peers,
            Err(error) => {
                diagnostic(format_args!("cannot list wiki sync peers: {error}"));
                return;
            }
        };
        let mut dialable = peers
            .into_iter()
            .filter(|host| {
                host.removed_at.is_none()
                    && !host.addresses.is_empty()
                    && Some(host.id.as_str()) != from
            })
            .peekable();
        if dialable.peek().is_none() {
            return;
        }
        let sharing = match self.current_sharing() {
            Ok(sharing) => sharing,
            Err(error) => {
                diagnostic(format_args!(
                    "cannot read committed wiki sync roster: {error}"
                ));
                return;
            }
        };
        for peer in dialable.filter(|host| sharing.includes(&host.id)) {
            self.launch(peer, startup);
        }
    }

    pub(super) fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(super) fn reserve(self: &Arc<Self>, id: &str) -> io::Result<Permit<'_>> {
        self.reserve_peer(id, None)
    }

    fn reserve_peer(self: &Arc<Self>, id: &str, outbound: Option<&Host>) -> io::Result<Permit<'_>> {
        let mut state = self.lock();
        if outbound.is_some() && state.queued.remove(id) {
            self.wake.notify_all();
        }
        if state.stopping {
            return Err(io::ErrorKind::Interrupted.into());
        }
        if let Some(active) = state.peers.get_mut(id) {
            if let Some(peer) = outbound {
                active.follow_up = Some(peer.clone());
            }
            return Err(io::Error::new(
                io::ErrorKind::WouldBlock,
                "wiki sync peer busy",
            ));
        }
        drop(
            state
                .peers
                .insert(id.to_owned(), super::ActivePeer::default()),
        );
        Ok(Permit {
            share: self,
            id: id.to_owned(),
        })
    }

    fn launch(self: &Arc<Self>, peer: Host, startup: bool) {
        {
            let mut state = self.lock();
            if state.stopping {
                return;
            }
            if let Some(active) = state.peers.get_mut(&peer.id) {
                active.follow_up = Some(peer);
                return;
            }
            if !state.queued.insert(peer.id.clone()) {
                return;
            }
        }
        let id = peer.id.clone();
        let service = Arc::clone(self);
        if let Err(error) = thread::Builder::new()
            .name("wiki-sync".into())
            .spawn(move || service.run_worker(&peer, startup))
        {
            let _removed = self.lock().queued.remove(&id);
            self.wake.notify_all();
            diagnostic(format_args!("cannot start wiki sync: {error}"));
        }
    }

    fn run_worker(self: &Arc<Self>, peer: &Host, startup: bool) {
        let result = if startup {
            self.sync_with(peer)
        } else {
            self.try_peer(peer, false)
        };
        if let Err(error) = result
            && !matches!(
                error.kind(),
                io::ErrorKind::WouldBlock | io::ErrorKind::Interrupted
            )
        {
            diagnostic(format_args!("wiki sync with {}: {error}", peer.id));
        }
    }

    /// Attempts one authenticated exchange with the given peer.
    pub(crate) fn sync_with(self: &Arc<Self>, peer: &Host) -> Result<SyncOutcome, ShareError> {
        self.try_peer(peer, true)
    }

    fn try_peer(self: &Arc<Self>, peer: &Host, startup: bool) -> Result<SyncOutcome, ShareError> {
        // Opposite dial directions do not retry in lockstep after simultaneous starts.
        if self.self_id > peer.id {
            thread::sleep(Duration::from_millis(200));
        }
        let permit = self.reserve_peer(&peer.id, Some(peer))?;
        let Some(server) = self.server.upgrade() else {
            return Err(io::ErrorKind::NotConnected.into());
        };
        if !startup && !self.has_pending(&server, peer)? {
            Self::clear_retry(&server, peer)?;
            return Ok(SyncOutcome::default());
        }
        let result = self.sync_with_reserved(&server, peer, &permit);
        if result.is_err() {
            let pending = self.has_pending(&server, peer)?;
            Self::record_failure(&server, peer, pending)?;
        }
        result
    }

    fn has_pending(&self, server: &Server, peer: &Host) -> io::Result<bool> {
        let _wiki = server.wiki.lock_existing(self.repo.clone());
        if !self
            .current_sharing()
            .is_ok_and(|sharing| sharing.includes(&peer.id))
        {
            return Ok(false);
        }
        let mine = tips(&self.repo)?;
        let saved = server
            .store
            .with(|db| db.peer_sync(&peer.id))
            .map_err(io::Error::other)?;
        Ok(!send_plan(&self.repo, &mine, &saved.tips)?.refs.is_empty())
    }

    fn record_failure(server: &Server, peer: &Host, pending: bool) -> io::Result<()> {
        let now = wall_ms();
        server
            .store
            .with(|db| {
                let mut state = db.peer_sync(&peer.id)?;
                state.last_try_at = Some(now);
                let since = *state.unreachable_since.get_or_insert(now);
                let seconds =
                    u32::try_from(retry_after(state.backoff_secs.map(u64::from))).unwrap_or(1_800);
                state.backoff_secs = pending.then_some(seconds);
                let delay = i64::from(seconds) * 1_000;
                state.retry_at =
                    (pending && !give_up(since, now)).then(|| now.saturating_add(delay));
                db.save_peer_sync(&peer.id, &state)
            })
            .map_err(io::Error::other)?;
        server.runtime.publish_domain(DomainEvent::HostsChanged);
        server.clock.rearm();
        Ok(())
    }

    fn clear_retry(server: &Server, peer: &Host) -> io::Result<()> {
        server
            .store
            .with(|db| {
                let mut state = db.peer_sync(&peer.id)?;
                state.retry_at = None;
                state.backoff_secs = None;
                db.save_peer_sync(&peer.id, &state)
            })
            .map_err(io::Error::other)?;
        server.clock.rearm();
        Ok(())
    }

    pub(super) fn due(self: &Arc<Self>, server: &Server, now: i64) -> io::Result<()> {
        let peers = server
            .store
            .with(|db| {
                let due = db.take_due_sync_retries(now)?;
                Ok(db
                    .hosts()?
                    .into_iter()
                    .filter(|host| host.removed_at.is_none() && due.contains(&host.id))
                    .collect::<Vec<_>>())
            })
            .map_err(io::Error::other)?;
        for peer in peers {
            self.launch(peer, false);
        }
        Ok(())
    }

    /// Cancels socket I/O and waits for short-lived workers to release the server.
    pub(crate) fn shutdown(&self) {
        let mut state = self.lock();
        state.stopping = true;
        for socket in state.peers.values().filter_map(|peer| peer.socket.as_ref()) {
            drop(socket.shutdown(Shutdown::Both));
        }
        self.wake.notify_all();
        drop(
            self.wake
                .wait_while(state, |state| {
                    state.debouncing || !state.peers.is_empty() || !state.queued.is_empty()
                })
                .unwrap_or_else(PoisonError::into_inner),
        );
    }
}

pub(super) struct Permit<'a> {
    share: &'a Arc<ShareService>,
    id: String,
}

impl Permit<'_> {
    pub(super) fn attach(&self, socket: TcpStream) -> io::Result<()> {
        let mut state = self.share.lock();
        if state.stopping {
            return Err(io::ErrorKind::Interrupted.into());
        }
        if let Some(entry) = state.peers.get_mut(&self.id) {
            entry.socket = Some(socket);
        }
        Ok(())
    }
}

impl Drop for Permit<'_> {
    fn drop(&mut self) {
        let active = self.share.lock().peers.remove(&self.id);
        if let Some(peer) = active.and_then(|active| active.follow_up) {
            self.share.launch(peer, false);
        }
        self.share.wake.notify_all();
    }
}

pub(crate) fn on_due(server: &Server, now: i64) {
    if let Some(service) = server.share_service()
        && let Err(error) = service.due(server, now)
    {
        diagnostic(format_args!("cannot handle wiki sync retries: {error}"));
    }
}
