//! Authenticated host synchronization sessions.

use std::cell::RefCell;
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use krill_ai::wiki::index::is_indexed_page;
use krill_ai::wiki::ledger;
use krill_ai::wiki::share::format::HostFile;
use krill_ai::wiki::share::plan::{self, SendPlan};
use krill_ai::wiki::share::rules::{Acceptance, EpochPair, RefKind, accept as accept_ref};
use krill_core::remote::hosts::Host;
use krill_ide::git::sync;
use krill_protocol::hosts::MAX_HOSTS;
use krill_protocol::remote::Intro;
use krill_protocol::sync::{
    MAX_SYNC_SESSION_BYTES, RefRejection, RefTip, SYNC_CHUNK_BYTES, SyncControl, SyncHello,
};
use krill_protocol::wiki::Branch;
use sha2::{Digest, Sha256};

use crate::bots::clock::wall_ms;
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::Server;
use crate::wiki::Wiki;

use super::curator;
use super::curator_flow::SharedWiki;
use super::dial::{self, HostChannel, HostFrame, HostTarget};
use super::refresh::{MovedRef, apply_received};
use super::triggers::Permit;
use super::{MAIN, ShareService, Sharing, invalid, metadata, sharing_at};

const MAX_REFS: usize = 1 + 2 * MAX_HOSTS;
const DIAL_TIMEOUT: Duration = Duration::from_secs(3);
const SESSION_TIMEOUT: Duration = Duration::from_mins(2);

pub(crate) type ShareError = io::Error;

#[derive(Default)]
pub(crate) struct SyncOutcome {
    pub(crate) sent: Vec<RefTip>,
    pub(crate) received: Vec<MovedRef>,
    pub(crate) peer_pending_batch: Option<i64>,
}

#[expect(
    clippy::needless_pass_by_value,
    reason = "the listener transfers its authenticated peer and channel"
)]
pub(crate) fn accept(server: &Server, peer: Host, mut channel: HostChannel) {
    let Some(service) = server.share_service() else {
        channel.close();
        return;
    };
    let result = service.accept_channel(server, &peer, &mut channel);
    if let Err(error) = result {
        notify_error(&mut channel, &error);
        diagnostic(format_args!("incoming wiki sync from {}: {error}", peer.id));
    }
    channel.close();
}

impl ShareService {
    pub(super) fn sync_with_reserved(
        self: &Arc<Self>,
        server: &Server,
        peer: &Host,
        permit: &Permit<'_>,
    ) -> Result<SyncOutcome, ShareError> {
        Self::require_peer(server, peer)?;
        let identity = server.remote_identity()?;
        let target = HostTarget {
            key: peer.public_key,
            addresses: peer.addresses.clone(),
        };
        let mut channel = dial::connect(&target, &identity, Intro::ResumeHost, DIAL_TIMEOUT)?;
        channel.begin_sync(SESSION_TIMEOUT);
        permit.attach(channel.socket_handle()?)?;
        let result = self.run(server, peer, &mut channel, true);
        if let Err(error) = &result {
            notify_error(&mut channel, error);
        }
        channel.close();
        result
    }

    fn accept_channel(
        self: &Arc<Self>,
        server: &Server,
        peer: &Host,
        channel: &mut HostChannel,
    ) -> Result<SyncOutcome, ShareError> {
        let permit = self.reserve(&peer.id)?;
        channel.begin_sync(SESSION_TIMEOUT);
        permit.attach(channel.socket_handle()?)?;
        self.run(server, peer, channel, false)
    }

    fn run(
        self: &Arc<Self>,
        server: &Server,
        peer: &Host,
        channel: &mut HostChannel,
        dialing: bool,
    ) -> Result<SyncOutcome, ShareError> {
        let (mine, prepared_edits) = self.hello(server, peer)?;
        if dialing {
            channel.send_control(&SyncControl::Hello(mine.clone()))?;
        }
        let theirs = read_hello(channel, peer)?;
        if !dialing {
            channel.send_control(&SyncControl::Hello(mine.clone()))?;
        }

        // Both send plans must see the object database as it was at Hello.
        let outgoing = self.prepare_send(server, &mine.refs, &theirs.refs)?;
        let mut exchange = Exchange::new(self, server, peer, &theirs, outgoing);
        if dialing {
            exchange.send(channel)?;
            exchange.receive(channel)?;
        } else {
            exchange.receive(channel)?;
            exchange.send(channel)?;
        }
        self.record_success(server, peer, &theirs, exchange.known, &mut exchange.outcome)?;
        if prepared_edits {
            self.relay(&peer.id);
        }
        Ok(exchange.outcome)
    }

