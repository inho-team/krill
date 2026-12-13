//! Forwarding and reconciling host changes from approved batches.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File};
use std::io::{self, Read as _};
use std::path::{Component, Path, PathBuf};

#[cfg(test)]
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use krill_ai::wiki::WikiError;
use krill_ai::wiki::apply::{apply, write_atomic};
use krill_ai::wiki::ledger::{self, Batch, BatchStatus};
use krill_ai::wiki::model::{Change, Decision};
use krill_ai::wiki::page::validate_path;
use krill_ai::wiki::share::ShareError;
use krill_ai::wiki::share::format::{
    AppliedFile, AppliedResult, CuratorFile, HostEntry, HostsFile, ResolvedFile, ToHostChange,
    ToHostFile,
};
#[cfg(test)]
use krill_ai::wiki::share::names::host_id;
use krill_ai::wiki::share::names::split_host_path;
use krill_core::store::Store;
use krill_ide::git::commit::{commit_all, is_dirty};
use krill_ide::git::sync::{changed_paths, rev_parse, update_ref, worktree_add_detached};
use krill_ide::git::{common_dir, current_branch, show};
use krill_protocol::{errors, paths::SessionPaths, rpc::RpcError, wire::MAX_PAYLOAD};

use crate::server::{Server, reject, store_error};
use crate::wiki::{Snapshot, Wiki, git_error, wiki_error};

pub(crate) use super::MAIN;
const CURATOR: &str = ".krill/curator.toml";
const ROSTER: &str = ".krill/hosts.toml";
const CONFIG_LIMIT: usize = 32 << 10;
// The existing Git blob reader rejects larger files.
const MAIN_DOCUMENT_LIMIT: usize = 8 << 20;

/// A validated view of sharing configuration for one operation under the wiki lock.
pub(crate) struct SharedWiki {
    pub(crate) root: PathBuf,
    pub(crate) local: String,
    pub(crate) roster: HostsFile,
    curator: CuratorFile,
    hosts_root: PathBuf,
    folders: BTreeMap<String, String>,
}

impl SharedWiki {
    /// Reads the configuration committed to main. The caller holds the wiki lock.
    pub(crate) fn for_wiki(wiki: &Wiki<'_>) -> Result<Option<Self>, RpcError> {
        let session = SessionPaths::resolve().map_err(|error| invalid(error.to_string()))?;
        let root = wiki.root.canonicalize().map_err(io_error)?;
        let Some(local) = super::local_participant(&root, &session).map_err(io_error)? else {
            return Ok(None);
        };
        let tip = git(rev_parse(&root, MAIN))?.ok_or_else(|| invalid("shared main is missing"))?;
        Self::load_at(
            &root,
            crate::paths::hosts_root().map_err(io_error)?,
            local,
            &tip,
        )
    }

    #[cfg(test)]
    fn load(root: &Path, hosts_root: PathBuf, local: String) -> Result<Option<Self>, RpcError> {
        let Some(tip) = git(rev_parse(root, MAIN))? else {
            return Ok(None);
        };
        Self::load_at(root, hosts_root, local, &tip)
    }

    fn load_at(
        root: &Path,
        hosts_root: PathBuf,
        local: String,
        tip: &str,
    ) -> Result<Option<Self>, RpcError> {
        let Some(text) = blob_text(root, tip, CURATOR, CONFIG_LIMIT)? else {
            return Ok(None);
        };
        let curator = CuratorFile::parse(&text).map_err(|error| format_error(&error))?;
        let text = blob_text(root, tip, ROSTER, CONFIG_LIMIT)?
            .ok_or_else(|| invalid("shared wiki roster is missing"))?;
        let roster = HostsFile::parse(&text).map_err(|error| format_error(&error))?;
        #[cfg(test)]
        validate_roster(&roster, &curator, &local)?;
        let folders = super::host_folders(&roster);
        Ok(Some(Self {
            root: root.to_owned(),
            local,
            roster,
            curator,
            hosts_root,
            folders,
        }))
    }

    pub(crate) fn is_curator(&self) -> bool {
        self.curator.host == self.local
    }

