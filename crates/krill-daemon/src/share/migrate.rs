//! Initialization, migration planning, and leaving a shared wiki.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use base64::{Engine, engine::general_purpose::STANDARD};
use krill_ai::bots::{Party, inbox};
use krill_ai::wiki::apply::append_log;
use krill_ai::wiki::batch_file::BatchFile;
use krill_ai::wiki::ledger::{self, MaterialKind, RawKind};
use krill_ai::wiki::model::ChangeOp;
use krill_ai::wiki::page::validate_path;
use krill_ai::wiki::share::format::{
    CuratorFile, HostEntry, HostFile, HostsFile, OutboxNote, OutboxRaw,
};
use krill_core::remote::hosts::Host;
use krill_core::store::{StoreError, Transaction, kv};
use krill_ide::git::{self as git_api, commit, sync};
use krill_protocol::errors;
use krill_protocol::hosts::{ListenerState, MAX_HOSTS};
use krill_protocol::rpc::RpcError;
use krill_protocol::sync::RefTip;
use krill_protocol::wiki::{
    Branch, JoinPlan, MAX_RAW_BYTES, PendingBatchHint, ShareInitResult, ShareJoinParams,
    ShareJoinResult, ShareStatus,
};
use serde::{Deserialize, Serialize};

use crate::bots::clock::wall_ms;
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::{Server, reject, store_error};
use crate::wiki::{Wiki, stamp, wiki_root, write_index};

use super::curator_flow::{
    SharedWiki, create_parent, format_error, git, host_ref, invalid, io_error, require_clean,
    safe_path, write_text,
};
use super::{MAIN, Sharing, host_ref as host_files, metadata, session, sharing_at};

const CURATOR: &str = ".krill/curator.toml";
const ROSTER: &str = ".krill/hosts.toml";
const MIGRATIONS: &str = ".krill/migrations";
const LOCAL_LEAVE: &str = "krill-share-left";
const INVENTORY_DIRS: &[&str] = &["pages", "raw"];
const MAX_PAGE_BYTES: usize = 8 << 20;
const MAX_MIGRATION_BYTES: usize = 256 << 10;
const MIGRATION_KEY_PREFIX: &str = "wiki-migration:";

type Result<T> = std::result::Result<T, RpcError>;

pub(super) fn left(repo: &Path) -> io::Result<bool> {
    repo.join(".git").join(LOCAL_LEAVE).try_exists()
}

fn sharing(server: &Server, repo: &Path) -> Result<Option<Sharing>> {
    if !may_share(server) || !repo.join(".git").is_dir() || left(repo).map_err(io_error)? {
        return Ok(None);
    }
    let Some(sharing) = committed_sharing(repo)? else {
        return Ok(None);
    };
    let id = Host::id_for(&server.remote_identity().map_err(io_error)?.public);
    Ok(sharing.includes(&id).then_some(sharing))
}

fn committed_sharing(repo: &Path) -> Result<Option<Sharing>> {
    let Some(main) = git(sync::rev_parse(repo, MAIN))? else {
        return Ok(None);
    };
    sharing_at(repo, &main).map_err(io_error)
}

pub(crate) fn status(server: &Server) -> Result<ShareStatus> {
    let root = wiki_root().map_err(io_error)?;
    let Some(sharing) = sharing(server, &root)? else {
        return Ok(ShareStatus::default());
    };
    let id = sharing.curator.host;
    let name = sharing
        .hosts
        .iter()
        .find(|host| host.id == id)
        .map(|host| host.name.clone());
    let is_local = Host::id_for(&server.remote_identity().map_err(io_error)?.public) == id;
    let (seen, pending) = curator_hint(server, &id, is_local)?;
    Ok(ShareStatus {
        enabled: true,
        curator_id: Some(id),
        curator_name: name,
        curator_last_seen_at: seen,
        pending_batch: seen
            .zip(pending)
            .map(|(as_of, id)| PendingBatchHint { id, as_of }),
    })
}

fn curator_hint(server: &Server, id: &str, local: bool) -> Result<(Option<i64>, Option<i64>)> {
    server
        .store
        .with(|db| {
            if local {
                Ok((Some(wall_ms()), db.tx(ledger::pending_batch)?))
            } else {
                let state = db.peer_sync(id)?;
                Ok((state.curator_seen_at, state.curator_pending_batch))
            }
        })
        .map_err(store_error)
}

fn listener(server: &Server) -> ListenerState {
    if server.remote.listening() {
        ListenerState::Enabled
    } else {
        ListenerState::Disabled
    }
}

fn may_share(server: &Server) -> bool {
    server
        .remote
        .session_paths()
        .root
        .file_name()
        .is_some_and(|name| name == "default")
}

fn require_default(server: &Server) -> Result<()> {
    if !may_share(server) {
        return Err(failure(
            errors::WIKI_SHARE_OFF,
            "wiki sharing requires the default session",
        ));
    }
    git(sync::require_version(sync::MIN_GIT))
}