    fn hello(&self, server: &Server, peer: &Host) -> io::Result<(SyncHello, bool)> {
        Self::require_peer(server, peer)?;
        super::host_ref::export_before_sync(server, &self.repo);
        let _memory = crate::bots::memory::lock(server);
        let wiki = server.wiki.lock_existing(self.repo.clone());
        let prepared_edits =
            super::edits::prepare_sync(server, &wiki, &peer.id).unwrap_or_else(|error| {
                super::edits::report(Err(error));
                true
            });
        let refs = tips(&self.repo)?;
        let sharing = self.current_sharing()?;
        let pending_batch = if sharing.curator.host == self.self_id {
            server
                .store
                .with(|db| db.tx(ledger::pending_batch))
                .map_err(io::Error::other)?
        } else {
            None
        };
        Ok((
            SyncHello {
                host_id: self.self_id.clone(),
                refs,
                pending_batch,
            },
            prepared_edits,
        ))
    }

    pub(super) fn current_sharing(&self) -> io::Result<Sharing> {
        sharing_at(&self.repo, MAIN)?
            .filter(|sharing| sharing.includes(&self.self_id))
            .ok_or_else(|| invalid("wiki sharing is disabled"))
    }

    fn require_peer(server: &Server, peer: &Host) -> io::Result<()> {
        if server
            .store
            .with(|db| db.host_by_key(&peer.public_key))
            .map_err(io::Error::other)?
            .is_none()
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok(())
    }

    fn prepare_send(
        &self,
        server: &Server,
        mine: &[RefTip],
        theirs: &[RefTip],
    ) -> io::Result<Outgoing> {
        let _wiki = server.wiki.lock_existing(self.repo.clone());
        let plan = send_plan(&self.repo, mine, theirs)?;
        if plan.refs.is_empty() {
            return Ok(Outgoing::default());
        }
        // Ref changes outside this bundle are picked up by the next exchange.
        let current = tips(&self.repo)?;
        if mine
            .iter()
            .filter(|tip| plan.refs.contains(&tip.name))
            .any(|tip| !current.contains(tip))
        {
            return Err(io::Error::other("wiki refs changed after Hello"));
        }
        Outgoing::prepare(&self.repo, mine, &plan)
    }

    fn record_success(
        &self,
        server: &Server,
        peer: &Host,
        hello: &SyncHello,
        tips: BTreeMap<String, String>,
        outcome: &mut SyncOutcome,
    ) -> io::Result<()> {
        let now = wall_ms();
        let sharing = sharing_at(&self.repo, MAIN)?;
        let curator = sharing.is_some_and(|sharing| sharing.curator.host == peer.id);
        server
            .store
            .with(|db| {
                let mut state = db.peer_sync(&peer.id)?;
                state.last_ok_at = Some(now);
                state.last_try_at = Some(now);
                state.retry_at = None;
                state.backoff_secs = None;
                state.unreachable_since = None;
                state.tips = tips
                    .into_iter()
                    .map(|(name, commit)| RefTip { name, commit })
                    .collect();
                if curator {
                    state.curator_pending_batch = hello.pending_batch;
                    state.curator_seen_at = Some(now);
                }
                db.save_peer_sync(&peer.id, &state)
            })
            .map_err(io::Error::other)?;
        outcome.peer_pending_batch = if curator { hello.pending_batch } else { None };
        server.runtime.publish_domain(DomainEvent::HostsChanged);
        server.clock.rearm();
        Ok(())
    }

    /// Receives the applied refs after the wiki lock has been released.
    pub(super) fn after_received(
        self: &Arc<Self>,
        server: &Server,
        peer: &Host,
        moved: &[MovedRef],
    ) {
        server.runtime.publish_domain(DomainEvent::WikiSynced {
            refs: moved.iter().map(|item| item.name.clone()).collect(),
        });
        self.relay(&peer.id);
    }
}

struct Exchange<'a> {
    service: &'a Arc<ShareService>,
    server: &'a Server,
    peer: &'a Host,
    hello: &'a SyncHello,
    outgoing: Outgoing,
    known: BTreeMap<String, String>,
    outcome: SyncOutcome,
}

impl<'a> Exchange<'a> {
    fn new(
        service: &'a Arc<ShareService>,
        server: &'a Server,
        peer: &'a Host,
        hello: &'a SyncHello,
        outgoing: Outgoing,
    ) -> Self {
        Self {
            service,
            server,
            peer,
            hello,
            outgoing,
            known: hello
                .refs
                .iter()
                .map(|tip| (tip.name.clone(), tip.commit.clone()))
                .collect(),
            outcome: SyncOutcome::default(),
        }
    }

