//! Capture and reconciliation of edits to replica files.

use std::collections::BTreeSet;
use std::fs;
use std::io::{self, Read as _};
use std::path::{Path, PathBuf};

use krill_ai::bots::{inbox, memory, registry};
use krill_ai::wiki::apply::write_atomic;
use krill_ai::wiki::index::is_indexed_page;
use krill_ai::wiki::share::format::EditPatch;
use krill_core::store::kv;
use krill_ide::git::{self as vcs, commit::dirty_paths, sync};
use krill_protocol::rpc::RpcError;
use krill_protocol::wiki::{Branch, EditResolveChoice};
use sha2::{Digest as _, Sha256};

use super::curator_flow::{
    SharedWiki, create_parent, format_error, git, host_ref, invalid, io_error, read_text,
    require_clean, safe_path, too_large, write_text,
};
use super::{MAIN, refresh::MovedRef};
use crate::bots::clock::wall_ms;
use crate::bots::convert::inbox_edit_key;
use crate::runtime::{DomainEvent, diagnostic};
use crate::server::{Server, store_error};
use crate::wiki::{Wiki, wiki_error, write_index};

const OUTBOX: &str = ".krill/outbox/edits";
const LIMIT: usize = 1 << 20;
const META_LIMIT: usize = 32 << 10;
const PREVIEW: usize = 2048;
const EDIT_LIMIT: usize = 128;
const PATH_LIMIT: usize = 32;

#[derive(Clone, Copy, Eq, PartialEq)]
pub(super) enum EditOutcome {
    Applied,
    Rejected,
}

impl EditOutcome {
    fn text(self) -> &'static str {
        match self {
            Self::Applied => "applied\n",
            Self::Rejected => "rejected\n",
        }
    }
}

struct Target<'a> {
    name: &'a str,
    root: PathBuf,
    tip: String,
}

impl<'a> Target<'a> {
    fn open(wiki: &SharedWiki, name: &'a str) -> Result<Self, RpcError> {
        let root = if name == MAIN {
            wiki.root.clone()
        } else {
            wiki.worktree(host_id(name).ok_or_else(|| invalid("invalid edit target"))?)?
        };
        let tip = git(sync::rev_parse(&wiki.root, name))?
            .ok_or_else(|| invalid("edit target ref is missing"))?;
        Ok(Self { name, root, tip })
    }

    fn is_owned(&self, wiki: &SharedWiki) -> bool {
        if self.name == MAIN {
            wiki.is_curator()
        } else {
            host_id(self.name) == Some(&wiki.local)
        }
    }

    fn outcome(
        &self,
        wiki: &SharedWiki,
        host: &str,
        id: i64,
    ) -> Result<Option<EditOutcome>, RpcError> {
        let path = outcome_path(host, id);
        let outcome = git(sync::read_blob(&wiki.root, &self.tip, &path, 32))?;
        match outcome.as_deref() {
            None => Ok(None),
            Some(b"applied\n") => Ok(Some(EditOutcome::Applied)),
            Some(b"rejected\n") => Ok(Some(EditOutcome::Rejected)),
            Some(_) => Err(invalid("invalid replica edit result")),
        }
    }

    fn reindex(&self, server: &Server, wiki: &SharedWiki, paths: &[String]) {
        let branch = if self.name == MAIN {
            Branch::Shared
        } else if let Some(host) = host_id(self.name).and_then(|id| wiki.host(id)) {
            Branch::Host {
                name: host.name.clone(),
            }
        } else {
            return;
        };
        super::session::reindex(server, &branch, &self.root, paths);
    }
}

fn host_id(reference: &str) -> Option<&str> {
    reference.strip_prefix("refs/krill/hosts/")
}

fn outcome_path(host: &str, id: i64) -> String {
    format!(".krill/edit-results/{host}/{id}")
}

fn bot_file(path: &str) -> Option<(&str, &str)> {
    let (bot, file) = path.strip_prefix("bots/")?.split_once('/')?;
    let archive = file
        .strip_prefix("log-")
        .and_then(|name| name.strip_suffix(".md"));
    let archive = archive.is_some_and(|name| {
        matches!(
            name.as_bytes(),
            [
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'0'..=b'9',
                b'-',
                b'0'..=b'9',
                b'0'..=b'9'
            ]
        )
    });
    (super::outbox::valid_filename(bot) && (file == "MEMORY.md" || archive)).then_some((bot, file))
}

