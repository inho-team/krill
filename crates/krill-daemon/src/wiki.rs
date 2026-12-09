//! The global wiki folder: where it lives, first-use setup, direct edits and the search index.

pub(crate) mod diff;
pub(crate) mod index_handle;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use jiff::Timestamp;
use jiff::tz::TimeZone;
use krill_core::git::GitError;
use krill_core::git::commit::{commit_all, dirty_paths, init_if_missing};
use krill_core::store::StoreError;
use krill_core::wiki::WikiError;
use krill_core::wiki::apply::append_log;
use krill_core::wiki::index::{log_entry, render_index};
use krill_core::wiki::page::scan;
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;

use crate::server::{reject, store_error};
use index_handle::IndexHandle;

const PROFILE: &str = "+++\ntitle = \"Profile\"\n+++\n";

/// Returns the wiki folder: `KRILL_WIKI_DIR`, or `~/krill/wiki`.
///
/// # Errors
///
/// Returns an error when neither `KRILL_WIKI_DIR` nor the user's home directory is known.
pub(crate) fn wiki_root() -> io::Result<PathBuf> {
    if let Some(dir) = std::env::var_os("KRILL_WIKI_DIR").filter(|dir| !dir.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .filter(|home| !home.is_empty())
        .ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "home directory is unknown"))?;
    Ok(PathBuf::from(home).join("krill").join("wiki"))
}

/// Daemon-wide wiki state: one lock for every wiki operation and the lazy search index.
pub(crate) struct WikiService {
    lock: Mutex<()>,
    pub(crate) index: IndexHandle,
}

impl WikiService {
    /// Creates the service; the search index file is opened only on first use.
    pub(crate) fn new(index_path: PathBuf) -> Self {
        Self {
            lock: Mutex::new(()),
            index: IndexHandle::new(index_path),
        }
    }

    /// Takes the wiki lock and prepares the folder on first use.
    ///
    /// Holding the returned guard serializes file writes, commits and batch decisions, so
    /// one batch can never be applied twice at once.
    ///
    /// # Errors
    ///
    /// Returns `wiki_io` or a Git error code when the folder cannot be prepared.
    pub(crate) fn open(&self) -> Result<Wiki<'_>, RpcError> {
        let guard = self.lock.lock().unwrap_or_else(PoisonError::into_inner);
        let root = wiki_root().map_err(|error| wiki_error(WikiError::Io(error)))?;
        prepare(&root)?;
        Ok(Wiki {
            _guard: guard,
            root,
        })
    }
}

/// The wiki folder while the wiki lock is held.
pub(crate) struct Wiki<'a> {
    _guard: MutexGuard<'a, ()>,
    /// The wiki folder.
    pub(crate) root: PathBuf,
}

impl Wiki<'_> {
    /// Commits edits the user made by hand, after regenerating the index and logging them.
    ///
    /// Returns `true` when there was anything to commit.
    ///
    /// # Errors
    ///
    /// Returns `wiki_io` or a Git error code when a step fails.
    pub(crate) fn sync_direct_edits(&self, now: i64, tz: &TimeZone) -> Result<bool, RpcError> {
        let paths = dirty_paths(&self.root).map_err(|error| git_error(&error))?;
        if paths.is_empty() {
            return Ok(false);
        }
        write_index(&self.root)?;
        let lines: Vec<String> = paths.iter().map(|path| format!("- {path}")).collect();
        append_log(&self.root, &log_entry(&stamp(now, tz), "직접 편집", &lines))
            .map_err(wiki_error)?;
        let _sha = commit_all(&self.root, "직접 편집").map_err(|error| git_error(&error))?;
        Ok(true)
    }
}

/// Creates the folder layout, and on the first run the repository, profile and index.
fn prepare(root: &Path) -> Result<(), RpcError> {
    let io = |error: io::Error| wiki_error(WikiError::Io(error));
    fs::create_dir_all(root.join("pages")).map_err(io)?;
    fs::create_dir_all(root.join("raw")).map_err(io)?;
    if !init_if_missing(root).map_err(|error| git_error(&error))? {
        return Ok(());
    }
    let profile = root.join("pages").join("profile.md");
    if !profile.exists() {
        fs::write(&profile, PROFILE).map_err(io)?;
    }
    write_index(root)?;
    let _sha = commit_all(root, "위키 시작").map_err(|error| git_error(&error))?;
    Ok(())
}

/// Rewrites `index.md` from the pages on disk.
///
/// # Errors
///
/// Returns `wiki_io` when the pages cannot be read or the index cannot be written.
pub(crate) fn write_index(root: &Path) -> Result<(), RpcError> {
    let text = render_index(&scan(root).map_err(wiki_error)?);
    write_replacing(&root.join("index.md"), text.as_bytes())
        .map_err(|error| wiki_error(WikiError::Io(error)))
}

/// Writes `bytes` to `target` through a temporary file in the same folder.
fn write_replacing(target: &Path, bytes: &[u8]) -> io::Result<()> {
    let temp = target.with_extension(format!("tmp-{}", std::process::id()));
    let result = fs::write(&temp, bytes).and_then(|()| fs::rename(&temp, target));
    if result.is_err() {
        drop(fs::remove_file(&temp));
    }
    result
}

fn local(now: i64, tz: &TimeZone) -> jiff::civil::DateTime {
    tz.to_datetime(Timestamp::from_millisecond(now).unwrap_or(Timestamp::UNIX_EPOCH))
}

/// Formats `now` (Unix milliseconds) as `YYYY-MM-DD HH:MM` in `tz`.
pub(crate) fn stamp(now: i64, tz: &TimeZone) -> String {
    let at = local(now, tz);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}",
        at.year(),
        at.month(),
        at.day(),
        at.hour(),
        at.minute()
    )
}

/// Returns the `raw/YYYY/MM` folder for a source added at `now` in `tz`.
pub(crate) fn raw_month(now: i64, tz: &TimeZone) -> String {
    let at = local(now, tz);
    format!("raw/{:04}/{:02}", at.year(), at.month())
}

/// Maps a wiki failure to its RPC error code.
pub(crate) fn wiki_error(error: WikiError) -> RpcError {
    match error {
        WikiError::Store(error) => store_error(error),
        error => store_error(reject(error.code(), error.to_string())),
    }
}

/// Maps a Git failure in the wiki folder to its RPC error code.
pub(crate) fn git_error(error: &GitError) -> RpcError {
    store_error(reject(error.code(), format!("wiki git: {error}")))
}

/// Maps a filesystem failure in the wiki folder to `wiki_io`.
pub(crate) fn io_error(error: &io::Error) -> StoreError {
    reject(errors::WIKI_IO, format!("wiki io: {error}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn stamps_use_the_time_zone() {
        let tz = TimeZone::get("Asia/Seoul").unwrap();
        // 2026-12-09T23:30:00Z is the next day in Seoul.
        let now = 1_796_859_000_000;
        assert_eq!(stamp(now, &tz), "2026-12-10 08:30");
        assert_eq!(raw_month(now, &tz), "raw/2026/12");
    }
}