    fn send(&mut self, channel: &mut HostChannel) -> io::Result<()> {
        self.outgoing.send(channel, || {
            ShareService::require_peer(self.server, self.peer)
        })?;
        let SyncControl::Done { accepted, rejected } = control(channel)? else {
            return Err(invalid("expected wiki sync acknowledgement"));
        };
        validate_tips(&accepted)?;
        if rejected.len() > MAX_REFS || accepted.iter().any(|tip| !self.outgoing.refs.contains(tip))
        {
            return Err(invalid("invalid wiki sync acknowledgement"));
        }
        for tip in accepted {
            drop(self.known.insert(tip.name, tip.commit));
        }
        if !rejected.is_empty() {
            diagnostic(format_args!(
                "wiki sync rejected refs from {}: {rejected:?}",
                self.peer.id
            ));
        }
        self.outcome.sent.clone_from(&self.outgoing.refs);
        Ok(())
    }

    fn receive(&mut self, channel: &mut HostChannel) -> io::Result<()> {
        let Some(bundle) = receive_bundle(&self.service.repo, channel, MAX_SYNC_SESSION_BYTES)?
        else {
            return channel.send_control(&Receipt::default().done());
        };
        let mut receipt =
            self.service
                .install_bundle(self.server, self.peer, self.hello, &bundle)?;
        self.outcome.received.append(&mut receipt.moved);
        for reference in &receipt.local_refs {
            self.service.on_local_ref_changed(reference);
        }
        let result = channel.send_control(&receipt.done());
        if !self.outcome.received.is_empty() {
            self.service
                .after_received(self.server, self.peer, &self.outcome.received);
        }
        result
    }
}

fn read_hello(channel: &mut HostChannel, peer: &Host) -> io::Result<SyncHello> {
    let SyncControl::Hello(hello) = control(channel)? else {
        return Err(invalid("expected sync Hello"));
    };
    if hello.host_id != peer.id || hello.pending_batch.is_some_and(|batch| batch <= 0) {
        return Err(invalid("invalid sync Hello"));
    }
    validate_tips(&hello.refs)?;
    Ok(hello)
}

fn validate_tips(tips: &[RefTip]) -> io::Result<()> {
    let mut names = BTreeSet::new();
    if tips.len() > MAX_REFS
        || tips.iter().any(|tip| {
            tip.name.len() > 128
                || !replicated(&tip.name)
                || !names.insert(tip.name.as_str())
                || !matches!(tip.commit.len(), 40 | 64)
                || !tip
                    .commit
                    .bytes()
                    .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        })
    {
        return Err(invalid("invalid sync ref tips"));
    }
    Ok(())
}

pub(super) fn replicated(name: &str) -> bool {
    matches!(
        RefKind::classify(name, ""),
        RefKind::Main | RefKind::Host { .. } | RefKind::Legacy { .. }
    )
}

pub(super) fn tips(repo: &Path) -> io::Result<Vec<RefTip>> {
    let refs = sync::list_refs(
        repo,
        &[MAIN, "refs/krill/hosts", "refs/krill/legacy"],
        MAX_REFS,
    )
    .map_err(io::Error::other)?;
    let refs: Vec<_> = refs
        .into_iter()
        .filter(|(name, _)| replicated(name))
        .map(|(name, commit)| RefTip { name, commit })
        .collect();
    validate_tips(&refs)?;
    Ok(refs)
}

pub(super) fn send_plan(repo: &Path, mine: &[RefTip], theirs: &[RefTip]) -> io::Result<SendPlan> {
    let failure = RefCell::new(None);
    let checked = |result: Result<bool, krill_ide::git::GitError>| match result {
        Ok(value) => value,
        Err(error) => {
            drop(failure.replace(Some(error)));
            false
        }
    };
    let plan = plan::to_send(
        mine,
        theirs,
        |sha| checked(sync::has_commit(repo, sha)),
        |old, new| checked(sync::is_ancestor(repo, old, new)),
    );
    if let Some(error) = failure.into_inner() {
        return Err(io::Error::other(error));
    }
    Ok(plan)
}

#[derive(Default)]
struct Outgoing {
    file: Option<Scratch>,
    refs: Vec<RefTip>,
}

impl Outgoing {
    fn prepare(repo: &Path, mine: &[RefTip], plan: &SendPlan) -> io::Result<Self> {
        let refs: Vec<_> = mine
            .iter()
            .filter(|tip| plan.refs.contains(&tip.name))
            .cloned()
            .collect();
        // Git drops an entire ref when its tip is reachable from any exclusion,
        // including a new legacy name pointing at history advertised through main.
        let mut exclude = Vec::new();
        for candidate in &plan.not {
            if !covers_tip(repo, candidate, &refs)? {
                exclude.push(candidate.as_str());
            }
        }
        let file = Scratch::new(repo)?;
        let names: Vec<_> = refs.iter().map(|tip| tip.name.as_str()).collect();
        if !sync::bundle_create(repo, &file.path, &names, &exclude).map_err(io::Error::other)? {
            return Err(invalid("empty wiki sync bundle for advertised refs"));
        }
        Ok(Self {
            file: Some(file),
            refs,
        })
    }