    pub(crate) fn require_curator(&self) -> Result<(), RpcError> {
        if self.is_curator() {
            return Ok(());
        }
        let name = self
            .host(&self.curator.host)
            .map_or(self.curator.host.as_str(), |entry| &entry.name);
        Err(store_error(reject(errors::WIKI_NOT_CURATOR, name)))
    }

    pub(crate) fn host(&self, id: &str) -> Option<&HostEntry> {
        self.roster.hosts.iter().find(|entry| entry.id == id)
    }

    pub(crate) fn worktree(&self, host: &str) -> Result<PathBuf, RpcError> {
        let folder = self
            .folders
            .get(host)
            .ok_or_else(|| invalid("host does not participate in this wiki"))?;
        safe_path(&self.hosts_root, folder)
    }

    pub(crate) fn note_target(&self, name: Option<&str>) -> Result<Option<String>, RpcError> {
        match name {
            None => Ok(None),
            Some("") => Ok(Some(self.local.clone())),
            Some(name) => self
                .roster
                .hosts
                .iter()
                .find(|host| host.name == name)
                .map(|host| Some(host.id.clone()))
                .ok_or_else(|| store_error(reject(errors::HOST_NOT_FOUND, name))),
        }
    }

    pub(crate) fn own_worktree(&self) -> Result<PathBuf, RpcError> {
        let worktree = self.worktree(&self.local)?;
        let tip = self
            .host_tip(&self.local)?
            .ok_or_else(|| invalid("local host ref is missing"))?;
        if !worktree.exists() {
            create_parent(&worktree)?;
            git(worktree_add_detached(&self.root, &worktree, &tip))?;
        }
        self.verify_worktree(&worktree, &tip)?;
        Ok(worktree)
    }

    pub(crate) fn host_tip(&self, host: &str) -> Result<Option<String>, RpcError> {
        git(rev_parse(&self.root, &host_ref(host)))
    }

    pub(crate) fn verify_worktree(&self, worktree: &Path, tip: &str) -> Result<(), RpcError> {
        let repo = |path: &Path| -> Result<PathBuf, RpcError> {
            git(common_dir(path))?.canonicalize().map_err(io_error)
        };
        if repo(worktree)? != repo(&self.root)?
            || git(current_branch(worktree))?.is_some()
            || git(rev_parse(worktree, "HEAD"))?.as_deref() != Some(tip)
        {
            return Err(invalid("host worktree does not match the accepted ref"));
        }
        Ok(())
    }

    pub(crate) fn commit_host(&self, worktree: &Path, message: &str) -> Result<(), RpcError> {
        let reference = host_ref(&self.local);
        let tip = self
            .host_tip(&self.local)?
            .ok_or_else(|| invalid("local host ref is missing"))?;
        self.verify_worktree(worktree, &tip)?;
        if let Some(new) = git(commit_all(worktree, message))? {
            git(update_ref(&self.root, &reference, &new, Some(&tip)))?;
        }
        Ok(())
    }

    pub(crate) fn require_main(&self) -> Result<(), RpcError> {
        self.require_curator()?;
        if git(current_branch(&self.root))?.as_deref() != Some("main") {
            return Err(invalid("shared wiki worktree is not on main"));
        }
        Ok(())
    }

    pub(crate) fn remove_from_roster(&self, name: &str) -> Result<(), RpcError> {
        self.require_main()?;
        let mut roster = self.roster.clone();
        roster
            .hosts
            .retain(|host| host.id == self.local || host.name != name);
        if roster == self.roster {
            return Ok(());
        }
        require_clean(&self.root)?;
        let new = roster.render().map_err(|error| format_error(&error))?;
        let before = read_main(self, ROSTER)?;
        commit_document(
            &self.root,
            ROSTER,
            &new,
            before.as_deref(),
            "공유 위키 참여 호스트 제거",
        )
        .map(|_changed| ())
    }
}

/// Checks whether an existing repository can be shared without creating it.
pub(crate) fn may_share() -> Result<bool, RpcError> {
    let session = SessionPaths::resolve().map_err(|error| invalid(error.to_string()))?;
    Ok(
        session.root.file_name().and_then(|name| name.to_str()) == Some("default")
            && crate::wiki::wiki_root()
                .map_err(io_error)?
                .join(".git")
                .exists(),
    )
}