fn failure(code: &'static str, detail: impl Into<String>) -> RpcError {
    store_error(reject(code, detail))
}

fn branch(repo: &Path) -> Result<String> {
    if git(git_api::operation(repo))?.is_some() {
        return Err(failure(
            errors::OPERATION_IN_PROGRESS,
            "finish the current wiki Git operation",
        ));
    }
    let branch = git(git_api::current_branch(repo))?.ok_or_else(|| {
        failure(
            errors::WIKI_BRANCH_AMBIGUOUS,
            "the wiki has a detached HEAD",
        )
    })?;
    let other = if branch == "main" { "master" } else { "main" };
    if git(git_api::local_branch_exists(repo, other))? {
        return Err(failure(
            errors::WIKI_BRANCH_AMBIGUOUS,
            format!(
                "the wiki has both main and {}",
                if branch == "main" { other } else { &branch }
            ),
        ));
    }
    Ok(branch)
}

fn save_local(server: &Server, wiki: &Wiki<'_>) -> Result<String> {
    let branch = branch(&wiki.root)?;
    if branch != "main" {
        git(sync::rename_branch(&wiki.root, &branch, "main"))?;
    }
    let _edited = wiki.sync_direct_edits(wall_ms(), &server.jobs.config().timezone)?;
    git(git_api::head(&wiki.root))
}

fn own_entry(server: &Server) -> Result<HostEntry> {
    let public = server.remote_identity().map_err(io_error)?.public;
    Ok(HostEntry {
        id: Host::id_for(&public),
        name: crate::remote::host_name(&public),
        public_key: STANDARD.encode(public),
    })
}

fn legacy_ref(id: &str) -> String {
    format!("refs/krill/legacy/{id}")
}

fn save_legacy(repo: &Path, legacy: &str, tip: &str) -> Result<()> {
    match git(sync::rev_parse(repo, legacy))?.as_deref() {
        Some(old) if old == tip => Ok(()),
        Some(_) => Err(invalid(
            "local history changed after the first migration attempt",
        )),
        None => git(sync::update_ref(repo, legacy, tip, None)),
    }
}

pub(crate) fn init(server: &Server) -> Result<ShareInitResult> {
    require_default(server)?;
    let wiki = server.wiki.open()?;
    let own = own_entry(server)?;
    if let Some(current) = committed_sharing(&wiki.root)? {
        if current.curator.host != own.id || left(&wiki.root).map_err(io_error)? {
            return Err(invalid("this wiki already has a sharing history"));
        }
    } else {
        for path in [CURATOR, ROSTER] {
            if safe_path(&wiki.root, path)?
                .try_exists()
                .map_err(io_error)?
            {
                return Err(invalid("sharing metadata already exists in the worktree"));
            }
        }
        let tip = save_local(server, &wiki)?;
        save_legacy(&wiki.root, &legacy_ref(&own.id), &tip)?;
        stage_host(server, &wiki.root, &tip, &own, &JoinPlan::default(), false)?;
        let curator = CuratorFile {
            host: own.id.clone(),
            epoch: 1,
        };
        let roster = HostsFile { hosts: vec![own] };
        let result = (|| {
            write_text(
                &wiki.root,
                CURATOR,
                &curator.render().map_err(|error| format_error(&error))?,
            )?;
            write_roster(&wiki.root, &roster)?;
            git(commit::commit_all(&wiki.root, "공유 위키 시작")).map(|_| ())
        })();
        if result.is_err() {
            drop(fs::remove_file(wiki.root.join(CURATOR)));
            drop(fs::remove_file(wiki.root.join(ROSTER)));
        }
        result?;
    }
    let root = wiki.root.clone();
    drop(wiki);
    finish_local(server, &root)?;
    Ok(ShareInitResult {
        status: status(server)?,
        listener: listener(server),
    })
}

fn finish_local(server: &Server, root: &Path) -> Result<()> {
    let _facts = host_files::write_facts(server)
        .map_err(|error| invalid(format!("cannot write host facts: {error}")))?;
    host_files::export_before_sync(server, root);
    server.activate_migrated_share();
    server.runtime.publish_domain(DomainEvent::HostsChanged);
    Ok(())
}

pub(crate) fn leave(server: &Server) -> Result<ShareStatus> {
    let root = wiki_root().map_err(io_error)?;
    let wiki = server.wiki.lock_existing(root);
    if sharing(server, &wiki.root)?.is_some() {
        let marker = wiki.root.join(".git").join(LOCAL_LEAVE);
        let _marker = crate::platform::private_file(&marker).map_err(io_error)?;
    }
    drop(wiki);
    server.deactivate_migrated_share();
    server.runtime.publish_domain(DomainEvent::HostsChanged);
    Ok(ShareStatus::default())
}

struct Scratch(PathBuf);