fn editable(reference: &str, path: &str) -> bool {
    is_indexed_page(path)
        || if reference == MAIN {
            raw_file(path)
        } else {
            bot_file(path).is_some()
        }
}

fn raw_file(path: &str) -> bool {
    let Some(rest) = path.strip_prefix("raw/") else {
        return false;
    };
    let mut parts = rest.split('/');
    let (Some(year), Some(month), Some(file), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return false;
    };
    year.len() == 4
        && year.bytes().all(|byte| byte.is_ascii_digit())
        && month.len() == 2
        && month
            .parse::<u8>()
            .is_ok_and(|month| (1..=12).contains(&month))
        && super::outbox::valid_filename(file)
}

fn edit_paths(id: i64) -> [String; 2] {
    [
        format!("{OUTBOX}/{id}.toml"),
        format!("{OUTBOX}/{id}.patch"),
    ]
}

fn metadata_paths(wiki: &SharedWiki, tip: &str) -> Result<Vec<String>, RpcError> {
    git(sync::tree_paths(&wiki.root, tip, OUTBOX))
}

fn load_edit(wiki: &SharedWiki, tip: &str, id: i64) -> Result<EditPatch, RpcError> {
    let [meta, _patch] = edit_paths(id);
    let bytes = git(sync::read_blob(&wiki.root, tip, &meta, META_LIMIT))?
        .ok_or_else(|| invalid("replica edit metadata is missing"))?;
    let text = std::str::from_utf8(&bytes).map_err(|error| invalid(error.to_string()))?;
    let edit = EditPatch::parse(text).map_err(|error| format_error(&error))?;
    if edit.id != id
        || edit.paths.is_empty()
        || edit.paths.len() > PATH_LIMIT
        || edit
            .paths
            .iter()
            .any(|path| !editable(&edit.target_ref, path))
    {
        return Err(invalid("invalid replica edit metadata"));
    }
    Ok(edit)
}

fn ids(wiki: &SharedWiki, tip: &str) -> Result<Vec<i64>, RpcError> {
    let ids: Vec<_> = metadata_paths(wiki, tip)?
        .iter()
        .filter_map(|path| super::outbox::toml_id(path.strip_prefix(OUTBOX)?.strip_prefix('/')?))
        .collect();
    if ids.len() > EDIT_LIMIT {
        return Err(invalid("replica edit outbox exceeds 128 entries"));
    }
    Ok(ids)
}

fn patch_bytes(wiki: &SharedWiki, tip: &str, id: i64) -> Result<Vec<u8>, RpcError> {
    let [_meta, path] = edit_paths(id);
    git(sync::read_blob(&wiki.root, tip, &path, LIMIT))?
        .ok_or_else(|| invalid("replica patch is missing"))
}

/// Writes an edit's metadata and patch to the local host ref under the wiki lock.
pub(super) fn stage_patch(
    wiki: &SharedWiki,
    edit: &EditPatch,
    patch: &[u8],
) -> Result<(), RpcError> {
    stage_patch_as(wiki, edit, patch, "사본 편집 전달")
}

/// Stages an edit like [`stage_patch`] with a caller-chosen host commit message.
pub(super) fn stage_patch_as(
    wiki: &SharedWiki,
    edit: &EditPatch,
    patch: &[u8],
    message: &str,
) -> Result<(), RpcError> {
    if patch.is_empty() || patch.len() > LIMIT {
        return Err(too_large());
    }
    let tip = wiki
        .host_tip(&wiki.local)?
        .ok_or_else(|| invalid("local host ref is missing"))?;
    let active = ids(wiki, &tip)?;
    if active.contains(&edit.id) {
        if load_edit(wiki, &tip, edit.id)? == *edit && patch_bytes(wiki, &tip, edit.id)? == patch {
            return Ok(());
        }
        return Err(invalid("replica edit ID is already in use"));
    }
    if active.len() >= EDIT_LIMIT {
        return Err(invalid("replica edit outbox is full"));
    }
    let work = wiki.own_worktree()?;
    let [meta, body] = edit_paths(edit.id);
    let text = edit.render().map_err(|error| format_error(&error))?;
    let patch_path = safe_path(&work, &body)?;
    write_text(&work, &meta, &text)?;
    if let Err(error) = fs::write(&patch_path, patch)
        .map_err(io_error)
        .and_then(|()| commit_host_paths(wiki, &work, message, &[&meta, &body]))
    {
        drop(fs::remove_file(work.join(meta)));
        drop(fs::remove_file(patch_path));
        return Err(error);
    }
    Ok(())
}

