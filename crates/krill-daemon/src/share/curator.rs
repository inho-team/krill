//! Curator handover and forced takeover.

use std::fs;
use std::io;
use std::path::Path;

use jiff::{Timestamp, civil::Date, tz::TimeZone};
use krill_ai::bots::inbox::{self, InboxKind, NewInbox};
use krill_ai::bots::registry;
use krill_ai::wiki::index::is_indexed_page;
use krill_ai::wiki::ledger;
use krill_ai::wiki::share::format::{CuratorFile, EditPatch};
use krill_core::remote::hosts::Host;
use krill_core::store::{StoreError, Transaction};
use krill_ide::git::{self as vcs, sync};
use krill_protocol::{errors, rpc::RpcError, wiki::CuratorShowResult};
use sha2::{Digest, Sha256};

use crate::bots::clock::wall_ms;
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::{Server, reject, store_error};
use crate::wiki::Wiki;

use super::curator_flow::{
    SharedWiki, format_error, git, invalid, io_error, require_clean, safe_path, write_text,
};
use super::{MAIN, ShareService, Sharing, ingest, sharing_at};

const CURATOR_PATH: &str = ".krill/curator.toml";
pub(super) const SECRETARY_PATH: &str = ".krill/secretary";
const BATCH_TRAILER: &str = "Krill-Last-Batch";
const EDITS: &str = ".krill/outbox/edits";
const MAX_REPLAY: usize = 128;
const MAX_EDIT_PATHS: usize = 32;

fn share_off() -> RpcError {
    store_error(reject(errors::WIKI_SHARE_OFF, "wiki sharing is disabled"))
}

fn shared(wiki: &Wiki<'_>) -> Result<SharedWiki, RpcError> {
    SharedWiki::for_wiki(wiki)?.ok_or_else(share_off)
}

fn status(sharing: &Sharing) -> Result<CuratorShowResult, RpcError> {
    let curator = &sharing.curator;
    let host = sharing
        .hosts
        .iter()
        .find(|host| host.id == curator.host)
        .ok_or_else(share_off)?;
    Ok(CuratorShowResult {
        host_id: host.id.clone(),
        host_name: host.name.clone(),
        epoch: curator.epoch,
    })
}

/// Returns the curator on the accepted shared main.
///
/// # Errors
///
/// Returns `wiki_share_off` if sharing is disabled, or a Git or metadata error.
pub(crate) fn show(server: &Server) -> Result<CuratorShowResult, RpcError> {
    let service = server.share_service().ok_or_else(share_off)?;
    let _wiki = server.wiki.lock_existing(service.repo.clone());
    let sharing = sharing_at(&service.repo, MAIN)
        .map_err(io_error)?
        .filter(|state| state.includes(&service.self_id))
        .ok_or_else(share_off)?;
    status(&sharing)
}

/// Transfers main ownership after checking the target and settling any unapproved batch.
///
/// # Errors
///
/// Returns an error if this daemon is not curator, the target lacks a secretary, review
/// is outstanding, or the transfer cannot be persisted.
pub(crate) fn handover(
    server: &Server,
    target: &str,
    drop_pending: bool,
) -> Result<CuratorShowResult, RpcError> {
    let service = server.share_service().ok_or_else(share_off)?;
    let wiki = server.wiki.lock_existing(service.repo.clone());
    let shared = shared(&wiki)?;
    shared.require_main()?;
    let current = service.current_sharing().map_err(io_error)?;
    let next = next_curator(&current, target)?;
    if next.host_id == shared.local {
        return Err(invalid("the target already owns shared main"));
    }
    check_remote_secretary(&shared, &next)?;
    let waiting = pending_hosts(&shared)?;
    if !waiting.is_empty() {
        return Err(store_error(reject(
            errors::WIKI_SHARE_PENDING_BATCH,
            format!("waiting for host page results from {}", waiting.join(", ")),
        )));
    }
    let retired = server
        .store
        .with(|db| {
            db.write(|tx| {
                if ledger::pending_batch(tx)?.is_some() && !drop_pending {
                    return Err(reject(
                        errors::WIKI_SHARE_PENDING_BATCH,
                        "settle the pending batch or explicitly discard it",
                    ));
                }
                let last = last_batch_date(server, &shared, tx).map_err(store_git_error)?;
                let retired = retire_ledger(tx, wall_ms())?;
                commit_transfer(&shared.root, &next, last).map_err(store_git_error)?;
                Ok(retired)
            })
        })
        .map_err(store_error)?;
    drop(wiki);
    publish_retired(server, retired);
    server.notify_shared_main();
    Ok(next)
}