impl Scratch {
    fn new(server: &Server) -> Result<Self> {
        let mut random = [0; 16];
        getrandom::fill(&mut random).map_err(|error| invalid(error.to_string()))?;
        let root = server
            .remote
            .session_paths()
            .root
            .join(format!("wiki-migrate-{:032x}", u128::from_ne_bytes(random)));
        crate::platform::private_dir_new(&root).map_err(io_error)?;
        Ok(Self(root))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_dir_all(&self.0)
            && error.kind() != io::ErrorKind::NotFound
        {
            diagnostic(format_args!(
                "cannot remove temporary wiki migration: {error}"
            ));
        }
    }
}

struct Preview {
    repo: Scratch,
    curator: Host,
}

impl Preview {
    fn open(server: &Server, source: &Path) -> Result<Self> {
        let peers = server.store.with(|db| db.hosts()).map_err(store_error)?;
        let mut last_error = None;
        for peer in peers
            .into_iter()
            .filter(|peer| peer.removed_at.is_none() && !peer.addresses.is_empty())
        {
            let repo = Scratch::new(server)?;
            let _created = git(commit::init_if_missing(&repo.0))?;
            if let Err(error) = exchange(server, &peer, source, &repo.0, &[]) {
                last_error = Some(error);
                continue;
            }
            if committed_sharing(&repo.0)?.is_some_and(|sharing| sharing.curator.host == peer.id) {
                return Ok(Self {
                    repo,
                    curator: peer,
                });
            }
        }
        Err(invalid(last_error.map_or_else(
            || "pair with the current wiki curator using krill host join first".to_owned(),
            |error| format!("cannot reach the paired wiki curator: {error}"),
        )))
    }

    fn main(&self) -> Result<String> {
        git(sync::rev_parse(&self.repo.0, MAIN))?
            .ok_or_else(|| invalid("the paired curator has no shared main"))
    }

    fn exchange(&self, server: &Server, source: &Path, publish: &[&str]) -> Result<()> {
        exchange(server, &self.curator, source, &self.repo.0, publish).map_err(io_error)
    }
}

fn exchange(
    server: &Server,
    peer: &Host,
    source: &Path,
    stage: &Path,
    publish: &[&str],
) -> io::Result<()> {
    // The receiver releases its peer slot after sending Done and recording its receipt.
    for _ in 0..10 {
        match session::migration_exchange(server, peer, source, stage, publish) {
            Err(error) if error.to_string() == "wiki_sync_busy" => {
                std::thread::sleep(std::time::Duration::from_millis(150));
            }
            result => return result,
        }
    }
    Err(io::Error::new(
        io::ErrorKind::WouldBlock,
        "the curator is busy syncing",
    ))
}

#[derive(Default)]
pub(super) struct Inventory {
    files: BTreeMap<String, String>,
    notes: usize,
}

impl Inventory {
    fn committed(repo: &Path, tip: &str) -> Result<Self> {
        let files = git(sync::regular_tree_entries(repo, tip, INVENTORY_DIRS))?
            .into_iter()
            .collect();
        Ok(Self { files, notes: 0 })
    }

    fn local(repo: &Path, notes: usize) -> Result<Self> {
        if !repo.join(".git").is_dir() {
            return Ok(Self {
                notes,
                ..Self::default()
            });
        }
        let _branch = branch(repo)?;
        let mut local = git(sync::rev_parse(repo, "HEAD"))?
            .map_or_else(|| Ok(Self::default()), |tip| Self::committed(repo, &tip))?;
        for path in git(git_api::dirty_paths(repo))?
            .into_iter()
            .filter(|path| is_material(path))
        {
            let file = safe_path(repo, &path)?;
            if file.is_file() {
                let _old = local
                    .files
                    .insert(path.clone(), git(sync::worktree_blob_id(repo, &path))?);
            } else {
                let _old = local.files.remove(&path);
            }
        }
        local.notes = notes;
        Ok(local)
    }
}

fn is_material(path: &str) -> bool {
    path.starts_with("raw/") || validate_path(path).is_ok()
}

pub(super) fn plan_join(local: &Inventory, shared: &Inventory) -> JoinPlan {
    let mut plan = JoinPlan {
        notes_to_outbox: local.notes,
        ..JoinPlan::default()
    };
    for (path, oid) in &local.files {
        let prior = shared.files.get(path);
        if path.starts_with("raw/") {
            if prior != Some(oid) {
                plan.raw_to_outbox.push(path.clone());
            }
        } else if validate_path(path).is_ok() {
            match prior {
                None => plan.add.push(path.clone()),
                Some(other) if oid == other => plan.same.push(path.clone()),
                Some(_) => plan.merge.push(path.clone()),
            }
        }
    }
    plan
}