fn commit_host_paths(
    wiki: &SharedWiki,
    work: &Path,
    message: &str,
    paths: &[&str],
) -> Result<(), RpcError> {
    let tip = git(vcs::head(work))?;
    if let Some(commit) = git(sync::commit_host_paths(work, message, paths))? {
        publish_host_commit(wiki, work, &host_ref(&wiki.local), &tip, &commit)?;
    }
    Ok(())
}

fn publish_host_commit(
    wiki: &SharedWiki,
    root: &Path,
    reference: &str,
    before: &str,
    after: &str,
) -> Result<(), RpcError> {
    let result = git(sync::update_ref(&wiki.root, reference, after, Some(before)));
    if result.is_err() {
        report(git(sync::advance_detached_head(root, after, before)));
    }
    result
}

fn allocate_id(target: &Target<'_>, patch: &[u8]) -> Result<i64, RpcError> {
    let mut digest = Sha256::new();
    digest.update(target.name);
    digest.update(&target.tip);
    digest.update(patch);
    let bytes = digest.finalize();
    let suffix = bytes
        .first_chunk::<8>()
        .ok_or_else(|| invalid("incomplete edit digest"))?;
    Ok((i64::from_be_bytes(*suffix) & i64::MAX).max(1))
}

fn capture(
    server: &Server,
    wiki: &SharedWiki,
    target: &Target<'_>,
    dirty: &BTreeSet<String>,
) -> Result<BTreeSet<String>, RpcError> {
    let mut saved = BTreeSet::new();
    if dirty.is_empty() || target.is_owned(wiki) {
        return Ok(saved);
    }
    let tip = wiki
        .host_tip(&wiki.local)?
        .ok_or_else(|| invalid("local host ref is missing"))?;
    let mut active = BTreeSet::new();
    for id in ids(wiki, &tip)? {
        let edit = load_edit(wiki, &tip, id)?;
        if edit.target_ref == target.name {
            active.extend(edit.paths);
        }
    }
    for path in dirty.iter().filter(|path| editable(target.name, path)) {
        if active.contains(path) || kept(server, target.name, path)? {
            let _inserted = saved.insert(path.clone());
            continue;
        }
        let _safe = safe_path(&target.root, path)?;
        let patch = git(sync::diff_patch_paths(&target.root, &target.tip, &[path]))?;
        if patch.is_empty() {
            continue;
        }
        let edit = EditPatch {
            id: allocate_id(target, &patch)?,
            target_ref: target.name.to_owned(),
            base_commit: target.tip.clone(),
            paths: vec![path.clone()],
        };
        stage_patch(wiki, &edit, &patch)?;
        let _inserted = saved.insert(path.clone());
    }
    Ok(saved)
}

/// Captures the dirty snapshot against the pre-update commit, with the wiki lock held.
pub(super) fn capture_before_refresh(
    server: &Server,
    wiki: &SharedWiki,
    item: &MovedRef,
) -> Result<BTreeSet<String>, RpcError> {
    let (Some(root), Some(tip)) = (&item.worktree, &item.old) else {
        return Ok(BTreeSet::new());
    };
    let target = Target {
        name: &item.name,
        root: root.clone(),
        tip: tip.clone(),
    };
    capture(server, wiki, &target, &item.dirty)
}

/// Captures current replica changes at the existing curation and synchronization boundaries.
pub(crate) fn capture_current(server: &Server, wiki: &SharedWiki) {
    report((|| {
        let before = wiki.host_tip(&wiki.local)?;
        if before.is_some() {
            save_owned_pages(server, wiki)?;
        }
        capture_all(server, wiki);
        if wiki.host_tip(&wiki.local)? != before {
            server.notify_local_host_ref();
        }
        Ok(())
    })());
}

fn capture_all(server: &Server, wiki: &SharedWiki) {
    let roots = std::iter::once(MAIN.to_owned()).chain(
        wiki.roster
            .hosts
            .iter()
            .filter(|host| host.id != wiki.local)
            .map(|host| host_ref(&host.id)),
    );
    for name in roots {
        report(capture_target(server, wiki, &name));
    }
}