/// Takes ownership when the old curator cannot be contacted and the user confirmed it.
///
/// # Errors
///
/// Returns an error if unconfirmed, sharing is off, the local secretary is absent,
/// the previous curator is reachable, or the epoch cannot be committed.
pub(crate) fn takeover(server: &Server, confirm: bool) -> Result<CuratorShowResult, RpcError> {
    if !confirm {
        return Err(invalid("confirm forced curator takeover"));
    }
    let service = server.share_service().ok_or_else(share_off)?;
    let existing = show(server)?;
    if existing.host_id == service.self_id {
        return Ok(existing);
    }
    require_local_secretary(server, &service.self_id)?;
    if let Some(peer) = peer(server, &existing.host_id)?
        && !peer.addresses.is_empty()
        && curator_reachable(&service, &peer)
    {
        return Err(reachable(&existing.host_name));
    }
    let wiki = server.wiki.lock_existing(service.repo.clone());
    let shared = shared(&wiki)?;
    let state = service.current_sharing().map_err(io_error)?;
    if status(&state)? != existing {
        return Err(invalid("the curator changed while checking reachability"));
    }
    let next = next_curator(&state, &service.self_id)?;
    // Serialize the last eligibility check with the commit and any secretary archive.
    server
        .store
        .with(|db| {
            db.write(|tx| {
                if registry::secretary(tx)?.is_none() {
                    return Err(reject(errors::WIKI_CURATOR_NO_SECRETARY, &next.host_name));
                }
                let last = last_batch_date(server, &shared, tx).map_err(store_git_error)?;
                commit_transfer(&shared.root, &next, last).map_err(store_git_error)
            })
        })
        .map_err(store_error)?;
    let current = self::shared(&wiki)?;
    import_outboxes(server, &current);
    drop(wiki);
    server.notify_shared_main();
    Ok(next)
}

fn reachable(host: &str) -> RpcError {
    store_error(reject(errors::WIKI_CURATOR_REACHABLE, host))
}

fn curator_reachable(service: &std::sync::Arc<ShareService>, peer: &Host) -> bool {
    match service.sync_with(peer) {
        Ok(_) => true,
        Err(error) => !matches!(
            error.kind(),
            io::ErrorKind::ConnectionRefused
                | io::ErrorKind::TimedOut
                | io::ErrorKind::HostUnreachable
                | io::ErrorKind::NetworkUnreachable
                | io::ErrorKind::AddrNotAvailable
        ),
    }
}

fn peer(server: &Server, id: &str) -> Result<Option<Host>, RpcError> {
    server
        .store
        .with(|db| {
            Ok(db
                .hosts()?
                .into_iter()
                .find(|host| host.id == id && host.removed_at.is_none()))
        })
        .map_err(store_error)
}

fn require_local_secretary(server: &Server, name: &str) -> Result<(), RpcError> {
    if server
        .store
        .with(|db| db.tx(registry::secretary))
        .map_err(store_error)?
        .is_none()
    {
        return Err(store_error(reject(errors::WIKI_CURATOR_NO_SECRETARY, name)));
    }
    Ok(())
}

fn next_curator(state: &Sharing, target: &str) -> Result<CuratorShowResult, RpcError> {
    let host = state
        .hosts
        .iter()
        .find(|host| host.id == target)
        .ok_or_else(|| store_error(reject(errors::HOST_NOT_FOUND, target)))?;
    let epoch = state
        .curator
        .epoch
        .checked_add(1)
        .ok_or_else(|| invalid("curator epoch exhausted"))?;
    Ok(CuratorShowResult {
        host_id: host.id.clone(),
        host_name: host.name.clone(),
        epoch,
    })
}

fn check_remote_secretary(wiki: &SharedWiki, target: &CuratorShowResult) -> Result<(), RpcError> {
    if let Some(tip) = wiki.host_tip(&target.host_id)?
        && git(sync::read_blob(&wiki.root, &tip, SECRETARY_PATH, 16))?.as_deref() == Some(b"1\n")
    {
        return Ok(());
    }
    Err(store_error(reject(
        errors::WIKI_CURATOR_NO_SECRETARY,
        &target.host_name,
    )))
}

