//! Lazy wiki search index access with idle expiry.

use std::fs;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use base64::{
    Engine as _,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use krill_ai::wiki::WikiError;
use krill_ai::wiki::search::{Hit, SearchIndex};
use krill_ai::wiki::share::format::{CuratorFile, HostEntry, HostFile, HostsFile};
use krill_ai::wiki::share::names::host_id;
use krill_ide::git::{self, GitWorktree};
use krill_protocol::paths::SessionPaths;
use krill_protocol::wiki::Branch;

const IDLE_TIMEOUT: Duration = Duration::from_mins(5);
const MAX_METADATA_BYTES: usize = 64 * 1024;

/// A participating host with a registered local checkout of its wiki branch.
pub(crate) struct HostWorktree {
    /// Stable ID from the roster and the worktree's `host.toml`.
    pub(crate) id: String,
    /// RPC branch selector for this checkout.
    pub(crate) branch: Branch,
    /// Resolved worktree root under the configured hosts directory.
    pub(crate) root: PathBuf,
}

/// Resolves available host worktrees against the active shared wiki roster.
///
/// A standalone wiki returns `None`. A shared wiki may have no host checkouts yet.
///
/// # Errors
/// Returns an error when the active repository or installed worktrees cannot be inspected.
pub(crate) fn host_worktrees(
    wiki: &Path,
    paths: &SessionPaths,
) -> io::Result<Option<Vec<HostWorktree>>> {
    let Some(roster) = shared_roster(wiki, paths)? else {
        return Ok(None);
    };
    let hosts = match configured_hosts_root()?.canonicalize() {
        Ok(path) => path,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Some(Vec::new())),
        Err(error) => return Err(error),
    };
    let mut roots = Vec::new();
    for worktree in git::worktree_list(wiki).map_err(io::Error::other)? {
        if let Some(host) = resolve_worktree(&hosts, &worktree, &roster)? {
            if roots.iter().any(|root: &HostWorktree| root.id == host.id) {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidData,
                    "duplicate host wiki worktree",
                ));
            }
            roots.push(host);
        }
    }
    Ok(Some(roots))
}

fn shared_roster(wiki: &Path, paths: &SessionPaths) -> io::Result<Option<HostsFile>> {
    if paths.root.file_name().and_then(std::ffi::OsStr::to_str) != Some("default")
        || !wiki
            .join(".krill")
            .symlink_metadata()
            .is_ok_and(|metadata| metadata.is_dir())
        || git::current_branch(wiki)
            .map_err(io::Error::other)?
            .as_deref()
            != Some("main")
    {
        return Ok(None);
    }
    let wiki = wiki.canonicalize()?;
    let Some(commit) = git::sync::rev_parse(&wiki, "refs/heads/main").map_err(io::Error::other)?
    else {
        return Ok(None);
    };
    let Some(curator) = committed_metadata(&wiki, ".krill/curator.toml", &commit)?
        .and_then(|text| CuratorFile::parse(&text).ok())
    else {
        return Ok(None);
    };
    let Some(roster) = committed_metadata(&wiki, ".krill/hosts.toml", &commit)?
        .and_then(|text| HostsFile::parse(&text).ok())
    else {
        return Ok(None);
    };
    Ok((curator.epoch > 0 && valid_roster(&roster, &curator.host)).then_some(roster))
}

fn committed_metadata(wiki: &Path, path: &str, commit: &str) -> io::Result<Option<String>> {
    let bytes = match git::show(&wiki.join(path), commit) {
        Ok(bytes) => bytes,
        Err(error) if error.code() == krill_protocol::errors::NOT_FOUND => return Ok(None),
        Err(error) => return Err(io::Error::other(error)),
    };
    Ok((bytes.len() <= MAX_METADATA_BYTES)
        .then(|| String::from_utf8(bytes).ok())
        .flatten())
}

fn valid_roster(roster: &HostsFile, curator: &str) -> bool {
    roster.hosts.iter().any(|host| host.id == curator)
        && roster.hosts.iter().enumerate().all(|(index, host)| {
            let key = STANDARD
                .decode(&host.public_key)
                .or_else(|_| URL_SAFE_NO_PAD.decode(&host.public_key));
            key.ok()
                .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok())
                .is_some_and(|key| host.id == host_id(&key))
                && !host.name.trim().is_empty()
                && !host.name.chars().any(char::is_control)
                && !roster
                    .hosts
                    .iter()
                    .take(index)
                    .any(|other| other.id == host.id || other.name == host.name)
        })
}

fn configured_hosts_root() -> io::Result<PathBuf> {
    if let Some(dir) = std::env::var_os("KRILL_HOSTS_DIR").filter(|dir| !dir.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    let home = std::env::home_dir()
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "home directory is unknown"))?;
    Ok(home.join("krill/hosts"))
}