fn capture_target(server: &Server, wiki: &SharedWiki, name: &str) -> Result<(), RpcError> {
    if git(sync::rev_parse(&wiki.root, name))?.is_none() {
        return Ok(());
    }
    let target = Target::open(wiki, name)?;
    if !target.root.is_dir() || target.is_owned(wiki) {
        return Ok(());
    }
    verify_target(wiki, &target)?;
    let _released = observe_results(server, wiki, &target)?;
    let dirty = git(sync::replica_dirty_paths(&target.root))?;
    let _saved = capture(server, wiki, &target, &dirty)?;
    Ok(())
}

fn verify_target(wiki: &SharedWiki, target: &Target<'_>) -> Result<(), RpcError> {
    if target.name == MAIN {
        if git(vcs::current_branch(&target.root))?.as_deref() != Some("main") {
            return Err(invalid("shared wiki worktree is not on main"));
        }
        Ok(())
    } else {
        wiki.verify_worktree(&target.root, &target.tip)
    }
}

/// Saves owned pages and prepares replica patches before advertising refs.
pub(super) fn prepare_sync(
    server: &Server,
    guard: &Wiki<'_>,
    peer: &str,
) -> Result<bool, RpcError> {
    let Some(wiki) = SharedWiki::for_wiki(guard)? else {
        return Ok(false);
    };
    let main = git(sync::rev_parse(&wiki.root, MAIN))?;
    let local = wiki.host_tip(&wiki.local)?;
    if wiki.is_curator() {
        wiki.require_main()?;
        let _saved = guard.sync_direct_edits(wall_ms(), &server.jobs.config().timezone)?;
    }
    if local.is_some() {
        save_owned_pages(server, &wiki)?;
        capture_all(server, &wiki);
    }
    if let Some(tip) = wiki.host_tip(peer)? {
        receive_host(server, &wiki, peer, &tip)?;
    }
    Ok(git(sync::rev_parse(&wiki.root, MAIN))? != main || wiki.host_tip(&wiki.local)? != local)
}

fn save_owned_pages(server: &Server, wiki: &SharedWiki) -> Result<(), RpcError> {
    let root = wiki.own_worktree()?;
    let paths: Vec<_> = git(dirty_paths(&root))?
        .into_iter()
        .filter(|path| is_indexed_page(path))
        .collect();
    if paths.is_empty() {
        return Ok(());
    }
    write_index(&root)?;
    let selection: Vec<_> = paths
        .iter()
        .map(String::as_str)
        .chain(["index.md"])
        .collect();
    commit_host_paths(wiki, &root, "직접 편집", &selection)?;
    let reference = host_ref(&wiki.local);
    let target = Target::open(wiki, &reference)?;
    target.reindex(server, wiki, &paths);
    Ok(())
}

/// Reports a failed reconciliation without interrupting receipt of unrelated files.
pub(super) fn report(result: Result<(), RpcError>) {
    if let Err(error) = result {
        diagnostic(format_args!(
            "cannot reconcile shared wiki edit: {} {:?}",
            error.message, error.data
        ));
    }
}

struct Sandbox<'a> {
    repo: &'a Path,
    dir: PathBuf,
    tree: PathBuf,
}

impl<'a> Sandbox<'a> {
    fn open(repo: &'a Path, commit: &str, paths: &[String]) -> Result<Self, RpcError> {
        let parent = git(vcs::common_dir(repo))?.join("krill-edit");
        crate::platform::private_dir(&parent).map_err(io_error)?;
        let mut random = [0; 16];
        getrandom::fill(&mut random).map_err(|error| invalid(error.to_string()))?;
        let dir = parent.join(format!("{:032x}", u128::from_be_bytes(random)));
        crate::platform::private_dir_new(&dir).map_err(io_error)?;
        let sandbox = Self {
            repo,
            tree: dir.join("tree"),
            dir,
        };
        let selected: Vec<_> = paths.iter().map(String::as_str).collect();
        git(sync::worktree_add_patch_preview(
            repo,
            &sandbox.tree,
            commit,
            &selected,
        ))?;
        Ok(sandbox)
    }

    fn patch(&self, bytes: &[u8]) -> Result<PathBuf, RpcError> {
        let file = self.dir.join("edit.patch");
        fs::write(&file, bytes).map_err(io_error)?;
        Ok(file)
    }
}