pub(crate) fn join(server: &Server, request: &ShareJoinParams) -> Result<ShareJoinResult> {
    require_default(server)?;
    let root = wiki_root().map_err(io_error)?;
    let wiki = server.wiki.lock_existing(root);
    if wiki.root.join(".git").is_dir() && committed_sharing(&wiki.root)?.is_some() {
        return Err(invalid("this wiki already has a sharing history"));
    }
    let notes = check_pending(server, request.drop_pending)?;
    let local = Inventory::local(&wiki.root, notes)?;
    let preview = Preview::open(server, &wiki.root)?;
    let shared = Inventory::committed(&preview.repo.0, &preview.main()?)?;
    let plan = plan_join(&local, &shared);
    if request.dry_run {
        return Ok(ShareJoinResult {
            plan,
            status: ShareStatus::default(),
            listener: listener(server),
        });
    }
    let root = wiki.root.clone();
    drop(wiki);
    let wiki = server.wiki.open()?;
    let plan = perform_join(server, &wiki, &preview, &shared, request.drop_pending)?;
    drop(wiki);
    finish_local(server, &root)?;
    Ok(ShareJoinResult {
        plan,
        status: status(server)?,
        listener: listener(server),
    })
}

fn check_pending(server: &Server, drop_pending: bool) -> Result<usize> {
    let count: i64 = server
        .store
        .with(|db| {
            db.tx(|tx| {
                if ledger::pending_batch(tx)?.is_some() && !drop_pending {
                    return Err(reject(
                        errors::WIKI_SHARE_PENDING_BATCH,
                        "settle the pending batch first or retry with --drop-pending",
                    ));
                }
                Ok(tx.query_row(
                    "SELECT count(*) FROM wiki_notes WHERE status = 'pending'",
                    [],
                    |r| r.get(0),
                )?)
            })
        })
        .map_err(store_error)?;
    usize::try_from(count).map_err(|error| invalid(error.to_string()))
}

fn release_pending(server: &Server, allowed: bool) -> Result<()> {
    let _checked = check_pending(server, allowed)?;
    if !allowed {
        return Ok(());
    }
    let closed = server
        .store
        .with(|db| {
            db.write(|tx| {
                let Some(id) = ledger::pending_batch(tx)? else {
                    return Ok(None);
                };
                let item = ledger::batch(tx, id)?.inbox_id;
                let now = wall_ms();
                let _notes = tx.execute("UPDATE wiki_notes SET batch_id = NULL WHERE batch_id = ?1 AND status = 'pending'", [id])?;
                let _raw = tx.execute("UPDATE wiki_raw SET batch_id = NULL WHERE batch_id = ?1 AND status = 'pending'", [id])?;
                ledger::reject(tx, id, now)?;
                if let Some(item) = item {
                    let _settled = inbox::done(tx, item, now)?;
                }
                Ok(item)
            })
        })
        .map_err(store_error)?;
    if let Some(id) = closed {
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
    Ok(())
}

fn perform_join(
    server: &Server,
    wiki: &Wiki<'_>,
    preview: &Preview,
    shared: &Inventory,
    drop_pending: bool,
) -> Result<JoinPlan> {
    if committed_sharing(&wiki.root)?.is_some() {
        return Err(invalid("this wiki is already shared"));
    }
    release_pending(server, drop_pending)?;
    let own = own_entry(server)?;
    let tip = save_local(server, wiki)?;
    let legacy = legacy_ref(&own.id);
    let own_ref = host_ref(&own.id);
    let mut local = Inventory::committed(&wiki.root, &tip)?;
    local.notes = check_pending(server, true)?;
    let plan = plan_join(&local, shared);
    save_legacy(&wiki.root, &legacy, &tip)?;
    stage_host(server, &wiki.root, &tip, &own, &plan, true)?;
    preview.exchange(server, &wiki.root, &[&legacy, &own_ref])?;
    preview.exchange(server, &wiki.root, &[])?;
    let _roster = committed_sharing(&preview.repo.0)?
        .filter(|sharing| sharing.curator.host == preview.curator.id && sharing.includes(&own.id))
        .ok_or_else(|| invalid("the curator did not enroll this host"))?;
    copy_download(preview, &wiki.root, &tip, &own_ref)?;
    refresh_downloaded(server, wiki, &tip)?;
    record_forwarded(server, &wiki.root, &own.id, &own_ref)?;
    Ok(plan)
}

fn record_forwarded(server: &Server, root: &Path, id: &str, reference: &str) -> Result<()> {
    use super::outbox::{NOTES, RAW_META, toml_id};
    let files = git(sync::regular_tree_entries(
        root,
        reference,
        &[NOTES, RAW_META],
    ))?;
    let entries = files.iter().filter_map(|(path, _)| {
        let (folder, name) = path.rsplit_once('/')?;
        Some((folder, toml_id(name)?))
    });
    server
        .store
        .with(|db| {
            db.write(|tx| {
                let mut notes = tx.prepare(
                    "UPDATE wiki_notes SET status = 'forwarded', origin_host = ?1, origin_id = id
                     WHERE id = ?2 AND status = 'pending' AND origin_host IS NULL",
                )?;
                let mut raw = tx.prepare(
                    "UPDATE wiki_raw SET status = 'forwarded', origin_host = ?1, origin_id = id
                     WHERE id = ?2 AND status = 'pending' AND origin_host IS NULL",
                )?;
                for (folder, origin) in entries {
                    let statement = match folder {
                        NOTES => &mut notes,
                        RAW_META => &mut raw,
                        _ => continue,
                    };
                    let _updated = statement.execute((id, origin))?;
                }
                Ok(())
            })
        })
        .map_err(store_error)
}

struct Detached<'a> {
    repo: &'a Path,
    scratch: Scratch,
}