/// Reports whether the default session may curate, including standalone mode.
///
/// Takes the wiki lock. Call `SharedWiki::is_curator` instead while holding it.
#[expect(
    dead_code,
    reason = "The 4J curator transfer hook is integrated after the parallel packages merge"
)]
pub(crate) fn is_curator(server: &Server) -> bool {
    server
        .wiki
        .open()
        .and_then(|wiki| SharedWiki::for_wiki(&wiki))
        .is_ok_and(|shared| shared.as_ref().is_none_or(SharedWiki::is_curator))
}

#[cfg(test)]
fn validate_roster(roster: &HostsFile, curator: &CuratorFile, local: &str) -> Result<(), RpcError> {
    let mut ids = BTreeSet::new();
    let mut names = BTreeSet::new();
    for entry in &roster.hosts {
        let key = STANDARD
            .decode(&entry.public_key)
            .or_else(|_| URL_SAFE_NO_PAD.decode(&entry.public_key))
            .ok()
            .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok());
        if key.as_ref().map(host_id).as_deref() != Some(&entry.id)
            || !ids.insert(entry.id.as_str())
            || !names.insert(entry.name.as_str())
            || entry.name.trim().is_empty()
        {
            return Err(invalid("invalid shared wiki host entry"));
        }
    }
    if !ids.contains(curator.host.as_str()) || !ids.contains(local) || curator.epoch == 0 {
        return Err(invalid(
            "shared wiki roster does not contain the curator and the local host",
        ));
    }
    Ok(())
}

pub(crate) fn host_ref(host: &str) -> String {
    format!("refs/krill/hosts/{host}")
}

fn blob_text(root: &Path, tip: &str, rel: &str, limit: usize) -> Result<Option<String>, RpcError> {
    let path = safe_path(root, rel)?;
    match show(&path, tip) {
        Ok(bytes) if bytes.len() > limit => Err(too_large()),
        Ok(bytes) => String::from_utf8(bytes)
            .map(Some)
            .map_err(|error| invalid(error.to_string())),
        Err(error) if error.code() == errors::NOT_FOUND => Ok(None),
        Err(error) => Err(git_error(&error)),
    }
}

pub(crate) fn read_main(wiki: &SharedWiki, rel: &str) -> Result<Option<String>, RpcError> {
    let tip = git(rev_parse(&wiki.root, MAIN))?.ok_or_else(|| invalid("shared main is missing"))?;
    blob_text(&wiki.root, &tip, rel, MAIN_DOCUMENT_LIMIT)
}

pub(crate) fn safe_path(root: &Path, relative: &str) -> Result<PathBuf, RpcError> {
    let invalid_path = || wiki_error(WikiError::PathInvalid(relative.to_owned()));
    let mut path = root.to_path_buf();
    check_no_symlink(&path, invalid_path)?;
    for component in Path::new(relative).components() {
        let Component::Normal(part) = component else {
            return Err(invalid_path());
        };
        path.push(part);
        check_no_symlink(&path, invalid_path)?;
    }
    Ok(path)
}

fn check_no_symlink(path: &Path, invalid_path: impl FnOnce() -> RpcError) -> Result<(), RpcError> {
    match fs::symlink_metadata(path) {
        Ok(meta) if meta.file_type().is_symlink() => Err(invalid_path()),
        Ok(_) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_error(error)),
    }
}

pub(crate) fn read_text(root: &Path, rel: &str, limit: usize) -> Result<Option<String>, RpcError> {
    let path = safe_path(root, rel)?;
    match fs::metadata(&path) {
        Ok(meta) if !meta.is_file() => return Err(invalid("wiki document is not a regular file")),
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_error(error)),
    }
    let file = match File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(io_error(error)),
    };
    let mut contents = String::new();
    let _read = file
        .take(limit as u64 + 1)
        .read_to_string(&mut contents)
        .map_err(io_error)?;
    if contents.len() > limit {
        return Err(too_large());
    }
    Ok(Some(contents))
}