fn resolve_worktree(
    hosts: &Path,
    worktree: &GitWorktree,
    roster: &HostsFile,
) -> io::Result<Option<HostWorktree>> {
    if !worktree.detached || worktree.prunable.is_some() {
        return Ok(None);
    }
    let Ok(root) = worktree.path.canonicalize() else {
        return Ok(None);
    };
    if root.parent() != Some(hosts)
        || !worktree
            .path
            .symlink_metadata()
            .is_ok_and(|metadata| metadata.is_dir())
    {
        return Ok(None);
    }
    let Some(entry) = worktree_host(&root, roster)? else {
        return Ok(None);
    };
    Ok(Some(HostWorktree {
        id: entry.id.clone(),
        branch: Branch::Host {
            name: entry.name.clone(),
        },
        root,
    }))
}

fn worktree_host<'a>(root: &Path, roster: &'a HostsFile) -> io::Result<Option<&'a HostEntry>> {
    let file = root.join("host.toml");
    match file.symlink_metadata() {
        Ok(metadata) if metadata.is_file() => {}
        Ok(_) => return Ok(None),
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    }
    let mut text = String::new();
    let read = fs::File::open(file)?
        .take(MAX_METADATA_BYTES as u64 + 1)
        .read_to_string(&mut text)?;
    let host = (read <= MAX_METADATA_BYTES)
        .then(|| HostFile::parse(&text).ok())
        .flatten();
    // The roster name can change before the owner updates its own branch.
    Ok(host.and_then(|host| roster.hosts.iter().find(|entry| entry.id == host.id)))
}

/// Opens the search index on first use and closes it after inactivity.
///
/// Mirrors the session store handle: no file is opened and no thread runs until the first
/// request, and the timer thread exits as soon as it has closed the index.
pub(crate) struct IndexHandle {
    path: PathBuf,
    idle_timeout: Duration,
    shared: Arc<Shared>,
}

#[derive(Default)]
struct Shared {
    state: Mutex<State>,
    changed: Condvar,
}

#[derive(Default)]
struct State {
    cached: Option<Cached>,
    timer: Option<JoinHandle<()>>,
}

struct Cached {
    index: SearchIndex,
    last_used: Instant,
}

impl IndexHandle {
    /// Creates a handle for the index file at `path` without opening it.
    pub(crate) fn new(path: PathBuf) -> Self {
        Self::with_timeout(path, IDLE_TIMEOUT)
    }

    /// Creates a handle that closes the index after `idle_timeout` without requests.
    pub(crate) fn with_timeout(path: PathBuf, idle_timeout: Duration) -> Self {
        Self {
            path,
            idle_timeout,
            shared: Arc::new(Shared::default()),
        }
    }

    /// Opens the index if necessary and holds exclusive access while `f` runs.
    ///
    /// # Errors
    ///
    /// Returns an error if the index cannot be opened, its timer cannot start, or `f` fails.
    pub(crate) fn with<T>(
        &self,
        f: impl FnOnce(&mut SearchIndex) -> Result<T, WikiError>,
    ) -> Result<T, WikiError> {
        let mut state = self.shared.lock();
        let State { cached, timer } = &mut *state;
        let entry = if let Some(entry) = cached {
            entry
        } else {
            // The previous timer releases this lock only once it has closed the index.
            if let Some(previous) = timer.take() {
                drop(previous.join());
            }
            let index = SearchIndex::open(&self.path)?;
            *timer = Some(self.start_timer()?);
            cached.insert(Cached {
                index,
                last_used: Instant::now(),
            })
        };
        let result = f(&mut entry.index);
        entry.last_used = Instant::now();
        self.shared.changed.notify_one();
        result
    }

    /// Refreshes available branches and searches them together under the index lock.
    ///
    /// # Errors
    /// Returns an error when a worktree or its search index cannot be read or updated.
    pub(crate) fn search(
        &self,
        root: &Path,
        hosts: &[HostWorktree],
        query: &str,
        limit: u32,
    ) -> Result<Vec<Hit>, WikiError> {
        self.with(|index| {
            index.retain_branches(hosts.iter().map(|host| &host.branch))?;
            let _updated = index.refresh(root)?;
            for host in hosts {
                let _updated = index.refresh_branch(&host.branch, &host.root)?;
            }
            index.search(query, limit)
        })
    }

    /// Updates only received page paths for a branch, using its refreshed worktree.
    ///
    /// # Errors
    /// Returns an error when a worktree or its search index cannot be read or updated.
    #[cfg_attr(
        not(test),
        expect(dead_code, reason = "Called by the shared wiki sync integration")
    )]
    pub(crate) fn reindex_paths(
        &self,
        branch: &Branch,
        root: &Path,
        paths: &[String],
    ) -> Result<u32, WikiError> {
        self.with(|index| index.reindex_paths(branch, root, paths))
    }

    /// Reports whether the index is open right now.
    #[cfg(test)]
    pub(crate) fn is_open(&self) -> bool {
        self.shared.lock().cached.is_some()
    }

    fn start_timer(&self) -> Result<JoinHandle<()>, WikiError> {
        let shared = Arc::clone(&self.shared);
        let timeout = self.idle_timeout;
        thread::Builder::new()
            .name("wiki-index-idle".into())
            .spawn(move || shared.expire(timeout))
            .map_err(|error| WikiError::Io(io::Error::other(error)))
    }
}