fn pending_hosts(wiki: &SharedWiki) -> Result<Vec<String>, RpcError> {
    let paths = git(sync::changed_paths(&wiki.root, None, MAIN))?;
    let ids: std::collections::BTreeSet<_> = paths
        .iter()
        .filter_map(|path| {
            let (id, file) = path.strip_prefix(".krill/to-host/")?.split_once('/')?;
            super::outbox::toml_id(file).map(|_| id)
        })
        .collect();
    Ok(ids
        .into_iter()
        .map(|id| {
            wiki.host(id)
                .map_or_else(|| id.to_owned(), |host| host.name.clone())
        })
        .collect())
}

fn commit_transfer(
    root: &Path,
    next: &CuratorShowResult,
    last: Option<Date>,
) -> Result<(), RpcError> {
    if git(vcs::current_branch(root))?.as_deref() != Some("main") {
        return Err(invalid("shared wiki worktree is not on main"));
    }
    require_clean(root)?;
    let before = git(sync::rev_parse(root, MAIN))?.ok_or_else(share_off)?;
    let previous =
        git(sync::read_blob(root, &before, CURATOR_PATH, 16 << 10))?.ok_or_else(share_off)?;
    let previous = std::str::from_utf8(&previous).map_err(|error| invalid(error.to_string()))?;
    let curator = CuratorFile {
        host: next.host_id.clone(),
        epoch: next.epoch,
    };
    let text = curator.render().map_err(|error| format_error(&error))?;
    let date = last.map(|date| date.to_string());
    write_text(root, CURATOR_PATH, &text)?;
    let committed = git(sync::commit_with_trailer(
        root,
        "공유 위키 담당 변경",
        date.as_deref().map(|value| (BATCH_TRAILER, value)),
    ));
    if committed.is_err() && git(sync::rev_parse(root, MAIN))?.as_deref() == Some(before.as_str()) {
        write_text(root, CURATOR_PATH, previous)?;
        git(vcs::unstage(root, &[CURATOR_PATH.to_owned()]))?;
    }
    let _commit = committed?;
    Ok(())
}

fn date_at(at: i64, timezone: &TimeZone) -> Result<Date, RpcError> {
    Timestamp::from_millisecond(at)
        .map(|at| timezone.to_datetime(at).date())
        .map_err(|error| invalid(error.to_string()))
}

fn inherited_date(wiki: &SharedWiki) -> Result<Option<Date>, RpcError> {
    git(sync::last_batch_trailer(&wiki.root, MAIN))?
        .map(|date| date.parse())
        .transpose()
        .map_err(|error: jiff::Error| invalid(error.to_string()))
}

/// Checks the inherited daily batch limit against the curator's local date.
///
/// # Errors
///
/// Returns an error if Git history or its batch date cannot be read.
pub(crate) fn reviewed_on(
    wiki: &SharedWiki,
    at: i64,
    timezone: &TimeZone,
) -> Result<bool, RpcError> {
    Ok(inherited_date(wiki)? == Some(date_at(at, timezone)?))
}

fn last_batch_date(
    server: &Server,
    wiki: &SharedWiki,
    tx: &Transaction<'_>,
) -> Result<Option<Date>, RpcError> {
    let at: Option<i64> = tx
        .query_row(
            "SELECT MAX(created_at) FROM wiki_batches WHERE handed_over_at IS NULL",
            [],
            |row| row.get(0),
        )
        .map_err(StoreError::from)
        .map_err(store_error)?;
    let local = at
        .map(|at| date_at(at, &server.jobs.config().timezone))
        .transpose()?;
    Ok(local.max(inherited_date(wiki)?))
}

fn store_git_error(error: RpcError) -> StoreError {
    let detail = error
        .data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(serde_json::Value::as_str);
    reject(errors::WIKI_IO, detail.map_or(error.message, str::to_owned))
}

#[derive(Clone, Copy, Default)]
struct Retired {
    batch: Option<i64>,
    item: Option<i64>,
}