    fn send(
        &self,
        channel: &mut HostChannel,
        authorize: impl Fn() -> io::Result<()>,
    ) -> io::Result<()> {
        authorize()?;
        let Some(file) = &self.file else {
            return channel.send_control(&SyncControl::Nothing);
        };
        let mut file = File::open(&file.path)?;
        let bytes = file.metadata()?.len();
        check_size(bytes, MAX_SYNC_SESSION_BYTES)?;
        channel.send_control(&SyncControl::BundleStart { bytes })?;
        let mut digest = Sha256::new();
        let mut buffer = vec![0; SYNC_CHUNK_BYTES];
        loop {
            let size = file.read(&mut buffer)?;
            if size == 0 {
                break;
            }
            let block = buffer
                .get(..size)
                .ok_or_else(|| invalid("invalid bundle read length"))?;
            authorize()?;
            digest.update(block);
            channel.send_chunk(block)?;
        }
        channel.send_control(&SyncControl::BundleEnd {
            sha256: hex(&digest.finalize()),
        })
    }
}

fn covers_tip(repo: &Path, excluded: &str, tips: &[RefTip]) -> io::Result<bool> {
    for tip in tips {
        if excluded == tip.commit
            || sync::is_ancestor(repo, &tip.commit, excluded).map_err(io::Error::other)?
        {
            return Ok(true);
        }
    }
    Ok(false)
}

struct Scratch {
    id: String,
    path: PathBuf,
}

impl Scratch {
    fn new(repo: &Path) -> io::Result<Self> {
        let dir = krill_ide::git::common_dir(repo)
            .map_err(io::Error::other)?
            .join("krill-incoming");
        crate::platform::private_dir(&dir)?;
        let mut random = [0; 16];
        getrandom::fill(&mut random).map_err(|error| io::Error::other(error.to_string()))?;
        let id = hex(&random);
        Ok(Self {
            path: dir.join(format!("{id}.bundle")),
            id,
        })
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_file(&self.path)
            && error.kind() != io::ErrorKind::NotFound
        {
            diagnostic(format_args!("cannot remove wiki sync bundle: {error}"));
        }
    }
}

fn control(channel: &mut HostChannel) -> io::Result<SyncControl> {
    match channel.recv()? {
        HostFrame::Control(SyncControl::Error { code }) => Err(io::Error::other(code)),
        HostFrame::Control(message) => Ok(message),
        HostFrame::Chunk(_) => Err(invalid("unexpected wiki sync chunk")),
    }
}

fn receive_bundle(
    repo: &Path,
    channel: &mut HostChannel,
    limit: u64,
) -> io::Result<Option<Scratch>> {
    let bytes = match control(channel)? {
        SyncControl::Nothing => return Ok(None),
        SyncControl::BundleStart { bytes } => bytes,
        _ => return Err(invalid("expected wiki sync bundle")),
    };
    check_size(bytes, limit)?;
    let scratch = Scratch::new(repo)?;
    let mut file = crate::platform::private_file(&scratch.path)?;
    let digest = copy_bundle(channel, &mut file, bytes)?;
    let SyncControl::BundleEnd { sha256 } = control(channel)? else {
        return Err(invalid("expected wiki sync bundle end"));
    };
    if sha256 != hex(&digest) {
        return Err(invalid("wiki sync bundle SHA-256 mismatch"));
    }
    file.flush()?;
    Ok(Some(scratch))
}

fn check_size(bytes: u64, limit: u64) -> io::Result<()> {
    if bytes == 0 || bytes > limit {
        return Err(invalid("wiki sync bundle exceeds the session limit"));
    }
    Ok(())
}

fn copy_bundle(
    channel: &mut HostChannel,
    file: &mut File,
    mut remaining: u64,
) -> io::Result<[u8; 32]> {
    let mut digest = Sha256::new();
    while remaining != 0 {
        let HostFrame::Chunk(chunk) = channel.recv()? else {
            return Err(invalid("expected wiki sync bundle chunk"));
        };
        let count = u64::try_from(chunk.len()).map_err(io::Error::other)?;
        if count == 0 || count > remaining {
            return Err(invalid("invalid wiki sync bundle length"));
        }
        file.write_all(&chunk)?;
        digest.update(&chunk);
        remaining -= count;
    }
    Ok(digest.finalize().into())
}

fn hex(bytes: &[u8]) -> String {
    use std::fmt::Write as _;

    let mut text = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        let _written = write!(&mut text, "{byte:02x}");
    }
    text
}

fn notify_error(channel: &mut HostChannel, error: &io::Error) {
    let code = match error.kind() {
        io::ErrorKind::WouldBlock => "wiki_sync_busy",
        io::ErrorKind::PermissionDenied => "wiki_sync_peer_removed",
        _ => "wiki_sync_failed",
    };
    drop(channel.send_control(&SyncControl::Error { code: code.into() }));
}