impl Drop for Sandbox<'_> {
    fn drop(&mut self) {
        if self.tree.exists()
            && let Err(error) = sync::remove_scratch_worktree(self.repo, &self.tree)
        {
            diagnostic(format_args!("cannot remove replica edit worktree: {error}"));
        }
        drop(fs::remove_dir_all(&self.dir));
    }
}

/// Applies edits from one accepted host tip, under the bot memory lock and then the wiki lock.
pub(super) fn receive_host(
    server: &Server,
    wiki: &SharedWiki,
    host: &str,
    tip: &str,
) -> Result<(), RpcError> {
    for id in ids(wiki, tip)? {
        report(load_edit(wiki, tip, id).and_then(|edit| {
            let target = Target::open(wiki, &edit.target_ref)?;
            if !target.is_owned(wiki) || target.outcome(wiki, host, id)?.is_some() {
                return Ok(());
            }
            let bytes = patch_bytes(wiki, tip, id)?;
            apply_incoming(server, wiki, host, &edit, &bytes).map(|_| ())
        }));
    }
    Ok(())
}

/// Applies one accepted patch to an owned ref and records its durable outcome.
pub(super) fn apply_incoming(
    server: &Server,
    wiki: &SharedWiki,
    host: &str,
    edit: &EditPatch,
    bytes: &[u8],
) -> Result<EditOutcome, RpcError> {
    let target = Target::open(wiki, &edit.target_ref)?;
    let origin = wiki
        .host(host)
        .ok_or_else(|| invalid("unknown replica edit origin"))?;
    if !target.is_owned(wiki) {
        return Err(invalid("replica edit target is not owned locally"));
    }
    verify_target(wiki, &target)?;
    require_clean(&target.root)?;
    let sandbox = Sandbox::open(&wiki.root, &target.tip, &edit.paths)?;
    let patch = sandbox.patch(bytes)?;
    let paths: BTreeSet<_> = git(sync::patch_paths(&sandbox.tree, &patch))?
        .into_iter()
        .collect();
    if paths != edit.paths.iter().cloned().collect()
        || !git(sync::has_commit(&wiki.root, &edit.base_commit))?
    {
        return Err(invalid("replica patch does not match its metadata"));
    }
    match git(sync::apply_3way(&sandbox.tree, &patch))? {
        sync::ApplyOutcome::Clean => {
            match bot_writes(server, &target, &sandbox.tree, &edit.paths) {
                Ok(writes) => {
                    publish_applied(wiki, &target, (host, &origin.name), edit, &patch, &writes)?;
                    target.reindex(server, wiki, &edit.paths);
                    return Ok(EditOutcome::Applied);
                }
                Err(error) => report(Err(error)),
            }
        }
        sync::ApplyOutcome::Conflict(_) => {}
    }
    let body = conflict_description(wiki, &target, edit, bytes)?;
    conflict_inbox(server, host, edit.id, Notice::Owner, &body)?;
    let result = outcome_path(host, edit.id);
    write_text(&target.root, &result, EditOutcome::Rejected.text())?;
    let outcome = commit_target(wiki, &target, "사본 편집 충돌", None);
    if outcome.is_err() {
        restore_paths(&target, &[&result]);
    }
    outcome.map(|()| EditOutcome::Rejected)
}

fn commit_target(
    wiki: &SharedWiki,
    target: &Target<'_>,
    message: &str,
    trailer: Option<(&str, &str)>,
) -> Result<(), RpcError> {
    let Some(commit) = git(sync::commit_with_trailer(&target.root, message, trailer))? else {
        return Ok(());
    };
    if target.name != MAIN {
        publish_host_commit(wiki, &target.root, target.name, &target.tip, &commit)?;
    }
    Ok(())
}

fn publish_applied(
    wiki: &SharedWiki,
    target: &Target<'_>,
    origin: (&str, &str),
    edit: &EditPatch,
    patch: &Path,
    writes: &[BotWrite],
) -> Result<(), RpcError> {
    let (host, origin_name) = origin;
    for path in &edit.paths {
        let _path = safe_path(&target.root, path)?;
    }
    if git(sync::apply_3way(&target.root, patch))? != sync::ApplyOutcome::Clean {
        return Err(invalid(
            "the owner's files changed during replica edit application",
        ));
    }
    let result = outcome_path(host, edit.id);
    let trailer = format!("{host}/{}", edit.id);
    let outcome = (|| {
        for change in writes {
            change.write(change.next.as_deref())?;
        }
        if edit.paths.iter().any(|path| is_indexed_page(path)) {
            write_index(&target.root)?;
        }
        write_text(&target.root, &result, EditOutcome::Applied.text())?;
        commit_target(
            wiki,
            target,
            &format!("직접 편집({origin_name})"),
            Some(("Krill-Edit", &trailer)),
        )
    })();
    if outcome.is_err() {
        for change in writes {
            report(change.write(change.previous.as_deref()));
        }
        let paths: Vec<_> = edit
            .paths
            .iter()
            .map(String::as_str)
            .chain([&result[..], "index.md"])
            .collect();
        restore_paths(target, &paths);
    }
    outcome
}

