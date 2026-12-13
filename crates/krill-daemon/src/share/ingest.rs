//! Import of notes and raw sources from accepted host refs.

use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read as _};
use std::path::Path;

use jiff::tz::TimeZone;
use krill_ai::wiki::ledger::{self, MaterialKind, MaterialStatus};
use krill_ai::wiki::share::format::{AppliedFile, OutboxNote, OutboxRaw, ResolvedFile};
use krill_ai::wiki::share::plan::ingest_new;
use krill_core::store::Store;
use krill_ide::git::commit::{commit_all, dirty_paths};
use krill_ide::git::sync::changed_paths;
use krill_protocol::{rpc::RpcError, wiki::MAX_RAW_BYTES, wire::MAX_PAYLOAD};

use super::curator_flow::{
    SharedWiki, create_parent, format_error, git, invalid, io_error, read_main, read_text,
    reconcile_applied, require_clean, resolved_path, safe_path, too_large,
};
use super::outbox::{
    APPLIED, MAX_NOTE_TOML, NOTES, RAW, RAW_META, positive_id, toml_id, valid_filename,
};
use crate::server::{Server, reject, store_error};
use crate::wiki::raw_month;

/// Counts the changes imported from one accepted host ref.
#[derive(Debug, Default, PartialEq, Eq)]
pub(crate) struct IngestReport {
    pub(crate) notes: usize,
    pub(crate) raw: usize,
    pub(crate) applied: usize,
}

/// Receives a materialized host tip while the wiki lock is held.
pub(super) fn accepted_host(
    server: &Server,
    wiki: &SharedWiki,
    host: &str,
    tip: &str,
    root: &Path,
) -> Result<(), RpcError> {
    let timezone = server.jobs.config().timezone;
    server
        .store
        .with(|store| {
            from_host(wiki, store, host, tip, root, &timezone)
                .and_then(|_| super::curator_flow::write_resolved(wiki, store))
                .map(|_| ())
                .map_err(|error| reject(krill_protocol::errors::WIKI_IO, error.message))
        })
        .map_err(store_error)
}

/// Imports outbox writes made on the curator itself under the caller's wiki lock.
pub(crate) fn local_outbox(server: &Server, wiki: &SharedWiki) {
    if !wiki.is_curator() {
        return;
    }
    let imported = (|| {
        let tip = wiki
            .host_tip(&wiki.local)?
            .ok_or_else(|| invalid("local host ref is missing"))?;
        accepted_host(server, wiki, &wiki.local, &tip, &wiki.own_worktree()?)
    })();
    if let Err(error) = imported {
        crate::runtime::diagnostic(format_args!(
            "cannot ingest local wiki outbox: {}",
            error.message
        ));
    }
}

/// Imports one accepted ref using its refreshed detached worktree, under the wiki lock.
pub(crate) fn from_host(
    wiki: &SharedWiki,
    store: &mut Store,
    host: &str,
    tip: &str,
    worktree: &Path,
    timezone: &TimeZone,
) -> Result<IngestReport, RpcError> {
    wiki.require_main()?;
    if wiki.host(host).is_none() || wiki.host_tip(host)?.as_deref() != Some(tip) {
        return Err(invalid("outbox does not belong to the accepted host ref"));
    }
    wiki.verify_worktree(worktree, tip)?;
    if git(dirty_paths(worktree))?
        .iter()
        .any(|path| path.starts_with(".krill/outbox/"))
    {
        return Err(invalid("host outbox contains uncommitted changes"));
    }
    let manifest = Manifest::at(wiki, tip)?;
    let resolved = resolved_ids(wiki, host)?;
    let mut report = IngestReport::default();
    for (id, rel) in manifest.notes {
        if !resolved.0.contains(&id) {
            report.notes += usize::from(import_note(store, worktree, host, id, &rel)?);
        }
    }
    for (id, rel) in manifest.raw {
        if !resolved.1.contains(&id) {
            let source = manifest
                .payload
                .get(&id)
                .ok_or_else(|| invalid("raw outbox payload is missing"))?;
            report.raw += usize::from(import_raw(
                wiki,
                store,
                worktree,
                host,
                (&rel, source),
                timezone,
            )?);
        }
    }
    for (batch, rel) in manifest.applied {
        let text = required(worktree, &rel, MAX_PAYLOAD)?;
        let result = AppliedFile::parse(&text).map_err(|error| format_error(&error))?;
        if result.batch != batch {
            return Err(invalid("outbox result ID does not match its path"));
        }
        report.applied += usize::from(reconcile_applied(wiki, store, host, &result)?);
    }
    Ok(report)
}

pub(crate) fn from_available_hosts(
    wiki: &SharedWiki,
    store: &mut Store,
    timezone: &TimeZone,
) -> Result<(), RpcError> {
    for host in &wiki.roster.hosts {
        let Some(tip) = wiki.host_tip(&host.id)? else {
            continue;
        };
        let worktree = if host.id == wiki.local {
            wiki.own_worktree()?
        } else {
            wiki.worktree(&host.id)?
        };
        if worktree.is_dir() {
            let _report = from_host(wiki, store, &host.id, &tip, &worktree, timezone)?;
        }
    }
    Ok(())
}

#[derive(Default)]
struct Manifest {
    notes: Vec<(i64, String)>,
    raw: Vec<(i64, String)>,
    applied: Vec<(i64, String)>,
    payload: BTreeMap<i64, String>,
}