pub(super) fn reindex(server: &Server, branch: &Branch, root: &Path, paths: &[String]) {
    if paths.iter().any(|path| is_indexed_page(path))
        && let Err(error) = server.wiki.index.reindex_paths(branch, root, paths)
    {
        diagnostic(format_args!(
            "cannot refresh synchronized wiki index: {error}"
        ));
    }
}

#[derive(Default)]
struct Receipt {
    accepted: Vec<RefTip>,
    rejected: Vec<RefRejection>,
    moved: Vec<MovedRef>,
    local_refs: Vec<String>,
}

impl Receipt {
    fn reject(&mut self, name: String, reason: &str) {
        self.rejected.push(RefRejection {
            name,
            reason: reason.to_owned(),
        });
    }

    fn done(self) -> SyncControl {
        SyncControl::Done {
            accepted: self.accepted,
            rejected: self.rejected,
        }
    }
}

impl ShareService {
    fn install_bundle(
        &self,
        server: &Server,
        peer: &Host,
        hello: &SyncHello,
        file: &Scratch,
    ) -> io::Result<Receipt> {
        let _memory = crate::bots::memory::lock(server);
        let wiki = server.wiki.lock_existing(self.repo.clone());
        Self::require_peer(server, peer)?;
        let imported = Imported::new(&self.repo, hello, file)?;
        let migrated = super::migrate::accept_received(server, &wiki, peer, &imported.tips)?;
        let mut receipt = Receipt::default();
        for tip in &imported.tips {
            if let Err(error) = self.install_tip(server, tip, &mut receipt) {
                diagnostic(format_args!(
                    "cannot install synchronized ref {}: {error}",
                    tip.name
                ));
                receipt.reject(tip.name.clone(), "ref_install_failed");
            }
        }
        receipt.local_refs = self.refresh_received(server, &wiki, &mut receipt.moved);
        if migrated && !receipt.local_refs.iter().any(|name| name == MAIN) {
            receipt.local_refs.push(MAIN.to_owned());
        }
        Ok(receipt)
    }

    fn refresh_received(
        &self,
        server: &Server,
        wiki: &Wiki<'_>,
        moved: &mut [MovedRef],
    ) -> Vec<String> {
        if moved.is_empty() {
            return Vec::new();
        }
        let local = self.local_ref();
        let watched = [MAIN, local.as_str()];
        let previous = watched.map(|name| sync::rev_parse(&self.repo, name));
        let shared = match SharedWiki::for_wiki(wiki) {
            Ok(shared) => shared,
            Err(error) => {
                diagnostic(format_args!(
                    "cannot load received shared wiki: {}",
                    error.message
                ));
                None
            }
        };
        self.refresh_replica_edits(server, shared.as_ref(), moved);
        watched
            .into_iter()
            .zip(previous)
            .filter_map(|(name, previous)| {
                let current = sync::rev_parse(&self.repo, name).ok()?;
                (current != previous.ok()?).then(|| name.to_owned())
            })
            .collect()
    }

    fn refresh_replica_edits(
        &self,
        server: &Server,
        shared: Option<&SharedWiki>,
        moved: &mut [MovedRef],
    ) {
        let report = match shared {
            Some(shared) => super::refresh::apply_with_replica_edits(server, shared, moved),
            None => apply_received(&self.repo, moved, &BTreeSet::new()),
        };
        for failure in report.failures {
            diagnostic(format_args!("cannot refresh wiki sync worktree: {failure}"));
        }
        let Some(shared) = shared else { return };
        for (item, paths) in report.updated {
            if item.name != MAIN || report.main_changed {
                self.process_ref(server, shared, item, &paths);
            }
            if let RefKind::Host { id, .. } = RefKind::classify(&item.name, &self.self_id) {
                super::edits::report(super::edits::receive_host(server, shared, id, &item.new));
            }
        }
    }

    fn process_ref(&self, server: &Server, shared: &SharedWiki, item: &MovedRef, paths: &[String]) {
        let Some(root) = &item.worktree else { return };
        match RefKind::classify(&item.name, &self.self_id) {
            RefKind::Main => {
                reindex(server, &Branch::Shared, root, paths);
                super::curator_flow::receive_main(server, shared, paths);
                curator::receive_main(server, shared, item.old.as_deref(), &item.new);
            }
            RefKind::Host { id, .. } => {
                let Some(host) = shared.host(id) else { return };
                reindex(
                    server,
                    &Branch::Host {
                        name: host.name.clone(),
                    },
                    root,
                    paths,
                );
                if shared.is_curator()
                    && let Err(error) =
                        super::ingest::accepted_host(server, shared, id, &item.new, root)
                {
                    diagnostic(format_args!(
                        "cannot ingest wiki outbox from {id}: {}",
                        error.message
                    ));
                }
            }
            _ => {}
        }
    }