impl<'a> Detached<'a> {
    fn open(server: &Server, repo: &'a Path, tip: &str) -> Result<Self> {
        let scratch = Scratch::new(server)?;
        git(sync::worktree_add_detached(repo, &scratch.0, tip))?;
        Ok(Self { repo, scratch })
    }

    fn root(&self) -> &Path {
        &self.scratch.0
    }
}

impl Drop for Detached<'_> {
    fn drop(&mut self) {
        if let Err(error) = git_api::worktree_remove(self.repo, self.root(), true) {
            diagnostic(format_args!(
                "cannot deregister temporary wiki worktree: {error}"
            ));
        }
    }
}

fn stage_host(
    server: &Server,
    repo: &Path,
    legacy: &str,
    own: &HostEntry,
    plan: &JoinPlan,
    forward: bool,
) -> Result<()> {
    let reference = host_ref(&own.id);
    let previous = git(sync::rev_parse(repo, &reference))?;
    if previous.is_some() && !forward {
        return Ok(());
    }
    let base = previous.as_ref().map_or_else(
        || git(sync::create_empty_host_commit(repo)),
        |tip| Ok(tip.clone()),
    )?;
    let tree = Detached::open(server, repo, &base)?;
    let host = HostFile {
        id: own.id.clone(),
        name: own.name.clone(),
        addresses: server.remote.host_addresses().map_err(io_error)?,
        krill_version: env!("CARGO_PKG_VERSION").into(),
    };
    write_text(
        tree.root(),
        "host.toml",
        &host.render().map_err(|error| format_error(&error))?,
    )?;
    stage_notes(server, tree.root(), forward)?;
    if !plan.raw_to_outbox.is_empty() {
        stage_raw(server, repo, tree.root(), legacy, &plan.raw_to_outbox)?;
    }
    if let Some(tip) = git(commit::commit_all(tree.root(), "공유 위키 이관 자료"))? {
        git(sync::update_ref(
            repo,
            &reference,
            &tip,
            previous.as_deref(),
        ))?;
    }
    Ok(())
}

fn stage_notes(server: &Server, root: &Path, forward: bool) -> Result<()> {
    server
        .store
        .with(|db| db.tx(|tx| write_notes(tx, root, forward)))
        .map_err(store_error)
}

fn write_notes(
    tx: &Transaction<'_>,
    root: &Path,
    forward: bool,
) -> std::result::Result<(), StoreError> {
    let mut statement = tx.prepare(
        "SELECT id, at, actor, source, body, status
        FROM wiki_notes WHERE origin_host IS NULL ORDER BY id",
    )?;
    let mut rows = statement.query([])?;
    while let Some(row) = rows.next()? {
        let note = OutboxNote {
            id: row.get(0)?,
            at: row.get(1)?,
            actor: row.get::<_, String>(2)?.parse::<Party>()?,
            source: row.get(3)?,
            body: row.get(4)?,
            host_hint: false,
            target_host: None,
        };
        let status: String = row.get(5)?;
        let folder = if forward && status == "pending" {
            super::outbox::NOTES
        } else {
            ".krill/migration-history/notes"
        };
        let text = note
            .render()
            .map_err(|error| reject(errors::WIKI_IO, error.to_string()))?;
        write_text(root, &format!("{folder}/{}.toml", note.id), &text).map_err(store_failure)?;
    }
    Ok(())
}

fn store_failure(error: RpcError) -> StoreError {
    reject(errors::WIKI_IO, error.message)
}

fn stage_raw(server: &Server, repo: &Path, root: &Path, tip: &str, paths: &[String]) -> Result<()> {
    server
        .store
        .with(|db| {
            db.write(|tx| {
                let mut floor: i64 =
                    tx.query_row("SELECT COALESCE(max(id), 0) FROM wiki_raw", [], |row| {
                        row.get(0)
                    })?;
                for path in paths {
                    let raw = raw_metadata(tx, path, &mut floor)?;
                    stage_one_raw(repo, root, tip, path, &raw).map_err(store_failure)?;
                }
                ledger::reserve_origin_floor(tx, MaterialKind::Raw, floor)?;
                Ok(())
            })
        })
        .map_err(store_error)
}