pub(crate) fn write_text(root: &Path, rel: &str, text: &str) -> Result<(), RpcError> {
    if text.len() > MAIN_DOCUMENT_LIMIT {
        return Err(too_large());
    }
    let path = safe_path(root, rel)?;
    create_parent(&path)?;
    let name = path
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| invalid("invalid wiki filename"))?;
    let temp = path.with_file_name(format!(".{name}.tmp-{}", std::process::id()));
    check_no_symlink(&temp, || invalid("unsafe temporary wiki path"))?;
    write_atomic(&path, text).map_err(wiki_error)
}

pub(crate) fn create_parent(path: &Path) -> Result<(), RpcError> {
    fs::create_dir_all(
        path.parent()
            .ok_or_else(|| invalid("wiki path has no parent"))?,
    )
    .map_err(io_error)
}

pub(crate) fn require_clean(worktree: &Path) -> Result<(), RpcError> {
    if git(is_dirty(worktree))? {
        return Err(invalid("wiki worktree has uncommitted changes"));
    }
    Ok(())
}

pub(crate) fn git<T>(result: Result<T, krill_ide::git::GitError>) -> Result<T, RpcError> {
    result.map_err(|error| git_error(&error))
}

pub(crate) fn io_error(error: io::Error) -> RpcError {
    wiki_error(WikiError::Io(error))
}

pub(crate) fn format_error(error: &ShareError) -> RpcError {
    store_error(reject(error.code(), error.to_string()))
}

pub(crate) fn invalid(message: impl Into<String>) -> RpcError {
    store_error(reject(errors::INVALID_PARAMS, message))
}

pub(crate) fn too_large() -> RpcError {
    wiki_error(WikiError::TooLarge)
}

fn to_host_path(host: &str, batch: i64) -> String {
    format!(".krill/to-host/{host}/{batch}.toml")
}

/// Replays committed approvals and acknowledgements if the preceding receiver stopped early.
pub(crate) fn restore_local_queue(server: &Server, root: &Path) -> Result<(), RpcError> {
    let wiki = server.wiki.lock_existing(root.to_owned());
    if let Some(shared) = SharedWiki::for_wiki(&wiki)? {
        let paths = git(changed_paths(root, None, MAIN))?;
        receive_main(server, &shared, &paths);
    }
    Ok(())
}

/// Applies approvals addressed to this host and removes acknowledged outbox material.
///
/// The caller holds the wiki lock. Paths identify changes in accepted or locally committed main.
pub(crate) fn receive_main(server: &Server, wiki: &SharedWiki, paths: &[String]) {
    let prefix = format!(".krill/to-host/{}/", wiki.local);
    for path in paths {
        let Some(batch) = path.strip_prefix(&prefix).and_then(super::outbox::toml_id) else {
            continue;
        };
        if let Err(error) = apply_forwarded(server, wiki, batch) {
            crate::runtime::diagnostic(format_args!(
                "cannot apply forwarded wiki batch {batch}: {}",
                error.message
            ));
        }
    }
    clear_local_resolved(server, wiki);
}

fn apply_forwarded(server: &Server, wiki: &SharedWiki, batch: i64) -> Result<(), RpcError> {
    let Some(text) = read_main(wiki, &to_host_path(&wiki.local, batch))? else {
        return Ok(());
    };
    let file = ToHostFile::parse(&text).map_err(|error| format_error(&error))?;
    if file.batch != batch {
        return Err(invalid("forwarded batch ID does not match its path"));
    }
    let before = wiki.host_tip(&wiki.local)?;
    let _result = apply_to_host(wiki, &file)?;
    if let Some(after) = wiki.host_tip(&wiki.local)?
        && Some(&after) != before.as_ref()
    {
        let paths = git(changed_paths(&wiki.root, before.as_deref(), &after))?;
        if let Some(host) = wiki.host(&wiki.local) {
            let branch = krill_protocol::wiki::Branch::Host {
                name: host.name.clone(),
            };
            super::session::reindex(server, &branch, &wiki.own_worktree()?, &paths);
        }
    }
    super::ingest::local_outbox(server, wiki);
    Ok(())
}