    fn install_tip(&self, server: &Server, tip: &RefTip, receipt: &mut Receipt) -> io::Result<()> {
        let kind = RefKind::classify(&tip.name, &self.self_id);
        let old = sync::rev_parse(&self.repo, &tip.name)
            .map_err(io::Error::other)?
            .map(|commit| RefTip {
                name: tip.name.clone(),
                commit,
            });
        if old.as_ref() == Some(tip) {
            receipt.accepted.push(tip.clone());
            return Ok(());
        }
        let prior = old.as_ref().map(|tip| tip.commit.as_str());
        let main = if kind == RefKind::Main {
            Some(MainUpdate::read(&self.repo, prior, &tip.commit)?)
        } else {
            None
        };
        let epochs = EpochPair {
            self_id: &self.self_id,
            old: main
                .as_ref()
                .and_then(|main| main.previous.as_ref())
                .map_or(0, |state| state.curator.epoch),
            new: main.as_ref().map_or(0, |main| main.next.curator.epoch),
        };
        let ff = prior
            .map(|old| sync::is_ancestor(&self.repo, old, &tip.commit))
            .transpose()
            .map_err(io::Error::other)?
            .unwrap_or(false);
        if kind == RefKind::Main
            && !ff
            && epochs.old == epochs.new
            && let Some(old) = prior
            && sync::is_ancestor(&self.repo, &tip.commit, old).map_err(io::Error::other)?
        {
            receipt.reject(tip.name.clone(), "already_ahead");
            return Ok(());
        }
        match accept_ref(kind, old.as_ref(), tip, ff, epochs) {
            Acceptance::Reject(reason) => {
                self.notice_displaced(server, prior, main.as_ref(), tip, reason);
                receipt.reject(tip.name.clone(), reason);
                return Ok(());
            }
            Acceptance::SplitDetected { orphan_ref } => {
                preserve(&self.repo, &orphan_ref, &tip.commit)?;
                curator::split(server, &orphan_ref, &tip.commit, epochs.old)?;
                receipt.reject(tip.name.clone(), "wiki_curator_split");
                diagnostic(format_args!("wiki curator split at epoch {}", epochs.old));
                return Ok(());
            }
            Acceptance::EpochTakeover { orphan_ref } => {
                if let Some(old) = prior {
                    preserve(&self.repo, &orphan_ref, old)?;
                }
            }
            Acceptance::FastForward | Acceptance::Create => {}
        }
        let moved = self.move_tip(server, kind, tip, prior, main.as_ref())?;
        receipt.accepted.push(tip.clone());
        receipt.moved.push(moved);
        Ok(())
    }

    fn notice_displaced(
        &self,
        server: &Server,
        prior: Option<&str>,
        main: Option<&MainUpdate>,
        tip: &RefTip,
        reason: &str,
    ) {
        if reason == "epoch_regressed"
            && let (Some(prior), Some(main)) = (prior, main)
            && main
                .previous
                .as_ref()
                .is_some_and(|state| state.curator.host == self.self_id)
            && let Err(error) =
                self.displaced_curator(server, prior, &tip.commit, &main.next.curator)
        {
            diagnostic(format_args!(
                "cannot report displaced curator history: {error}"
            ));
        }
    }

    fn move_tip(
        &self,
        server: &Server,
        kind: RefKind<'_>,
        tip: &RefTip,
        old: Option<&str>,
        main: Option<&MainUpdate>,
    ) -> io::Result<MovedRef> {
        if kind == RefKind::Main
            && krill_ide::git::current_branch(&self.repo)
                .map_err(io::Error::other)?
                .as_deref()
                != Some("main")
        {
            return Err(invalid("wiki worktree must be on main for synchronization"));
        }
        let worktree = match kind {
            RefKind::Main => Some(self.repo.clone()),
            RefKind::Host { id, .. } => super::refresh::host_worktree(&self.repo, id, old)?,
            _ => None,
        };
        let dirty = if let Some(path) = worktree.as_ref().filter(|path| path.exists()) {
            sync::replica_dirty_paths(path).map_err(io::Error::other)?
        } else {
            BTreeSet::new()
        };
        sync::update_ref(&self.repo, &tip.name, &tip.commit, old).map_err(io::Error::other)?;
        if let Some(main) = main {
            if let Err(error) = self.sync_roster(server, &main.next, main.previous.as_ref()) {
                diagnostic(format_args!("cannot apply wiki sync roster: {error}"));
            }
            if !main.next.includes(&self.self_id) {
                server.clock.set_share_retries(false);
            }
            if main.next.curator.host != self.self_id
                && main
                    .previous
                    .as_ref()
                    .is_some_and(|state| state.curator.host == self.self_id)
            {
                curator::demoted(server);
            }
        }
        if let RefKind::Host { id, .. } = kind
            && let Err(error) = self.update_addresses(server, id, &tip.commit)
        {
            diagnostic(format_args!("cannot update wiki peer addresses: {error}"));
        }
        Ok(MovedRef {
            name: tip.name.clone(),
            old: old.map(str::to_owned),
            new: tip.commit.clone(),
            worktree,
            dirty,
        })
    }