fn raw_metadata(
    tx: &Transaction<'_>,
    path: &str,
    floor: &mut i64,
) -> std::result::Result<OutboxRaw, StoreError> {
    let mut stmt = tx.prepare("SELECT id, kind, name, added_at FROM wiki_raw WHERE path = ?1")?;
    let mut rows = stmt.query([path])?;
    if let Some(row) = rows.next()? {
        return Ok(OutboxRaw {
            id: row.get(0)?,
            kind: row.get::<_, String>(1)?.parse()?,
            name: row.get(2)?,
            added_at: row.get(3)?,
        });
    }
    *floor = floor
        .checked_add(1)
        .ok_or_else(|| reject(errors::WIKI_IO, "raw IDs exhausted"))?;
    let name = path.rsplit('/').next().unwrap_or("source").to_owned();
    Ok(OutboxRaw {
        id: *floor,
        kind: RawKind::File,
        name,
        added_at: wall_ms(),
    })
}

fn stage_one_raw(repo: &Path, root: &Path, tip: &str, path: &str, raw: &OutboxRaw) -> Result<()> {
    let candidate = path.rsplit('/').next().unwrap_or("source");
    let name = if super::outbox::valid_filename(candidate) {
        candidate
    } else {
        "source"
    };
    let rel = format!("{}/{}/{name}", super::outbox::RAW, raw.id);
    let target = safe_path(root, &rel)?;
    let bytes = git(sync::read_blob(repo, tip, path, MAX_RAW_BYTES))?
        .ok_or_else(|| invalid("raw migration source disappeared"))?;
    create_parent(&target)?;
    fs::write(target, bytes).map_err(io_error)?;
    write_text(
        root,
        &format!("{}/{}.toml", super::outbox::RAW_META, raw.id),
        &raw.render().map_err(|error| format_error(&error))?,
    )
}

fn copy_download(preview: &Preview, repo: &Path, old_main: &str, own_ref: &str) -> Result<()> {
    let tips = session::tips(&preview.repo.0).map_err(io_error)?;
    let file = preview.repo.0.join("shared.bundle");
    let names: Vec<_> = tips.iter().map(|tip| tip.name.as_str()).collect();
    if !git(sync::bundle_create(&preview.repo.0, &file, &names, &[]))? {
        return Err(invalid("missing shared wiki bundle"));
    }
    let stage: Vec<_> = tips
        .iter()
        .enumerate()
        .map(|(i, tip)| (tip.name.clone(), format!("refs/krill/join-staging/{i}")))
        .collect();
    let result = (|| {
        git(sync::bundle_fetch(repo, &file, &stage))?;
        install_download(repo, &tips, own_ref)?;
        git(sync::switch_migration_main(
            repo,
            old_main,
            &preview.main()?,
        ))
    })();
    let staged: Vec<_> = stage.iter().map(|(_, name)| name.as_str()).collect();
    let cleanup = git(sync::delete_refs(repo, &staged));
    result.and(cleanup)
}

fn install_download(repo: &Path, tips: &[RefTip], own_ref: &str) -> Result<()> {
    for tip in tips
        .iter()
        .filter(|tip| tip.name != MAIN && tip.name != own_ref)
    {
        let old = git(sync::rev_parse(repo, &tip.name))?;
        if old.as_deref() == Some(tip.commit.as_str()) {
            continue;
        }
        if let Some(old) = &old
            && (tip.name.starts_with("refs/krill/legacy/")
                || !git(sync::is_ancestor(repo, old, &tip.commit))?)
        {
            return Err(invalid("shared wiki history changed during migration"));
        }
        git(sync::update_ref(
            repo,
            &tip.name,
            &tip.commit,
            old.as_deref(),
        ))?;
    }
    Ok(())
}

fn write_roster(root: &Path, roster: &HostsFile) -> Result<()> {
    write_text(
        root,
        ROSTER,
        &roster.render().map_err(|error| format_error(&error))?,
    )
}

fn refresh_downloaded(server: &Server, wiki: &Wiki<'_>, old_main: &str) -> Result<()> {
    let paths = git(sync::changed_paths(&wiki.root, Some(old_main), MAIN))?;
    session::reindex(server, &Branch::Shared, &wiki.root, &paths);
    let Some(shared) = SharedWiki::for_wiki(wiki)? else {
        return Ok(());
    };
    let refs = session::tips(&wiki.root).map_err(io_error)?;
    for tip in &refs {
        if let Some(id) = tip.name.strip_prefix("refs/krill/hosts/")
            && id != shared.local
            && let Err(error) = materialize_host(server, &shared, id, &tip.commit)
        {
            diagnostic(format_args!(
                "cannot refresh migrated host: {}",
                error.message
            ));
        }
    }
    server.runtime.publish_domain(DomainEvent::WikiSynced {
        refs: refs.into_iter().map(|tip| tip.name).collect(),
    });
    Ok(())
}