pub(crate) fn clear_local_resolved(server: &Server, wiki: &SharedWiki) {
    if let Err(error) = server.store.with(|store| {
        crate::share::outbox::clear_resolved(wiki, store)
            .map_err(|error| reject(errors::WIKI_IO, error.message))
    }) {
        crate::runtime::diagnostic(format_args!("cannot clear resolved wiki outbox: {error}"));
    }
}

/// Handles a just-approved batch addressed to the curator's own host branch.
pub(crate) fn apply_local_batch(server: &Server, wiki: &SharedWiki, batch: i64) {
    receive_main(server, wiki, &[to_host_path(&wiki.local, batch)]);
}

fn group_host_changes(
    wiki: &SharedWiki,
    batch: &Batch,
    excluded: &[String],
) -> Result<BTreeMap<String, ToHostFile>, RpcError> {
    let mut groups = BTreeMap::<String, ToHostFile>::new();
    for change in batch
        .changes
        .iter()
        .filter(|change| !excluded.contains(&change.path))
    {
        let Some(host) = &change.host else { continue };
        let (_, rel) = split_host_path(&change.path)
            .ok_or_else(|| invalid("invalid host-scoped page path"))?;
        if wiki.host(host).is_none() {
            return Err(invalid("the page owner no longer participates in sharing"));
        }
        let group = groups.entry(host.clone()).or_insert_with(|| ToHostFile {
            batch: batch.id,
            changes: Vec::new(),
        });
        group.changes.push(ToHostChange {
            path: format!("pages/{rel}"),
            op: change.op,
            base_hash: change.base_hash.clone(),
            content: change.content.clone(),
        });
    }
    Ok(groups)
}

/// Stages approved host edits on the curator's main worktree; the caller commits the batch.
pub(crate) fn forward_host_changes(
    wiki: &SharedWiki,
    batch: &Batch,
    excluded: &[String],
) -> Result<Vec<(i64, Decision)>, RpcError> {
    wiki.require_main()?;
    let groups = group_host_changes(wiki, batch, excluded)?;
    let mut created = Vec::new();
    for (host, file) in groups {
        let rel = to_host_path(&host, batch.id);
        let write = file
            .render()
            .map_err(|error| format_error(&error))
            .and_then(|text| write_text(&wiki.root, &rel, &text));
        if let Err(error) = write {
            for path in created {
                drop(fs::remove_file(path));
            }
            return Err(error);
        }
        created.push(wiki.root.join(rel));
    }
    Ok(batch
        .changes
        .iter()
        .filter_map(|change| {
            (change.host.is_some() && !excluded.contains(&change.path))
                .then_some((change.id, Decision::Forwarded))
        })
        .collect())
}

/// Lists the pages that already have an approved change in flight.
pub(crate) fn forwarded_paths(wiki: &SharedWiki) -> Result<BTreeSet<String>, RpcError> {
    let mut paths = BTreeSet::new();
    for host in &wiki.roster.hosts {
        let dir = format!(".krill/to-host/{}", host.id);
        let folder = wiki
            .folders
            .get(&host.id)
            .ok_or_else(|| invalid("unknown host folder"))?;
        for entry in crate::share::outbox::entries(&safe_path(&wiki.root, &dir)?)?
            .into_iter()
            .flatten()
        {
            let entry = entry.map_err(io_error)?;
            let name = entry.file_name();
            let Some(name) = name
                .to_str()
                .filter(|name| crate::share::outbox::toml_id(name).is_some())
            else {
                continue;
            };
            let Some(text) = read_text(&wiki.root, &format!("{dir}/{name}"), MAX_PAYLOAD)? else {
                continue;
            };
            let file = ToHostFile::parse(&text).map_err(|error| format_error(&error))?;
            for change in file.changes {
                validate_path(&change.path).map_err(wiki_error)?;
                let _new = paths.insert(format!("hosts/{folder}/{}", change.path));
            }
        }
    }
    Ok(paths)
}