    fn update_addresses(&self, server: &Server, id: &str, commit: &str) -> io::Result<()> {
        let Some(text) = metadata(&self.repo, commit, "host.toml")? else {
            return Ok(());
        };
        let file = HostFile::parse(&text).map_err(io::Error::other)?;
        if file.id != id {
            return Err(invalid("host.toml ID differs from its ref"));
        }
        let changed = server
            .store
            .with(|db| {
                let Some(mut host) = db
                    .hosts()?
                    .into_iter()
                    .find(|host| host.id == id && host.removed_at.is_none())
                else {
                    return Ok(false);
                };
                if host.addresses == file.addresses {
                    return Ok(false);
                }
                host.addresses = file.addresses;
                db.upsert_host(&host)?;
                Ok(true)
            })
            .map_err(io::Error::other)?;
        if changed {
            server.runtime.publish_domain(DomainEvent::HostsChanged);
        }
        Ok(())
    }
}

struct MainUpdate {
    previous: Option<Sharing>,
    next: Sharing,
}

impl MainUpdate {
    fn read(repo: &Path, old: Option<&str>, commit: &str) -> io::Result<Self> {
        let previous = old.map(|old| sharing_at(repo, old)).transpose()?.flatten();
        let next =
            sharing_at(repo, commit)?.ok_or_else(|| invalid("missing wiki sharing metadata"))?;
        Ok(Self { previous, next })
    }
}

pub(super) fn preserve(repo: &Path, reference: &str, commit: &str) -> io::Result<()> {
    let current = sync::rev_parse(repo, reference).map_err(io::Error::other)?;
    if current.as_deref() != Some(commit) {
        sync::update_ref(repo, reference, commit, None).map_err(io::Error::other)?;
    }
    Ok(())
}

struct Imported<'a> {
    repo: &'a Path,
    staging: Vec<String>,
    tips: Vec<RefTip>,
}

impl<'a> Imported<'a> {
    fn new(repo: &'a Path, hello: &SyncHello, file: &Scratch) -> io::Result<Self> {
        sync::bundle_verify(repo, &file.path).map_err(io::Error::other)?;
        let mut tips: Vec<_> = sync::bundle_refs(repo, &file.path, MAX_REFS)
            .map_err(io::Error::other)?
            .into_iter()
            .filter(|(name, _)| replicated(name))
            .map(|(name, commit)| RefTip { name, commit })
            .collect();
        validate_tips(&tips)?;
        if tips.iter().any(|tip| !hello.refs.contains(tip)) {
            return Err(invalid("wiki bundle ref does not match Hello"));
        }
        // Main admits roster entries before their host refs resolve worktree names.
        tips.sort_by(|a, b| a.name.cmp(&b.name));
        let staging: Vec<_> = tips
            .iter()
            .enumerate()
            .map(|(i, _)| format!("refs/krill/incoming/{}/{i}", file.id))
            .collect();
        let mapping: Vec<_> = tips
            .iter()
            .zip(&staging)
            .map(|(tip, name)| (tip.name.clone(), name.clone()))
            .collect();
        let import = Self {
            repo,
            staging,
            tips,
        };
        sync::bundle_fetch(repo, &file.path, &mapping).map_err(io::Error::other)?;
        for (tip, stage) in import.tips.iter().zip(&import.staging) {
            if sync::rev_parse(repo, stage)
                .map_err(io::Error::other)?
                .as_deref()
                != Some(&tip.commit)
                || !sync::has_commit(repo, &tip.commit).map_err(io::Error::other)?
            {
                return Err(invalid("wiki bundle object differs from advertised commit"));
            }
        }
        Ok(import)
    }
}

impl Drop for Imported<'_> {
    fn drop(&mut self) {
        let staging: Vec<_> = self.staging.iter().map(String::as_str).collect();
        if let Err(error) = sync::delete_refs(self.repo, &staging) {
            diagnostic(format_args!("cannot clear staged wiki sync refs: {error}"));
        }
    }
}

/// Exchanges just the migration refs and stages downloaded refs in an isolated repository.
pub(super) fn migration_exchange(
    server: &Server,
    peer: &Host,
    source: &Path,
    stage: &Path,
    publish: &[&str],
) -> io::Result<()> {
    let identity = server.remote_identity()?;
    let mut channel = dial::connect(
        &HostTarget {
            key: peer.public_key,
            addresses: peer.addresses.clone(),
        },
        &identity,
        Intro::ResumeHost,
        DIAL_TIMEOUT,
    )?;
    channel.begin_sync(SESSION_TIMEOUT);
    // The curator records the exchange and releases its peer slot before closing.
    let result = migration_frames(server, peer, source, stage, publish, &mut channel)
        .and_then(|()| channel.wait_for_close());
    channel.close();
    result
}