fn retire_ledger(tx: &Transaction<'_>, now: i64) -> Result<Retired, StoreError> {
    let mut retired = Retired::default();
    if let Some(id) = ledger::pending_batch(tx)? {
        retired.batch = Some(id);
        retired.item = ledger::batch(tx, id)?.inbox_id;
        let _notes = tx.execute(
            "UPDATE wiki_notes SET batch_id = NULL WHERE batch_id = ?1 AND status = 'pending'",
            [id],
        )?;
        let _raw = tx.execute(
            "UPDATE wiki_raw SET batch_id = NULL WHERE batch_id = ?1 AND status = 'pending'",
            [id],
        )?;
        ledger::reject(tx, id, now)?;
        if let Some(inbox_id) = retired.item {
            let _done = inbox::done(tx, inbox_id, now)?;
        }
    }
    let _rows = tx.execute(
        "UPDATE wiki_batches SET handed_over_at = ?1 WHERE handed_over_at IS NULL",
        [now],
    )?;
    Ok(retired)
}

fn publish_retired(server: &Server, retired: Retired) {
    if let Some(id) = retired.item {
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
    if let Some(batch) = retired.batch {
        server.runtime.publish_domain(DomainEvent::Wiki {
            kind: "rejected",
            batch,
        });
    }
}

fn import_outboxes(server: &Server, wiki: &SharedWiki) {
    let timezone = server.jobs.config().timezone;
    let result = server
        .store
        .with(|db| ingest::from_available_hosts(wiki, db, &timezone).map_err(store_git_error));
    if let Err(error) = result {
        diagnostic(format_args!(
            "cannot reopen shared wiki outboxes after curator transfer: {error}"
        ));
    }
}

/// Finishes a local curator's term after the incoming main ref was accepted.
pub(super) fn demoted(server: &Server) {
    match server
        .store
        .with(|db| db.write(|tx| retire_ledger(tx, wall_ms())))
    {
        Ok(retired) => publish_retired(server, retired),
        Err(error) => diagnostic(format_args!(
            "cannot archive previous curator's ledger: {error}"
        )),
    }
}

/// Reopens accepted origin outboxes and republishes displaced edits after a main refresh.
pub(super) fn receive_main(server: &Server, shared: &SharedWiki, old: Option<&str>, new: &str) {
    let changed = || -> Result<(), RpcError> {
        let Some(old) = old else { return Ok(()) };
        let Some(previous) = sharing_at(&shared.root, old).map_err(io_error)? else {
            return Ok(());
        };
        let Some(current) = sharing_at(&shared.root, new).map_err(io_error)? else {
            return Ok(());
        };
        if previous.curator.host == current.curator.host {
            return Ok(());
        }
        if shared.is_curator() {
            import_outboxes(server, shared);
        } else if previous.curator.host == shared.local
            && !git(sync::is_ancestor(&shared.root, old, new))?
        {
            repost_edits(shared, old, new)?;
        }
        Ok(())
    };
    if let Err(error) = changed() {
        diagnostic(format_args!(
            "cannot recover curator transfer: {} {:?}",
            error.message, error.data
        ));
    }
}

/// Alerts the user after preserving a same-epoch divergent main without accepting it.
pub(super) fn split(server: &Server, reference: &str, commit: &str, epoch: u64) -> io::Result<()> {
    notice(
        server,
        "정리 담당 이력 분할",
        &format!(
            "같은 epoch {epoch}의 공용 이력이 갈라졌습니다. 받은 커밋 {commit}을 {reference}에 보관했습니다."
        ),
    )
}

impl ShareService {
    /// Preserves and reports the old curator's unpublished history on the new curator.
    pub(super) fn displaced_curator(
        &self,
        server: &Server,
        winning: &str,
        old_tip: &str,
        previous: &CuratorFile,
    ) -> io::Result<()> {
        if previous.host == self.self_id
            || sync::is_ancestor(&self.repo, old_tip, winning).map_err(io::Error::other)?
        {
            return Ok(());
        }
        let reference = format!("refs/krill/orphans/{}/{}", previous.host, previous.epoch);
        super::session::preserve(&self.repo, &reference, old_tip)?;
        let count =
            sync::divergent_count(&self.repo, winning, old_tip).map_err(io::Error::other)?;
        notice(
            server,
            &format!("옛 담당의 공용 변경 {count}개를 따로 보관했습니다"),
            &format!("옛 담당의 커밋 {old_tip}을 {reference}에 보관했습니다."),
        )
    }
}

fn notice(server: &Server, title: &str, body: &str) -> io::Result<()> {
    let item = server
        .store
        .with(|db| {
            db.write(|tx| {
                let exists: bool = tx.query_row(
                    "SELECT EXISTS(SELECT 1 FROM inbox WHERE kind = 'wiki_conflict' AND body = ?1)",
                    [body],
                    |row| row.get(0),
                )?;
                if exists {
                    return Ok(None);
                }
                let item = inbox::push(
                    tx,
                    &NewInbox {
                        kind: InboxKind::WikiConflict,
                        title,
                        body,
                        ticket_id: None,
                        job_id: None,
                        agenda_id: None,
                        message_id: None,
                        bot: None,
                        decision_id: None,
                    },
                    wall_ms(),
                )?;
                Ok(Some(item.id))
            })
        })
        .map_err(io::Error::other)?;
    if let Some(id) = item {
        server.schedule_inbox(id);
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
    Ok(())
}

fn repost_edits(wiki: &SharedWiki, old: &str, winning: &str) -> Result<(), RpcError> {
    let history = git(sync::divergent_history(
        &wiki.root,
        winning,
        old,
        MAX_REPLAY + 1,
    ))?;
    if history.len() > MAX_REPLAY {
        return Err(invalid("orphan history exceeds 128 commits"));
    }
    let work = wiki.own_worktree()?;
    for commit in history
        .iter()
        .rev()
        .filter(|commit| commit.subject == "직접 편집")
    {
        let Some(base) = commit.parent.as_deref() else {
            continue;
        };
        let paths: Vec<_> = git(sync::changed_paths(&wiki.root, Some(base), &commit.id))?
            .into_iter()
            .filter(|path| is_indexed_page(path))
            .collect();
        for paths in paths.chunks(MAX_EDIT_PATHS) {
            let patch = git(sync::committed_patch(&wiki.root, base, &commit.id, paths))?;
            if patch.is_empty() {
                continue;
            }
            let edit = EditPatch {
                id: edit_id(base, &patch)?,
                target_ref: MAIN.into(),
                base_commit: base.into(),
                paths: paths.to_vec(),
            };
            stage_orphan_edit(wiki, &work, &edit, &patch)?;
        }
    }
    Ok(())
}

fn edit_id(base: &str, patch: &[u8]) -> Result<i64, RpcError> {
    let mut digest = Sha256::new();
    digest.update(MAIN);
    digest.update(base);
    digest.update(patch);
    let hash = digest.finalize();
    let bytes = hash
        .first_chunk::<8>()
        .ok_or_else(|| invalid("incomplete edit digest"))?;
    Ok((i64::from_be_bytes(*bytes) & i64::MAX).max(1))
}

fn stage_orphan_edit(
    wiki: &SharedWiki,
    work: &Path,
    edit: &EditPatch,
    patch: &[u8],
) -> Result<(), RpcError> {
    let meta = format!("{EDITS}/{}.toml", edit.id);
    let body = format!("{EDITS}/{}.patch", edit.id);
    let tip = wiki
        .host_tip(&wiki.local)?
        .ok_or_else(|| invalid("local host ref is missing"))?;
    let text = edit.render().map_err(|error| format_error(&error))?;
    if let Some(old) = git(sync::read_blob(&wiki.root, &tip, &meta, 32 << 10))? {
        if old == text.as_bytes()
            && git(sync::read_blob(&wiki.root, &tip, &body, 1 << 20))?.as_deref() == Some(patch)
        {
            return Ok(());
        }
        return Err(invalid("orphan edit ID is already in use"));
    }
    let active = git(sync::changed_paths(&wiki.root, None, &tip))?
        .into_iter()
        .filter(|path| {
            path.strip_prefix(EDITS)
                .and_then(|name| name.strip_prefix('/'))
                .and_then(super::outbox::toml_id)
                .is_some()
        })
        .take(MAX_REPLAY)
        .count();
    if active >= MAX_REPLAY || text.len() > 32 << 10 {
        return Err(invalid("orphan edit exceeds the replica outbox limits"));
    }
    require_clean(work)?;
    let patch_path = safe_path(work, &body)?;
    write_text(work, &meta, &text)?;
    let staged = fs::write(&patch_path, patch)
        .map_err(io_error)
        .and_then(|()| wiki.commit_host(work, "이전 담당의 직접 편집 전달"));
    if staged.is_err() && git(sync::rev_parse(work, "HEAD"))?.as_deref() == Some(tip.as_str()) {
        drop(fs::remove_file(work.join(&meta)));
        drop(fs::remove_file(patch_path));
        git(vcs::unstage(work, &[meta, body]))?;
    }
    staged
}
