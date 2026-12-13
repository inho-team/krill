//! Staging local notes and raw sources for synchronization.

use std::fs::{self, ReadDir};
use std::io;
use std::path::Path;

use krill_ai::wiki::ledger::{self, MaterialKind};
use krill_ai::wiki::share::format::{OutboxNote, OutboxRaw, ResolvedFile};
use krill_ai::wiki::share::plan::{OutboxIds, deletable};
use krill_core::store::Store;
use krill_protocol::{rpc::RpcError, wiki::MAX_RAW_BYTES};

use super::curator_flow::{
    SharedWiki, create_parent, format_error, invalid, io_error, read_main, read_text,
    require_clean, resolved_path, safe_path, too_large, write_text,
};
use crate::server::store_error;

pub(crate) const NOTES: &str = ".krill/outbox/notes";
pub(crate) const RAW: &str = ".krill/outbox/raw";
pub(crate) const RAW_META: &str = ".krill/outbox/raw-meta";
pub(crate) const APPLIED: &str = ".krill/outbox/applied";
pub(crate) const MAX_NOTE_TOML: usize = 128 << 10;

pub(crate) fn entries(path: &Path) -> Result<Option<ReadDir>, RpcError> {
    match fs::read_dir(path) {
        Ok(entries) => Ok(Some(entries)),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(io_error(error)),
    }
}

pub(crate) fn toml_id(path: &str) -> Option<i64> {
    let digits = path.strip_suffix(".toml")?;
    positive_id(digits)
}

pub(crate) fn positive_id(digits: &str) -> Option<i64> {
    let id: i64 = digits.parse().ok()?;
    (id > 0 && id.to_string() == digits).then_some(id)
}

pub(crate) fn valid_filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'_' | b'-'))
        && !matches!(name, "." | "..")
}

/// Largest local material ID already published in the outbox or resolved by the curator.
pub(crate) fn origin_floor(wiki: &SharedWiki, kind: MaterialKind) -> Result<i64, RpcError> {
    let worktree = wiki.own_worktree()?;
    let folder = match kind {
        MaterialKind::Note => NOTES,
        MaterialKind::Raw => RAW_META,
    };
    let mut maximum = 0;
    for entry in entries(&safe_path(&worktree, folder)?)?
        .into_iter()
        .flatten()
    {
        let entry = entry.map_err(io_error)?;
        if let Some(id) = entry.file_name().to_str().and_then(toml_id) {
            maximum = maximum.max(id);
        }
    }
    if let Some(text) = read_main(wiki, &resolved_path(&wiki.local))? {
        let file = ResolvedFile::parse(&text).map_err(|error| format_error(&error))?;
        let acknowledged = match kind {
            MaterialKind::Note => file.notes,
            MaterialKind::Raw => file.raw,
        };
        maximum = maximum.max(acknowledged.into_iter().max().unwrap_or_default());
    }
    Ok(maximum)
}

/// Stages a note on the origin's host ref. The caller holds the wiki lock.
pub(crate) fn stage_note(wiki: &SharedWiki, note: &OutboxNote) -> Result<(), RpcError> {
    let worktree = wiki.own_worktree()?;
    require_clean(&worktree)?;
    let rel = format!("{NOTES}/{}.toml", note.id);
    let text = note.render().map_err(|error| format_error(&error))?;
    if let Some(previous) = read_text(&worktree, &rel, MAX_NOTE_TOML)? {
        if OutboxNote::parse(&previous).map_err(|error| format_error(&error))? == *note {
            return Ok(());
        }
        return Err(invalid("outbox already contains another note with that ID"));
    }
    write_text(&worktree, &rel, &text)?;
    let result = wiki.commit_host(&worktree, "공유 위키 노트 전달");
    if result.is_err() {
        drop(fs::remove_file(worktree.join(rel)));
    }
    result
}

/// Stages raw bytes and their metadata together on the origin's host ref.
pub(crate) fn stage_raw(
    wiki: &SharedWiki,
    raw: &OutboxRaw,
    name: &str,
    bytes: &[u8],
) -> Result<(), RpcError> {
    if !valid_filename(name) || raw.id <= 0 {
        return Err(invalid("invalid raw outbox path"));
    }
    if bytes.len() > MAX_RAW_BYTES {
        return Err(too_large());
    }
    let worktree = wiki.own_worktree()?;
    require_clean(&worktree)?;
    let rel = format!("{RAW}/{}/{name}", raw.id);
    let path = safe_path(&worktree, &rel)?;
    let meta = format!("{RAW_META}/{}.toml", raw.id);
    if path.exists() || safe_path(&worktree, &meta)?.exists() {
        return Err(invalid("raw capture already exists in the outbox"));
    }
    create_parent(&path)?;
    let text = raw.render().map_err(|error| format_error(&error))?;
    let result = (|| {
        fs::write(&path, bytes).map_err(io_error)?;
        write_text(&worktree, &meta, &text)?;
        wiki.commit_host(&worktree, "공유 위키 원본 전달")
    })();
    if result.is_err() {
        drop(fs::remove_file(path));
        drop(fs::remove_file(worktree.join(meta)));
    }
    result
}

/// Deletes only acknowledged notes and raw files from the local outbox under the wiki lock.
#[cfg_attr(
    not(test),
    expect(
        dead_code,
        reason = "The 4E main receive hook is integrated after the parallel packages merge"
    )
)]
pub(crate) fn clear_resolved(wiki: &SharedWiki, store: &mut Store) -> Result<bool, RpcError> {
    let Some(text) = read_main(wiki, &resolved_path(&wiki.local))? else {
        return Ok(false);
    };
    let resolved = ResolvedFile::parse(&text).map_err(|error| format_error(&error))?;
    let worktree = wiki.own_worktree()?;
    let notes = deletable(OutboxIds::Notes(&file_ids(&worktree, NOTES)?), &resolved);
    let raw = deletable(OutboxIds::Raw(&file_ids(&worktree, RAW_META)?), &resolved);
    if !notes.is_empty() || !raw.is_empty() {
        require_clean(&worktree)?;
        for id in &notes {
            fs::remove_file(safe_path(&worktree, &format!("{NOTES}/{id}.toml"))?)
                .map_err(io_error)?;
        }
        for id in &raw {
            remove_raw(&worktree, *id)?;
        }
        wiki.commit_host(&worktree, "공유 위키 보낼 함 비우기")?;
    }
    store
        .write(|tx| ledger::mark_resolved(tx, &wiki.local, &resolved))
        .map_err(store_error)?;
    Ok(!notes.is_empty() || !raw.is_empty())
}

fn file_ids(root: &Path, dir: &str) -> Result<Vec<i64>, RpcError> {
    let mut ids = Vec::new();
    for entry in entries(&safe_path(root, dir)?)?.into_iter().flatten() {
        let entry = entry.map_err(io_error)?;
        if let Some(id) = entry.file_name().to_str().and_then(toml_id) {
            ids.push(id);
        }
    }
    Ok(ids)
}

fn remove_raw(root: &Path, id: i64) -> Result<(), RpcError> {
    let raw = safe_path(root, &format!("{RAW}/{id}"))?;
    if raw.exists() {
        fs::remove_dir_all(raw).map_err(io_error)?;
    }
    fs::remove_file(safe_path(root, &format!("{RAW_META}/{id}.toml"))?).map_err(io_error)
}