fn materialize_host(server: &Server, shared: &SharedWiki, id: &str, tip: &str) -> Result<()> {
    let Some(host) = shared.host(id) else {
        return Ok(());
    };
    let Some(worktree) =
        super::refresh::host_worktree(&shared.root, id, Some(tip)).map_err(io_error)?
    else {
        return Ok(());
    };
    if !worktree.exists() {
        git(sync::worktree_add_detached(&shared.root, &worktree, tip))?;
    }
    let paths = git(sync::changed_paths(&shared.root, None, tip))?;
    session::reindex(
        server,
        &Branch::Host {
            name: host.name.clone(),
        },
        &worktree,
        &paths,
    );
    Ok(())
}

/// Prepares the curator's main before the existing receive path materializes the new host ref.
pub(super) fn accept_received(
    server: &Server,
    wiki: &Wiki<'_>,
    peer: &Host,
    tips: &[RefTip],
) -> io::Result<bool> {
    if left(&wiki.root)? {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    enroll(server, wiki, peer, tips).map_err(|error| {
        diagnostic(format_args!(
            "wiki migration from {}: {}",
            peer.id, error.message
        ));
        io::Error::other(error.message)
    })
}

fn enroll(server: &Server, wiki: &Wiki<'_>, peer: &Host, tips: &[RefTip]) -> Result<bool> {
    let Some(shared) = SharedWiki::for_wiki(wiki)? else {
        return Ok(false);
    };
    if !shared.is_curator() || shared.host(&peer.id).is_some() {
        return Ok(false);
    }
    if tips
        .iter()
        .any(|tip| tip.name != host_ref(&peer.id) && tip.name != legacy_ref(&peer.id))
    {
        return Err(invalid("a joining host may publish only its own refs"));
    }
    let legacy = legacy_ref(&peer.id);
    let Some(history) = tips.iter().find(|tip| tip.name == legacy) else {
        return Ok(false);
    };
    let Some(host) = tips.iter().find(|tip| tip.name == host_ref(&peer.id)) else {
        return Ok(false);
    };
    let manifest = metadata(&wiki.root, &host.commit, "host.toml")
        .map_err(io_error)?
        .ok_or_else(|| invalid("the joining host has no manifest"))?;
    if HostFile::parse(&manifest)
        .map_err(|error| format_error(&error))?
        .id
        != peer.id
    {
        return Err(invalid("the joining host manifest belongs to another host"));
    }
    admit(server, wiki, shared.roster, peer, history)?;
    Ok(true)
}

fn admit(
    server: &Server,
    wiki: &Wiki<'_>,
    mut roster: HostsFile,
    peer: &Host,
    history: &RefTip,
) -> Result<()> {
    if roster.hosts.len() >= MAX_HOSTS {
        return Err(failure(
            errors::HOST_LIMIT,
            "shared wiki host limit reached",
        ));
    }
    require_clean(&wiki.root)?;
    let head = git(git_api::head(&wiki.root))?;
    let local = Inventory::committed(&wiki.root, &history.commit)?;
    let current = Inventory::committed(&wiki.root, &head)?;
    let plan = plan_join(&local, &current);
    let name = joining_name(&roster, peer);
    roster.hosts.push(HostEntry {
        id: peer.id.clone(),
        name: name.clone(),
        public_key: STANDARD.encode(peer.public_key),
    });
    let tree = Detached::open(server, &wiki.root, &head)?;
    write_roster(tree.root(), &roster)?;
    add_pages(&wiki.root, tree.root(), &history.commit, &plan.add)?;
    if !plan.merge.is_empty() {
        store_migration(tree.root(), peer, &history.commit, &plan.merge)?;
    }
    let now = stamp(wall_ms(), &server.jobs.config().timezone);
    let item = format!(
        "\n- {now} 호스트 {name} 합류: 더한 페이지 {}, 합칠 페이지 {}\n",
        plan.add.len(),
        plan.merge.len()
    );
    append_log(tree.root(), &item).map_err(crate::wiki::wiki_error)?;
    write_index(tree.root())?;
    let tip = git(commit::commit_all(tree.root(), "공유 위키 호스트 합류"))?
        .ok_or_else(|| invalid("missing curator enrollment commit"))?;
    git(sync::switch_migration_main(&wiki.root, &head, &tip))?;
    session::reindex(server, &Branch::Shared, &wiki.root, &plan.add);
    Ok(())
}

fn joining_name(roster: &HostsFile, peer: &Host) -> String {
    if roster.hosts.iter().any(|entry| entry.name == peer.name) {
        peer.id.clone()
    } else {
        peer.name.clone()
    }
}

fn add_pages(repo: &Path, root: &Path, legacy: &str, paths: &[String]) -> Result<()> {
    for path in paths {
        let bytes = git(sync::read_blob(repo, legacy, path, MAX_PAGE_BYTES))?
            .ok_or_else(|| invalid("legacy page disappeared"))?;
        let target = safe_path(root, path)?;
        create_parent(&target)?;
        let mut file = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(target)
            .map_err(io_error)?;
        io::Write::write_all(&mut file, &bytes).map_err(io_error)?;
    }
    Ok(())
}

#[derive(Deserialize, Serialize)]
pub(crate) struct Migration {
    host: String,
    legacy: String,
    paths: BTreeSet<String>,
}

fn store_migration(root: &Path, peer: &Host, legacy: &str, paths: &[String]) -> Result<()> {
    let migration = Migration {
        host: peer.id.clone(),
        legacy: legacy.to_owned(),
        paths: paths.iter().cloned().collect(),
    };
    let text = toml::to_string(&migration).map_err(|error| invalid(error.to_string()))?;
    if text.len() > MAX_MIGRATION_BYTES {
        return Err(invalid("migration page list exceeds the review limit"));
    }
    write_text(root, &format!("{MIGRATIONS}/{}.toml", peer.id), &text)
}

impl Migration {
    fn key(&self) -> String {
        format!("{MIGRATION_KEY_PREFIX}{}:{}", self.host, self.legacy)
    }

    pub(crate) fn material(&self) -> String {
        use std::fmt::Write as _;
        let reference = legacy_ref(&self.host);
        let mut text = format!(
            "# 공유 위키 이관\n\n공용 페이지와 `{reference}`의 페이지를 대조해 아래 경로 전체를 하나의 묶음에 제안하세요.\n\
            Git에서 `git show <legacy-ref>:<페이지 경로>`로 합류 전 내용을 읽을 수 있습니다.\n\
            각 공용 페이지의 현재 해시를 기준으로 update를 제안하세요. 근거 노트나 원본 ID를 추가하거나 버리지 마세요.\n\n"
        );
        for path in &self.paths {
            let _line = writeln!(text, "- {path}");
        }
        text
    }
}

/// Finds the next committed migration material which has not produced a review.
pub(crate) fn pending_migration(server: &Server, wiki: &SharedWiki) -> Result<Option<Migration>> {
    for host in &wiki.roster.hosts {
        let path = format!("{MIGRATIONS}/{}.toml", host.id);
        let Some(bytes) = git(sync::read_blob(
            &wiki.root,
            MAIN,
            &path,
            MAX_MIGRATION_BYTES,
        ))?
        else {
            continue;
        };
        let text = std::str::from_utf8(&bytes).map_err(|error| invalid(error.to_string()))?;
        let migration: Migration =
            toml::from_str(text).map_err(|error| invalid(error.to_string()))?;
        if migration.host != host.id
            || migration.paths.is_empty()
            || migration
                .paths
                .iter()
                .any(|path| validate_path(path).is_err())
        {
            return Err(invalid("invalid migration review material"));
        }
        if git(sync::rev_parse(&wiki.root, &legacy_ref(&host.id)))?.as_deref()
            != Some(&migration.legacy)
        {
            continue;
        }
        let pending = server
            .store
            .with(|db| db.tx(|tx| Ok(kv::get(tx, &migration.key())?.is_none())))
            .map_err(store_error)?;
        if pending {
            return Ok(Some(migration));
        }
    }
    Ok(None)
}

/// Grants the one-off daily-limit exception only to the exact merge page set.
pub(crate) fn migration_daily_exception(
    server: &Server,
    wiki: &SharedWiki,
    file: &BatchFile,
) -> Result<Option<Migration>> {
    let Some(migration) = pending_migration(server, wiki)? else {
        return Ok(None);
    };
    let matches = file.dismiss.is_empty()
        && file.dismiss_raw.is_empty()
        && file.changes.len() == migration.paths.len()
        && file.changes.iter().all(|change| {
            migration.paths.contains(&change.path)
                && change.op == ChangeOp::Update
                && change.notes.is_empty()
                && change.raw.is_empty()
        });
    Ok(matches.then_some(migration))
}

/// Records consumption of the migration exception in the same transaction as its Inbox review.
pub(crate) fn record_review(
    tx: &Transaction<'_>,
    migration: &Migration,
    id: i64,
) -> std::result::Result<(), StoreError> {
    let key = migration.key();
    if kv::get(tx, &key)?.is_some() {
        return Err(reject(
            errors::WIKI_BATCH_PENDING,
            "the migration already has a review",
        ));
    }
    kv::set(tx, &key, &id.to_string())
}

/// Counts only normal batches against the daily shared budget.
pub(crate) fn regular_proposed_since(
    tx: &Transaction<'_>,
    since: i64,
) -> std::result::Result<bool, StoreError> {
    Ok(tx.query_row(
        "SELECT EXISTS(SELECT 1 FROM wiki_batches b WHERE b.created_at >= ?1
            AND b.handed_over_at IS NULL AND NOT EXISTS (
              SELECT 1 FROM kv WHERE key LIKE 'wiki-migration:%' AND value = CAST(b.id AS TEXT)))",
        [since],
        |row| row.get(0),
    )?)
}
