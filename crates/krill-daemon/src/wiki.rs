//! The global wiki folder: where it lives, first-use setup, direct edits and the search index.

pub(crate) mod curate;
pub(crate) mod diff;
pub(crate) mod index_handle;

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use jiff::Timestamp;
use jiff::tz::TimeZone;
use krill_ai::wiki::WikiError;
use krill_ai::wiki::apply::{append_log, write_atomic};
use krill_ai::wiki::index::{log_entry, render_index};
use krill_ai::wiki::page::{scan, validate_path};
use krill_core::store::StoreError;
use krill_ide::git::GitError;
use krill_ide::git::commit::{commit_all, dirty_paths, has_commits, init_if_missing};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;

use crate::runtime::diagnostic;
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
        let snapshot = Snapshot::take(&self.root, ["index.md", "log.md"]);
        let committed = (|| {
            write_index(&self.root)?;
            let lines: Vec<String> = paths.iter().map(|path| format!("- {path}")).collect();
            append_log(&self.root, &log_entry(&stamp(now, tz), "직접 편집", &lines))
                .map_err(wiki_error)?;
            commit_all(&self.root, "직접 편집").map_err(|error| git_error(&error))
        })();
        if committed.is_err() {
            // The user's own edits stay; only the index and log written here are undone.
            snapshot.restore();
        }
        committed.map(|_sha| true)
    }
}

/// Contents of the files a wiki step may change, taken before the step.
///
/// Restoring puts every file back as it was, so a step that fails before its commit leaves
/// the working tree at `HEAD` again.
pub(crate) struct Snapshot {
    files: Vec<(PathBuf, Option<Vec<u8>>)>,
}

impl Snapshot {
    /// Records the current contents of `paths` (relative to `root`); a missing file is `None`.
    ///
    /// Paths that are invalid or lead through a symbolic link are left out: the wiki never
    /// writes through them, and restoring must not either.
    pub(crate) fn take<'a>(root: &Path, paths: impl IntoIterator<Item = &'a str>) -> Self {
        let files = paths
            .into_iter()
            .filter_map(|path| {
                let file = readable(root, path).ok()?;
                match fs::read(&file) {
                    Ok(bytes) => Some((file, Some(bytes))),
                    Err(error) if error.kind() == io::ErrorKind::NotFound => Some((file, None)),
                    Err(_) => None,
                }
            })
            .collect();
        Self { files }
    }

    /// Puts every recorded file back, logging what cannot be restored.
    pub(crate) fn restore(&self) {
        for (file, before) in &self.files {
            let now = fs::read(file).ok();
            if now == *before {
                continue;
            }
            let result = match before {
                Some(bytes) => fs::write(file, bytes),
                None => fs::remove_file(file),
            };
            if let Err(error) = result {
                diagnostic(format_args!(
                    "cannot restore wiki file {}: {error}",
                    file.display()
                ));
            }
        }
    }
}

/// Resolves a wiki file: `index.md`, `log.md` or a page, never through a symbolic link.
///
/// # Errors
///
/// Returns [`WikiError::PathInvalid`] for any other path or one that leads through a
/// symbolic link, and [`WikiError::Io`] when a component cannot be inspected.
pub(crate) fn readable(root: &Path, path: &str) -> Result<PathBuf, WikiError> {
    if path != "index.md" && path != "log.md" {
        validate_path(path)?;
    }
    let mut current = root.to_path_buf();
    for part in path.split('/') {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => {
                return Err(WikiError::PathInvalid(path.to_owned()));
            }
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => break,
            Err(error) => return Err(error.into()),
        }
    }
    Ok(current)
}

/// Creates the folder layout, and until the first commit exists the repository, profile
/// and index.
///
/// A run that stopped after `git init` but before the first commit is completed by the next.
fn prepare(root: &Path) -> Result<(), RpcError> {
    let io = |error: io::Error| wiki_error(WikiError::Io(error));
    fs::create_dir_all(root.join("pages")).map_err(io)?;
    fs::create_dir_all(root.join("raw")).map_err(io)?;
    let created = init_if_missing(root).map_err(|error| git_error(&error))?;
    if !created && has_commits(root).map_err(|error| git_error(&error))? {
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
    write_atomic(&root.join("index.md"), &text).map_err(wiki_error)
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

#[cfg(unix)]
impl WikiService {
    /// Serializes a sync operation on a repository that has already been initialized.
    pub(crate) fn lock_existing(&self, root: PathBuf) -> Wiki<'_> {
        Wiki {
            _guard: self.lock.lock().unwrap_or_else(PoisonError::into_inner),
            root,
        }
    }
}

#[cfg(test)]
mod tests {
    use std::process::Command;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    fn temp_root() -> PathBuf {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let root =
            std::env::temp_dir().join(format!("krill-wiki-prepare-{}-{id}", std::process::id()));
        drop(fs::remove_dir_all(&root));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn git_init(root: &Path) {
        let status = Command::new("git")
            .args(["init", "--quiet"])
            .current_dir(root)
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn prepare_finishes_after_init_without_commit() {
        let root = temp_root();
        // A previous run created the repository and stopped before the first commit.
        git_init(&root);
        prepare(&root).unwrap();
        assert!(has_commits(&root).unwrap());
        assert!(root.join("pages/profile.md").is_file());
        assert!(root.join("index.md").is_file());
        assert_eq!(dirty_paths(&root).unwrap(), Vec::<String>::new());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn prepare_retries_failed_first_commit() {
        let root = temp_root();
        git_init(&root);
        fs::write(root.join(".git/index.lock"), "").unwrap();
        assert!(prepare(&root).is_err());
        assert!(!has_commits(&root).unwrap());
        fs::remove_file(root.join(".git/index.lock")).unwrap();
        prepare(&root).unwrap();
        assert!(has_commits(&root).unwrap());
        assert_eq!(dirty_paths(&root).unwrap(), Vec::<String>::new());
        // Once committed, later calls change nothing.
        prepare(&root).unwrap();
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn index_is_written_through_a_hidden_temporary_file() {
        let root = temp_root();
        fs::create_dir_all(root.join("pages")).unwrap();
        write_index(&root).unwrap();
        let names: Vec<String> = fs::read_dir(&root)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert!(names.iter().all(|name| !name.contains("tmp")), "{names:?}");
        assert!(root.join("index.md").is_file());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn snapshot_restores_written_and_created_files() {
        let root = temp_root();
        fs::create_dir_all(root.join("pages")).unwrap();
        fs::write(root.join("index.md"), "old index").unwrap();
        let snapshot = Snapshot::take(&root, ["index.md", "log.md", "pages/a.md"]);
        fs::write(root.join("index.md"), "new index").unwrap();
        fs::write(root.join("log.md"), "log").unwrap();
        fs::write(root.join("pages/a.md"), "a").unwrap();
        snapshot.restore();
        assert_eq!(
            fs::read_to_string(root.join("index.md")).unwrap(),
            "old index"
        );
        assert!(!root.join("log.md").exists() && !root.join("pages/a.md").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn stamps_use_the_time_zone() {
        let tz = TimeZone::get("Asia/Seoul").unwrap();
        // 2026-12-09T23:30:00Z is the next day in Seoul.
        let now = 1_796_859_000_000;
        assert_eq!(stamp(now, &tz), "2026-12-10 08:30");
        assert_eq!(raw_month(now, &tz), "raw/2026/12");
    }
}
