//! Daemon-side shared wiki service.

pub(crate) mod curator;
pub(crate) mod curator_flow;
pub(crate) mod dial;
pub(crate) mod edits;
pub(crate) mod host_ref;
pub(crate) mod ingest;
pub(crate) mod migrate;
pub(crate) mod outbox;
pub(crate) mod refresh;
pub(crate) mod session;
pub(crate) mod triggers;

use std::collections::{BTreeMap, BTreeSet};
use std::io;
use std::net::{Shutdown, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::{Condvar, Mutex, Weak};

use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use krill_ai::wiki::share::format::{CuratorFile, HostFile, HostsFile};
use krill_core::remote::hosts::{Host, clean_name};
use krill_core::remote::load_or_create_identity;
use krill_ide::git::sync::{read_blob, rev_parse};
use krill_protocol::hosts::{HostSummary, ListenerState};
use krill_protocol::paths::SessionPaths;

use crate::server::Server;

pub(crate) const MAIN: &str = "refs/heads/main";
const MAX_METADATA_BYTES: usize = 16 * 1024;

/// Holds the synchronization state when a session enables sharing.
pub(crate) struct ShareService {
    server: Weak<Server>,
    repo: PathBuf,
    self_id: String,
    state: Mutex<State>,
    wake: Condvar,
}

#[derive(Default)]
struct State {
    stopping: bool,
    debouncing: bool,
    peers: BTreeMap<String, ActivePeer>,
    queued: BTreeSet<String>,
}

#[derive(Default)]
struct ActivePeer {
    socket: Option<TcpStream>,
    follow_up: Option<Host>,
}

struct Sharing {
    curator: CuratorFile,
    hosts: Vec<Host>,
}

impl ShareService {
    pub(crate) fn open(server: Weak<Server>, session: &str) -> io::Result<Option<Self>> {
        if session != "default" {
            return Ok(None);
        }
        let repo = crate::wiki::wiki_root()?;
        if !repo.join(".git").exists()
            || migrate::left(&repo)?
            || rev_parse(&repo, MAIN).map_err(io::Error::other)?.is_none()
        {
            return Ok(None);
        }
        let Some(owner) = server.upgrade() else {
            return Ok(None);
        };
        // Unshared repositories should not create a daemon identity.
        let Some(sharing) = sharing_at(&repo, MAIN)? else {
            return Ok(None);
        };
        let self_id = Host::id_for(&owner.remote_identity()?.public);
        if !sharing.includes(&self_id) {
            return Ok(None);
        }
        krill_ide::git::sync::require_version(krill_ide::git::sync::MIN_GIT)
            .map_err(io::Error::other)?;
        let service = Self {
            server,
            repo,
            self_id,
            state: Mutex::default(),
            wake: Condvar::new(),
        };
        service.sync_roster(&owner, &sharing, None)?;
        Ok(Some(service))
    }

    pub(crate) fn local_ref(&self) -> String {
        curator_flow::host_ref(&self.self_id)
    }

    /// Reads the current committed members and their last advertised listener information.
    pub(crate) fn roster_view(&self) -> io::Result<Option<Vec<HostSummary>>> {
        let Some(tip) = rev_parse(&self.repo, MAIN).map_err(io::Error::other)? else {
            return Ok(None);
        };
        let Some(sharing) = sharing_at(&self.repo, &tip)? else {
            return Ok(None);
        };
        if !sharing.includes(&self.self_id) {
            return Ok(None);
        }
        Ok(Some(
            sharing
                .hosts
                .into_iter()
                .map(|member| HostSummary {
                    curator: member.id == sharing.curator.host,
                    listener: self.peer_listener(&member.id),
                    id: member.id,
                    name: member.name,
                    last_sync_at: None,
                    unreachable_since: None,
                    removed: false,
                })
                .collect(),
        ))
    }

    fn peer_listener(&self, id: &str) -> ListenerState {
        if id == self.self_id {
            return ListenerState::Unknown;
        }
        let name = curator_flow::host_ref(id);
        let manifest = rev_parse(&self.repo, &name)
            .ok()
            .flatten()
            .and_then(|tip| metadata(&self.repo, &tip, "host.toml").ok().flatten())
            .and_then(|text| HostFile::parse(&text).ok());
        if manifest.is_some_and(|host| host.id == id && !host.addresses.is_empty()) {
            ListenerState::Enabled
        } else {
            ListenerState::Unknown
        }
    }

    pub(crate) fn restore_local_queue(&self, server: &Server) {
        if let Err(error) = curator_flow::restore_local_queue(server, &self.repo) {
            crate::runtime::diagnostic(format_args!(
                "cannot restore the local wiki queue: {}",
                error.message
            ));
        }
    }

    fn sync_roster(
        &self,
        server: &Server,
        sharing: &Sharing,
        previous: Option<&Sharing>,
    ) -> io::Result<()> {
        let (changed, removed) = server
            .store
            .with(|db| reconcile_roster(db, sharing, previous, &self.self_id))
            .map_err(io::Error::other)?;
        let state = self.lock();
        for socket in removed
            .iter()
            .filter_map(|id| state.peers.get(id)?.socket.as_ref())
        {
            drop(socket.shutdown(Shutdown::Both));
        }
        drop(state);
        if changed {
            server
                .runtime
                .publish_domain(crate::runtime::DomainEvent::HostsChanged);
        }
        Ok(())
    }
}

fn reconcile_roster(
    db: &krill_core::store::Store,
    sharing: &Sharing,
    previous: Option<&Sharing>,
    self_id: &str,
) -> Result<(bool, Vec<String>), krill_core::store::StoreError> {
    let current = db.hosts()?;
    let mut changed = false;
    let mut removed = Vec::new();
    for host in &current {
        if previous.is_some_and(|old| old.includes(&host.id))
            && !sharing.includes(&host.id)
            && db.remove_host(&host.id, crate::remote::now())?
        {
            changed = true;
            removed.push(host.id.clone());
        }
    }
    for member in sharing.hosts.iter().filter(|member| member.id != self_id) {
        let mut member = member.clone();
        if let Some(known) = current.iter().find(|item| item.id == member.id) {
            let added = previous.is_some_and(|old| !old.includes(&member.id));
            if known.removed_at.is_some() && !added {
                continue;
            }
            member.addresses.clone_from(&known.addresses);
            member.paired_at = known.paired_at;
            if member == *known {
                continue;
            }
        }
        db.upsert_host(&member)?;
        changed = true;
    }
    Ok((changed, removed))
}

impl Sharing {
    fn includes(&self, id: &str) -> bool {
        self.hosts.iter().any(|host| host.id == id)
    }
}

/// Checks the default session's committed sharing metadata for the local participant.
pub(crate) fn is_enabled(repo: &Path, session: &str, self_id: &str) -> io::Result<bool> {
    if session != "default" || !repo.join(".git").exists() {
        return Ok(false);
    }
    if migrate::left(repo)? {
        return Ok(false);
    }
    let Some(main) = rev_parse(repo, MAIN).map_err(io::Error::other)? else {
        return Ok(false);
    };
    Ok(sharing_at(repo, &main)?.is_some_and(|state| state.includes(self_id)))
}

/// Identifies the local participant without creating an identity for standalone wikis.
pub(crate) fn local_participant(repo: &Path, paths: &SessionPaths) -> io::Result<Option<String>> {
    let session = paths.root.file_name().and_then(std::ffi::OsStr::to_str);
    let identity = paths.remote_identity();
    if session != Some("default") || !repo.join(".git").exists() || !identity.try_exists()? {
        return Ok(None);
    }
    let id = Host::id_for(&load_or_create_identity(&identity)?.public);
    Ok(is_enabled(repo, "default", &id)?.then_some(id))
}

/// Reads the committed roster after checking that this wiki is shared.
pub(crate) fn roster_at(repo: &Path, commit: &str) -> io::Result<HostsFile> {
    let roster = metadata(repo, commit, ".krill/hosts.toml")?
        .ok_or_else(|| invalid("missing shared wiki roster"))?;
    HostsFile::parse(&roster).map_err(io::Error::other)
}

fn host_folders(roster: &HostsFile) -> BTreeMap<String, String> {
    let entries: Vec<_> = roster
        .hosts
        .iter()
        .zip(0_i64..)
        .map(|(entry, order)| (entry.id.clone(), entry.name.clone(), order))
        .collect();
    krill_ai::wiki::share::names::assign_folders(&entries)
}

fn sharing_at(repo: &Path, commit: &str) -> io::Result<Option<Sharing>> {
    let Some(curator) = metadata(repo, commit, ".krill/curator.toml")? else {
        return Ok(None);
    };
    let curator = CuratorFile::parse(&curator).map_err(io::Error::other)?;
    let roster = roster_at(repo, commit)?;
    let mut ids = BTreeSet::new();
    let mut names = BTreeSet::new();
    let mut hosts = Vec::new();
    for entry in roster.hosts {
        let key = STANDARD
            .decode(&entry.public_key)
            .or_else(|_| URL_SAFE_NO_PAD.decode(&entry.public_key))
            .map_err(io::Error::other)?;
        let public_key = key
            .try_into()
            .map_err(|_| invalid("invalid host key length"))?;
        if Host::id_for(&public_key) != entry.id
            || clean_name(&entry.name).is_none()
            || !ids.insert(entry.id.clone())
            || !names.insert(entry.name.clone())
        {
            return Err(invalid("invalid or duplicate host in shared wiki roster"));
        }
        hosts.push(Host {
            id: entry.id,
            name: entry.name,
            public_key,
            addresses: Vec::new(),
            paired_at: crate::remote::now(),
            removed_at: None,
        });
    }
    if curator.epoch == 0 || !ids.contains(&curator.host) {
        return Err(invalid("wiki curator missing from host roster"));
    }
    Ok(Some(Sharing { curator, hosts }))
}

fn metadata(repo: &Path, commit: &str, path: &str) -> io::Result<Option<String>> {
    read_blob(repo, commit, path, MAX_METADATA_BYTES)
        .map_err(io::Error::other)?
        .map(|bytes| String::from_utf8(bytes).map_err(io::Error::other))
        .transpose()
}

fn invalid(message: &'static str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}