fn restore_paths(target: &Target<'_>, paths: &[&str]) {
    report(git(sync::checkout_paths(&target.root, &target.tip, paths)));
}

struct BotWrite {
    path: PathBuf,
    previous: Option<String>,
    next: Option<String>,
}

impl BotWrite {
    fn write(&self, value: Option<&str>) -> Result<(), RpcError> {
        match value {
            Some(text) => {
                create_parent(&self.path)?;
                write_atomic(&self.path, text).map_err(wiki_error)
            }
            None => remove_file(&self.path),
        }
    }
}

fn remove_file(path: &Path) -> Result<(), RpcError> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(io_error(error)),
    }
}

fn bot_writes(
    server: &Server,
    target: &Target<'_>,
    merged: &Path,
    paths: &[String],
) -> Result<Vec<BotWrite>, RpcError> {
    let mut writes = Vec::new();
    let mut bytes = 0;
    for path in paths {
        let file = safe_path(merged, path)?;
        match fs::symlink_metadata(file) {
            Ok(meta) if meta.is_file() => {}
            Ok(_) => return Err(invalid("replica edit must produce a regular file")),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(io_error(error)),
        }
        let Some((name, file)) = bot_file(path) else {
            continue;
        };
        let bot = server
            .store
            .with(|db| db.tx(|tx| registry::get(tx, name)))
            .map_err(store_error)?
            .ok_or_else(|| invalid("replica edit names an unknown bot"))?;
        let rel = if file == "MEMORY.md" {
            file.to_owned()
        } else {
            format!("memory/{file}")
        };
        let previous = read_text(&bot.home, &rel, LIMIT)?;
        if previous != read_text(&target.root, path, LIMIT)? {
            return Err(invalid("bot home has edits that have not been exported"));
        }
        let next = read_text(merged, path, LIMIT)?;
        bytes += previous.as_ref().map_or(0, String::len) + next.as_ref().map_or(0, String::len);
        if bytes > 4 * LIMIT {
            return Err(too_large());
        }
        if file == "MEMORY.md" {
            let text = next
                .as_deref()
                .filter(|text| !text.is_empty())
                .ok_or_else(|| invalid("a bot memory document cannot be deleted"))?;
            let _doc = memory::parse(text).map_err(|error| invalid(error.to_string()))?;
        }
        writes.push(BotWrite {
            path: safe_path(&bot.home, &rel)?,
            previous,
            next,
        });
    }
    Ok(writes)
}

fn preview(root: &Path, path: &str) -> String {
    let Ok(safe) = safe_path(root, path) else {
        return "(읽을 수 없는 파일)".into();
    };
    match fs::metadata(&safe) {
        Ok(meta) if meta.is_file() => {}
        Ok(_) => return "(일반 파일 아님)".into(),
        Err(_) => return "(파일 없음)".into(),
    }
    let Ok(file) = fs::File::open(safe) else {
        return "(읽을 수 없는 파일)".into();
    };
    let mut bytes = Vec::new();
    if file
        .take(PREVIEW as u64 + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return "(읽을 수 없는 파일)".into();
    }
    if bytes.len() > PREVIEW {
        bytes.truncate(PREVIEW);
        return format!(
            "{}\n(나머지는 생략되었습니다.)",
            String::from_utf8_lossy(&bytes)
        );
    }
    String::from_utf8_lossy(&bytes).into_owned()
}