impl Drop for IndexHandle {
    fn drop(&mut self) {
        let timer = {
            let mut state = self.shared.lock();
            drop(state.cached.take());
            self.shared.changed.notify_one();
            state.timer.take()
        };
        if let Some(timer) = timer {
            drop(timer.join());
        }
    }
}

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn expire(&self, idle_timeout: Duration) {
        let mut state = self.lock();
        while let Some(entry) = &state.cached {
            let remaining = idle_timeout.saturating_sub(entry.last_used.elapsed());
            if remaining.is_zero() {
                drop(state.cached.take());
                return;
            }
            // Requests hold the same lock and refresh the deadline when the callback returns.
            state = self
                .changed
                .wait_timeout(state, remaining)
                .unwrap_or_else(PoisonError::into_inner)
                .0;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    static NEXT: AtomicUsize = AtomicUsize::new(0);
    const SHORT_IDLE: Duration = Duration::from_millis(40);
    const WAIT: Duration = Duration::from_secs(2);

    struct Fixture(PathBuf);

    impl Fixture {
        fn new() -> Self {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir =
                std::env::temp_dir().join(format!("krill-wiki-index-{}-{id}", std::process::id()));
            fs::create_dir_all(dir.join("wiki/pages")).unwrap();
            fs::write(dir.join("wiki/pages/a.md"), "맥미니에서 데몬을 돌린다").unwrap();
            Self(dir)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            drop(fs::remove_dir_all(&self.0));
        }
    }

    fn wait_closed(handle: &IndexHandle) {
        let deadline = Instant::now() + WAIT;
        while handle.is_open() {
            assert!(Instant::now() < deadline, "index stayed open");
            thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn index_closes_after_idle() {
        let fixture = Fixture::new();
        let handle = IndexHandle::with_timeout(fixture.0.join("wiki-index.db"), SHORT_IDLE);
        assert!(!handle.is_open());
        assert!(handle.shared.lock().timer.is_none());
        let root = fixture.0.join("wiki");
        let hits = handle
            .with(|index| {
                let _updated = index.refresh(&root)?;
                index.search("맥미니", 5)
            })
            .unwrap();
        assert_eq!(hits.len(), 1);
        assert!(handle.is_open());
        wait_closed(&handle);
        assert_eq!(Arc::strong_count(&handle.shared), 1);
        // A later request reopens the same file, which still holds the pages.
        let hits = handle.with(|index| index.search("데몬", 5)).unwrap();
        assert_eq!(hits.len(), 1);
    }

    #[test]
    fn drop_stops_idle_timer() {
        let fixture = Fixture::new();
        let handle = IndexHandle::new(fixture.0.join("wiki-index.db"));
        handle.with(|_index| Ok(())).unwrap();
        let shared = Arc::clone(&handle.shared);
        drop(handle);
        assert_eq!(Arc::strong_count(&shared), 1);
        assert!(shared.lock().cached.is_none());
    }

    #[test]
    fn reindex_paths_updates_and_removes_only_the_received_branch_paths() {
        let fixture = Fixture::new();
        let handle = IndexHandle::new(fixture.0.join("wiki-index.db"));
        let root = fixture.0.join("wiki");
        let host = Branch::Host {
            name: "Mini".into(),
        };
        let a = String::from("pages/a.md");
        assert_eq!(
            handle
                .reindex_paths(&Branch::Shared, &root, std::slice::from_ref(&a))
                .unwrap(),
            1
        );
        fs::write(root.join("pages/b.md"), "unlisted change").unwrap();
        fs::create_dir_all(root.join("bots/web")).unwrap();
        fs::write(root.join("bots/web/MEMORY.md"), "unlisted change").unwrap();
        assert_eq!(
            handle
                .reindex_paths(&host, &root, &[a.clone(), "bots/web/MEMORY.md".into()])
                .unwrap(),
            1
        );
        assert_eq!(
            handle
                .with(|index| index.search("맥미니", 10))
                .unwrap()
                .len(),
            2
        );
        assert_eq!(
            handle.with(|index| index.search("unlisted", 10)).unwrap(),
            []
        );
        fs::remove_file(root.join(&a)).unwrap();
        assert_eq!(handle.reindex_paths(&host, &root, &[a]).unwrap(), 0);
        let hits = handle.with(|index| index.search("맥미니", 10)).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].branch, Branch::Shared);
    }
}