impl Manifest {
    fn at(wiki: &SharedWiki, tip: &str) -> Result<Self, RpcError> {
        let mut manifest = Self::default();
        for path in git(changed_paths(&wiki.root, None, tip))? {
            manifest.add(path)?;
        }
        Ok(manifest)
    }

    fn add(&mut self, path: String) -> Result<(), RpcError> {
        let Some((folder, file)) = path.rsplit_once('/') else {
            return Ok(());
        };
        let group = match folder {
            NOTES => &mut self.notes,
            RAW_META => &mut self.raw,
            APPLIED => &mut self.applied,
            _ => return self.add_raw(folder, file, &path),
        };
        if let Some(id) = toml_id(file) {
            group.push((id, path));
        }
        Ok(())
    }

    fn add_raw(&mut self, folder: &str, name: &str, path: &str) -> Result<(), RpcError> {
        if let Some(id) = folder
            .strip_prefix(RAW)
            .and_then(|tail| tail.strip_prefix('/'))
            .and_then(positive_id)
            && (!valid_filename(name) || self.payload.insert(id, path.into()).is_some())
        {
            return Err(invalid("invalid or repeated raw outbox payload"));
        }
        Ok(())
    }
}

fn resolved_ids(wiki: &SharedWiki, host: &str) -> Result<(BTreeSet<i64>, BTreeSet<i64>), RpcError> {
    let resolved = read_main(wiki, &resolved_path(host))?
        .map(|text| ResolvedFile::parse(&text))
        .transpose()
        .map_err(|error| format_error(&error))?
        .unwrap_or_default();
    Ok((
        resolved.notes.into_iter().collect(),
        resolved.raw.into_iter().collect(),
    ))
}

fn required(root: &Path, rel: &str, limit: usize) -> Result<String, RpcError> {
    read_text(root, rel, limit)?.ok_or_else(|| invalid(format!("outbox file is missing: {rel}")))
}

fn unknown_origin(
    store: &mut Store,
    kind: MaterialKind,
    host: &str,
    id: i64,
) -> Result<bool, RpcError> {
    let existing = store
        .tx(|tx| ledger::material_origin(tx, kind, host, id))
        .map_err(store_error)?;
    let known = existing.is_some_and(|(_, status)| status != MaterialStatus::Forwarded);
    let origins = known
        .then_some((host.to_owned(), id))
        .into_iter()
        .collect::<BTreeSet<_>>();
    Ok(!ingest_new(&[(host.to_owned(), id)], &origins).is_empty())
}

fn import_note(
    store: &mut Store,
    root: &Path,
    host: &str,
    id: i64,
    rel: &str,
) -> Result<bool, RpcError> {
    if !unknown_origin(store, MaterialKind::Note, host, id)? {
        return Ok(false);
    }
    let note = OutboxNote::parse(&required(root, rel, MAX_NOTE_TOML)?)
        .map_err(|error| format_error(&error))?;
    if note.id != id {
        return Err(invalid("outbox note ID does not match its path"));
    }
    store
        .write(|tx| ledger::ingest_note(tx, host, &note))
        .map_err(store_error)
}

fn import_raw(
    wiki: &SharedWiki,
    store: &mut Store,
    root: &Path,
    host: &str,
    paths: (&str, &str),
    timezone: &TimeZone,
) -> Result<bool, RpcError> {
    let (meta, source) = paths;
    let id = Path::new(meta)
        .file_name()
        .and_then(|name| name.to_str())
        .and_then(toml_id)
        .ok_or_else(|| invalid("raw metadata has an invalid path"))?;
    if !unknown_origin(store, MaterialKind::Raw, host, id)? {
        return Ok(false);
    }
    let raw = OutboxRaw::parse(&required(root, meta, MAX_NOTE_TOML)?)
        .map_err(|error| format_error(&error))?;
    if raw.id != id {
        return Err(invalid("raw capture ID does not match its path"));
    }
    let name = source
        .rsplit('/')
        .next()
        .ok_or_else(|| invalid("raw capture has no name"))?;
    let rel = format!("{}/{host}-{id}-{name}", raw_month(raw.added_at, timezone));
    require_clean(&wiki.root)?;
    let target = safe_path(&wiki.root, &rel)?;
    if !target.exists() {
        copy_raw(&safe_path(root, source)?, &target)?;
        if let Err(error) = git(commit_all(&wiki.root, "공유 위키 원본 들이기")) {
            drop(fs::remove_file(&target));
            return Err(error);
        }
    }
    store
        .write(|tx| ledger::ingest_raw(tx, host, &raw, &rel))
        .map_err(store_error)
}

fn copy_raw(source: &Path, target: &Path) -> Result<(), RpcError> {
    let meta = fs::metadata(source).map_err(io_error)?;
    if !meta.is_file() {
        return Err(invalid("raw outbox payload is not a regular file"));
    }
    if meta.len() > MAX_RAW_BYTES as u64 {
        return Err(too_large());
    }
    create_parent(target)?;
    let temp = target.with_extension(format!("krill-{}.tmp", std::process::id()));
    let mut output = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(io_error)?;
    let result = (|| {
        let mut input = File::open(source)
            .map_err(io_error)?
            .take(MAX_RAW_BYTES as u64 + 1);
        if io::copy(&mut input, &mut output).map_err(io_error)? > MAX_RAW_BYTES as u64 {
            return Err(too_large());
        }
        fs::rename(&temp, target).map_err(io_error)
    })();
    if result.is_err() {
        drop(fs::remove_file(temp));
    }
    result
}