fn conflict_description(
    wiki: &SharedWiki,
    owner: &Target<'_>,
    edit: &EditPatch,
    bytes: &[u8],
) -> Result<String, RpcError> {
    use std::fmt::Write as _;
    let replica = Sandbox::open(&wiki.root, &edit.base_commit, &edit.paths)?;
    let patch = replica.patch(bytes)?;
    let applied = git(sync::apply_3way(&replica.tree, &patch))? == sync::ApplyOutcome::Clean;
    let mut body = String::new();
    for path in edit.paths.iter().take(4) {
        let ours = preview(&owner.root, path);
        let theirs = if applied {
            preview(&replica.tree, path)
        } else {
            "(기준에 적용할 수 없는 패치)".into()
        };
        let _written = writeln!(
            body,
            "{path}\n\n주인 쪽 내용\n{ours}\n\n사본 편집\n{theirs}\n"
        );
    }
    Ok(body)
}

fn edit_inbox_key(host: &str, id: i64) -> String {
    format!("wiki.edit_inbox.{host}.{id}")
}

fn choice_key(id: i64) -> String {
    format!("wiki.edit_choice.{id}")
}

fn kept_key(reference: &str, path: &str) -> String {
    format!("wiki.kept_replica.{reference}:{path}")
}

fn kept(server: &Server, reference: &str, path: &str) -> Result<bool, RpcError> {
    server
        .store
        .with(|db| db.tx(|tx| kv::get(tx, &kept_key(reference, path))))
        .map(|value| value.is_some())
        .map_err(store_error)
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Notice {
    Owner,
    Rejected,
    NewerDraft,
}

fn conflict_inbox(
    server: &Server,
    host: &str,
    id: i64,
    notice: Notice,
    body: &str,
) -> Result<(), RpcError> {
    let key = edit_inbox_key(host, id);
    let created = server
        .store
        .with(|db| {
            db.write(|tx| {
                if kv::get(tx, &key)?.is_some() {
                    return Ok(None);
                }
                let item = inbox::push(
                    tx,
                    &inbox::NewInbox {
                        kind: inbox::InboxKind::WikiConflict,
                        title: match notice {
                            Notice::Owner => "사본 편집 충돌",
                            Notice::Rejected => "사본 편집이 거절되었습니다",
                            Notice::NewerDraft => "최근 사본 편집을 보존했습니다",
                        },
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
                kv::set(tx, &key, &item.id.to_string())?;
                if notice != Notice::Owner {
                    kv::set(tx, &inbox_edit_key(item.id), &id.to_string())?;
                }
                Ok(Some(item.id))
            })
        })
        .map_err(store_error)?;
    if let Some(id) = created {
        server.schedule_inbox(id);
        server.runtime.publish_domain(DomainEvent::Inbox { id });
    }
    Ok(())
}

/// Receives results from the owner, releasing a posted file only if its contents still match.
pub(super) fn receive_results(
    server: &Server,
    wiki: &SharedWiki,
    item: &MovedRef,
) -> Result<BTreeSet<String>, RpcError> {
    let Some(root) = &item.worktree else {
        return Ok(BTreeSet::new());
    };
    if item.old.is_none() || !root.is_dir() {
        return Ok(BTreeSet::new());
    }
    let target = Target {
        name: &item.name,
        root: root.clone(),
        tip: item.new.clone(),
    };
    observe_results(server, wiki, &target)
}

fn observe_results(
    server: &Server,
    wiki: &SharedWiki,
    target: &Target<'_>,
) -> Result<BTreeSet<String>, RpcError> {
    let mut released = BTreeSet::new();
    let Some(tip) = wiki.host_tip(&wiki.local)? else {
        return Ok(released);
    };
    for id in ids(wiki, &tip)? {
        let edit = load_edit(wiki, &tip, id)?;
        if edit.target_ref != target.name {
            continue;
        }
        if server
            .store
            .with(|db| db.tx(|tx| kv::get(tx, &choice_key(id))))
            .map_err(store_error)?
            .is_some()
        {
            clear_edit(wiki, id)?;
            continue;
        }
        match target.outcome(wiki, &wiki.local, id)? {
            Some(EditOutcome::Applied) => {
                released.extend(settle_applied(server, wiki, target, &tip, edit)?);
            }
            Some(EditOutcome::Rejected) => {
                let paths = edit.paths.join(", ");
                conflict_inbox(
                    server,
                    &wiki.local,
                    id,
                    Notice::Rejected,
                    &format!(
                        "{paths}\n주인 쪽 내용을 복원하거나 현재 사본을 계속 보관할 수 있습니다."
                    ),
                )?;
            }
            None => {}
        }
    }
    Ok(released)
}

fn settle_applied(
    server: &Server,
    wiki: &SharedWiki,
    target: &Target<'_>,
    origin_tip: &str,
    edit: EditPatch,
) -> Result<Vec<String>, RpcError> {
    let paths: Vec<_> = edit.paths.iter().map(String::as_str).collect();
    let current = git(sync::diff_patch_paths(
        &target.root,
        &edit.base_commit,
        &paths,
    ))?;
    let sent = patch_bytes(wiki, origin_tip, edit.id)?;
    if current != sent
        && !git(sync::diff_patch_paths(&target.root, &target.tip, &paths))?.is_empty()
    {
        let paths = edit.paths.join(", ");
        conflict_inbox(
            server,
            &wiki.local,
            edit.id,
            Notice::NewerDraft,
            &format!(
                "{paths}\n이전 편집을 보낸 뒤 사본이 바뀌었습니다. 최근 편집을 계속 보관하거나 주인 쪽 내용을 복원할 수 있습니다."
            ),
        )?;
        return Ok(Vec::new());
    }
    restore_owner(target, &paths)?;
    target.reindex(server, wiki, &edit.paths);
    clear_edit(wiki, edit.id)?;
    Ok(edit.paths)
}

fn restore_owner(target: &Target<'_>, paths: &[&str]) -> Result<(), RpcError> {
    for path in paths {
        let file = safe_path(&target.root, path)?;
        if git(sync::tree_paths(&target.root, &target.tip, path))?.is_empty() {
            remove_file(&file)?;
            git(sync::reset_index_paths(&target.root, &target.tip, &[*path]))?;
        } else {
            git(sync::checkout_paths(&target.root, &target.tip, &[*path]))?;
        }
    }
    Ok(())
}

fn clear_edit(wiki: &SharedWiki, id: i64) -> Result<(), RpcError> {
    let work = wiki.own_worktree()?;
    let [meta, patch] = edit_paths(id);
    remove_file(&safe_path(&work, &meta)?)?;
    remove_file(&safe_path(&work, &patch)?)?;
    commit_host_paths(wiki, &work, "사본 편집 보낼 함 정리", &[&meta, &patch])
}

/// Resolves a rejected local edit under the wiki lock.
pub(crate) fn resolve(
    server: &Server,
    wiki: &SharedWiki,
    id: i64,
    choice: EditResolveChoice,
) -> Result<(), RpcError> {
    let key = edit_inbox_key(&wiki.local, id);
    let choice_key = choice_key(id);
    let (item, previous) = server
        .store
        .with(|db| {
            db.tx(|tx| {
                let item = kv::get(tx, &key)?.and_then(|id| id.parse::<i64>().ok());
                Ok((item, kv::get(tx, &choice_key)?))
            })
        })
        .map_err(store_error)?;
    let item = item.ok_or_else(|| invalid("no rejected local edit has that ID"))?;
    let decision = match choice {
        EditResolveChoice::Keep => "keep",
        EditResolveChoice::Revert => "revert",
    };
    if let Some(previous) = previous {
        return if previous == decision {
            Ok(())
        } else {
            Err(invalid("local edit is already resolved"))
        };
    }
    let tip = wiki
        .host_tip(&wiki.local)?
        .ok_or_else(|| invalid("local host ref is missing"))?;
    let edit = load_edit(wiki, &tip, id)?;
    let target = Target::open(wiki, &edit.target_ref)?;
    if target.is_owned(wiki) || target.outcome(wiki, &wiki.local, id)?.is_none() {
        return Err(invalid("owner has not answered this replica edit"));
    }
    if choice == EditResolveChoice::Revert {
        verify_target(wiki, &target)?;
        let paths: Vec<_> = edit.paths.iter().map(String::as_str).collect();
        restore_owner(&target, &paths)?;
        target.reindex(server, wiki, &edit.paths);
    }
    let kept = if choice == EditResolveChoice::Keep {
        edit.paths.as_slice()
    } else {
        &[]
    };
    server
        .store
        .with(|db| {
            db.write(|tx| {
                let _done = inbox::done(tx, item, wall_ms())?;
                for path in kept {
                    kv::set(tx, &kept_key(&edit.target_ref, path), "keep")?;
                }
                kv::set(tx, &choice_key, decision)
            })
        })
        .map_err(store_error)?;
    report(clear_edit(wiki, id));
    server.notify_local_host_ref();
    server
        .runtime
        .publish_domain(DomainEvent::Inbox { id: item });
    Ok(())
}