fn approved_file(wiki: &SharedWiki, file: &ToHostFile) -> Result<(), RpcError> {
    let rel = to_host_path(&wiki.local, file.batch);
    let text =
        read_main(wiki, &rel)?.ok_or_else(|| invalid("forwarded batch is missing from main"))?;
    if ToHostFile::parse(&text).map_err(|error| format_error(&error))? != *file {
        return Err(invalid("forwarded batch does not match main"));
    }
    Ok(())
}

/// Applies a forwarded file under the wiki lock and commits the host's outcome with its pages.
///
/// The receive path passes a file for the local host from the accepted main tree.
pub(crate) fn apply_to_host(wiki: &SharedWiki, file: &ToHostFile) -> Result<AppliedFile, RpcError> {
    approved_file(wiki, file)?;
    let worktree = wiki.own_worktree()?;
    let report = format!(".krill/outbox/applied/{}.toml", file.batch);
    if let Some(text) = read_text(&worktree, &report, MAX_PAYLOAD)? {
        return AppliedFile::parse(&text).map_err(|error| format_error(&error));
    }
    require_clean(&worktree)?;
    let changes = host_changes(file)?;
    let snapshot = Snapshot::take(
        &worktree,
        changes
            .iter()
            .map(|change| change.path.as_str())
            .chain(["index.md"]),
    );
    let outcome = apply_to_worktree(wiki, &worktree, file.batch, &report, &changes);
    if outcome.is_err() {
        drop(fs::remove_file(worktree.join(report)));
        snapshot.restore();
    }
    outcome
}

fn host_changes(file: &ToHostFile) -> Result<Vec<Change>, RpcError> {
    let mut seen = BTreeSet::new();
    file.changes
        .iter()
        .enumerate()
        .map(|(index, change)| {
            validate_path(&change.path).map_err(wiki_error)?;
            if !seen.insert(&change.path) {
                return Err(invalid("duplicate path in forwarded batch"));
            }
            Ok(Change {
                id: i64::try_from(index).map_err(|error| invalid(error.to_string()))?,
                path: change.path.clone(),
                host: None,
                op: change.op,
                base_hash: change.base_hash.clone(),
                content: change.content.clone(),
                reason: String::new(),
            })
        })
        .collect()
}

fn apply_to_worktree(
    wiki: &SharedWiki,
    worktree: &Path,
    batch: i64,
    report: &str,
    changes: &[Change],
) -> Result<AppliedFile, RpcError> {
    let decisions = apply(worktree, changes, &[]).map_err(wiki_error)?;
    let results = changes
        .iter()
        .zip(decisions)
        .map(|(change, (_, decision))| {
            let result = if decision == Decision::Applied {
                AppliedResult::Applied
            } else {
                AppliedResult::Conflict
            };
            (change.path.clone(), result)
        })
        .collect();
    let file = AppliedFile { batch, results };
    write_text(
        worktree,
        report,
        &file.render().map_err(|error| format_error(&error))?,
    )?;
    wiki.commit_host(worktree, &format!("호스트 위키 묶음 #{batch} 적용"))?;
    Ok(file)
}

/// Reconciles a complete outcome from the named host under the wiki lock.
pub(crate) fn reconcile_applied(
    wiki: &SharedWiki,
    store: &mut Store,
    host: &str,
    result: &AppliedFile,
) -> Result<bool, RpcError> {
    wiki.require_main()?;
    let rel = to_host_path(host, result.batch);
    let Some(text) = read_text(&wiki.root, &rel, MAX_PAYLOAD)? else {
        return Ok(false);
    };
    let sent = ToHostFile::parse(&text).map_err(|error| format_error(&error))?;
    if sent.batch != result.batch || result.results.len() != sent.changes.len() {
        return Err(invalid("host result does not cover the forwarded batch"));
    }
    require_clean(&wiki.root)?;
    let stored = store
        .tx(|tx| ledger::batch(tx, result.batch))
        .map_err(store_error)?;
    if stored.status == BatchStatus::Pending {
        return Ok(false);
    }
    let decisions = reconciled_changes(host, &stored, &sent, result)?;
    store
        .write(|tx| ledger::reconcile_forwarded(tx, result.batch, host, &decisions))
        .map_err(store_error)?;
    let path = safe_path(&wiki.root, &rel)?;
    fs::remove_file(&path).map_err(io_error)?;
    if let Err(error) = git(commit_all(
        &wiki.root,
        &format!("호스트 위키 묶음 #{} 결과 수신", result.batch),
    )) {
        write_text(&wiki.root, &rel, &text)?;
        return Err(error);
    }
    Ok(true)
}