fn migration_frames(
    server: &Server,
    peer: &Host,
    source: &Path,
    stage: &Path,
    publish: &[&str],
    channel: &mut HostChannel,
) -> io::Result<()> {
    let mut refs = tips(stage)?;
    let mut sending = Vec::new();
    for name in publish {
        let commit = sync::rev_parse(source, name)
            .map_err(io::Error::other)?
            .ok_or_else(|| invalid("migration ref is missing"))?;
        let tip = RefTip {
            name: (*name).to_owned(),
            commit,
        };
        refs.retain(|old| old.name != tip.name);
        refs.push(tip.clone());
        sending.push(tip);
    }
    validate_tips(&refs)?;
    channel.send_control(&SyncControl::Hello(SyncHello {
        host_id: Host::id_for(&server.remote_identity()?.public),
        refs,
        pending_batch: None,
    }))?;
    let theirs = read_hello(channel, peer)?;
    let plan = if sending.is_empty() {
        SendPlan::default()
    } else {
        send_plan(source, &sending, &theirs.refs)?
    };
    let outgoing = if plan.refs.is_empty() {
        Outgoing::default()
    } else {
        Outgoing::prepare(source, &sending, &plan)?
    };
    outgoing.send(channel, || ShareService::require_peer(server, peer))?;
    let SyncControl::Done { accepted, rejected } = control(channel)? else {
        return Err(invalid("expected migration acknowledgement"));
    };
    validate_tips(&accepted)?;
    if !rejected.is_empty() || outgoing.refs.iter().any(|tip| !accepted.contains(tip)) {
        return Err(invalid("the curator rejected a migration ref"));
    }
    receive_migration(stage, &theirs, channel)
}

fn receive_migration(stage: &Path, hello: &SyncHello, channel: &mut HostChannel) -> io::Result<()> {
    let mut receipt = Receipt::default();
    if let Some(file) = receive_bundle(stage, channel, MAX_SYNC_SESSION_BYTES)? {
        let imported = Imported::new(stage, hello, &file)?;
        for tip in &imported.tips {
            let old = sync::rev_parse(stage, &tip.name).map_err(io::Error::other)?;
            if let Some(old) = &old
                && (tip.name.starts_with("refs/krill/legacy/")
                    || !sync::is_ancestor(stage, old, &tip.commit).map_err(io::Error::other)?)
            {
                receipt.reject(tip.name.clone(), "not_fast_forward");
            } else {
                sync::update_ref(stage, &tip.name, &tip.commit, old.as_deref())
                    .map_err(io::Error::other)?;
                receipt.accepted.push(tip.clone());
            }
        }
    }
    channel.send_control(&receipt.done())
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::mpsc;
    use std::thread;
    use std::time::Duration;

    use crate::wiki::WikiService;

    #[test]
    fn local_ref_changes_use_one_transient_debounce_worker() {
        use std::sync::{Arc, Condvar, Mutex, Weak};
        use std::time::Instant;

        use super::{MAIN, ShareService};

        let service = Arc::new(ShareService {
            server: Weak::new(),
            repo: PathBuf::new(),
            self_id: String::new(),
            state: Mutex::default(),
            wake: Condvar::new(),
        });
        service.on_local_ref_changed("refs/heads/private");
        assert!(!service.lock().debouncing);
        let start = Instant::now();
        service.on_local_ref_changed(MAIN);
        assert!(service.lock().debouncing);
        service.on_local_ref_changed("refs/krill/hosts/h_fixture");
        assert!(service.lock().debouncing);
        let state = service
            .wake
            .wait_timeout_while(service.lock(), Duration::from_secs(5), |state| {
                state.debouncing
            })
            .unwrap()
            .0;
        assert!(!state.debouncing);
        assert!(state.peers.is_empty() && state.queued.is_empty());
        assert!(start.elapsed() >= Duration::from_secs(2));
    }

    #[test]
    fn sync_takes_wiki_lock() {
        let service = WikiService::new(PathBuf::from("unused-test-index"));
        let guard = service.lock_existing(PathBuf::from("existing-test-wiki"));
        let (started, called) = mpsc::channel();
        let (acquired, done) = mpsc::channel();
        thread::scope(|scope| {
            let service = &service;
            let _worker = scope.spawn(move || {
                started.send(()).unwrap();
                let _guard = service.lock_existing(PathBuf::from("existing-test-wiki"));
                acquired.send(()).unwrap();
            });
            called.recv_timeout(Duration::from_secs(1)).unwrap();
            assert_eq!(
                done.recv_timeout(Duration::from_millis(50)),
                Err(mpsc::RecvTimeoutError::Timeout)
            );
            drop(guard);
            done.recv_timeout(Duration::from_secs(1)).unwrap();
        });
    }
}