fn reconciled_changes(
    host: &str,
    batch: &Batch,
    sent: &ToHostFile,
    result: &AppliedFile,
) -> Result<Vec<(i64, Decision)>, RpcError> {
    let outcomes: BTreeMap<_, _> = result
        .results
        .iter()
        .map(|(path, result)| (path.as_str(), result))
        .collect();
    if outcomes.len() != sent.changes.len() {
        return Err(invalid("duplicate result in forwarded batch"));
    }
    sent.changes
        .iter()
        .map(|change| {
            let page = change.path.strip_prefix("pages/");
            let row = batch
                .changes
                .iter()
                .find(|row| {
                    row.host.as_deref() == Some(host)
                        && split_host_path(&row.path).is_some_and(|(_, rel)| Some(rel) == page)
                })
                .ok_or_else(|| invalid("forwarded batch path is unknown"))?;
            let decision = match outcomes.get(change.path.as_str()) {
                Some(AppliedResult::Applied) => Decision::Applied,
                Some(AppliedResult::Conflict) => Decision::Conflict,
                None => return Err(invalid("missing forwarded page result")),
            };
            Ok((row.id, decision))
        })
        .collect()
}

/// Publishes acknowledgements for material with final decisions, preserving earlier acknowledgements.
pub(crate) fn write_resolved(wiki: &SharedWiki, store: &mut Store) -> Result<bool, RpcError> {
    wiki.require_main()?;
    require_clean(&wiki.root)?;
    let mut written = false;
    for host in &wiki.roster.hosts {
        let current = store
            .tx(|tx| ledger::resolved(tx, &host.id))
            .map_err(store_error)?;
        if current == ResolvedFile::default() {
            continue;
        }
        let rel = resolved_path(&host.id);
        let previous = read_main(wiki, &rel)?;
        let parsed = previous
            .as_deref()
            .map(ResolvedFile::parse)
            .transpose()
            .map_err(|error| format_error(&error))?
            .unwrap_or_default();
        let merged = merge_resolved(&parsed, current);
        if merged != parsed {
            let text = merged.render().map_err(|error| format_error(&error))?;
            written |= commit_document(
                &wiki.root,
                &rel,
                &text,
                previous.as_deref(),
                "공유 위키 재료 처리 완료",
            )?;
        }
    }
    Ok(written)
}

fn commit_document(
    root: &Path,
    rel: &str,
    text: &str,
    before: Option<&str>,
    message: &str,
) -> Result<bool, RpcError> {
    let tip = git(rev_parse(root, "HEAD"))?;
    write_text(root, rel, text)?;
    match git(commit_all(root, message)) {
        Ok(commit) => Ok(commit.is_some()),
        Err(error) if git(rev_parse(root, "HEAD"))? == tip => {
            if let Some(before) = before {
                write_text(root, rel, before)?;
            } else {
                fs::remove_file(safe_path(root, rel)?).map_err(io_error)?;
            }
            let _restored = krill_ide::git::unstage(root, &[rel.to_owned()]);
            Err(error)
        }
        Err(error) => Err(error),
    }
}

fn merge_resolved(previous: &ResolvedFile, mut current: ResolvedFile) -> ResolvedFile {
    current.notes.extend(&previous.notes);
    current.raw.extend(&previous.raw);
    for ids in [&mut current.notes, &mut current.raw] {
        ids.sort_unstable();
        ids.dedup();
    }
    current
}

pub(crate) fn resolved_path(host: &str) -> String {
    format!(".krill/resolved/{host}.toml")
}

#[cfg(test)]
#[path = "../../tests/share/curation.rs"]
mod tests;
