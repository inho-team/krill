//! Session-owned recovery for unsaved documents.

use std::collections::BTreeSet;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::UNIX_EPOCH;

use krill_core::editor::{EDIT_MAX_BYTES, file};
use serde::{Deserialize, Serialize};

use crate::runtime::{diagnostic, now_ms};

pub(crate) const RECOVERY_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const RECOVERY_BYTES: u64 = (6 * EDIT_MAX_BYTES + 65_536) as u64;

pub(crate) struct Recovery {
    dir: PathBuf,
    pinned: Mutex<BTreeSet<PathBuf>>,
}

#[derive(Serialize, Deserialize)]
struct Record {
    path: PathBuf,
    disk_hash: Option<String>,
    text: String,
    saved_at_ms: i64,
}

pub(crate) struct Recovered {
    pub(crate) disk_hash: Option<String>,
    pub(crate) text: String,
}

impl Recovery {
    pub(crate) fn new(dir: PathBuf) -> Self {
        Self {
            dir,
            pinned: Mutex::default(),
        }
    }

    pub(crate) fn store(
        &self,
        path: &Path,
        disk_hash: Option<&str>,
        text: &str,
        now_ms: i64,
    ) -> io::Result<()> {
        create_dir(&self.dir)?;
        let record = Record {
            path: path.to_path_buf(),
            disk_hash: disk_hash.map(str::to_owned),
            text: text.into(),
            saved_at_ms: now_ms,
        };
        let path = self.record_path(path);
        let (temp, mut output) = temp_file(&self.dir)?;
        let written = serde_json::to_writer(&mut output, &record)
            .map_err(io::Error::other)
            .and_then(|()| output.flush())
            .and_then(|()| output.sync_all());
        drop(output);
        let result = written.and_then(|()| {
            let _pinned = self.pinned();
            fs::rename(&temp, path)
        });
        if result.is_err() {
            let _removed = fs::remove_file(temp);
        }
        result
    }

    pub(crate) fn load(&self, path: &Path, now_ms: i64) -> io::Result<Option<Recovered>> {
        let file = self.record_path(path);
        let mut pinned = self.pinned();
        if pinned.contains(&file) {
            return Ok(None);
        }
        let record = match read(&file) {
            Ok(record) => record,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        if record.path != path {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "recovery path mismatch",
            ));
        }
        if expired(record.saved_at_ms, now_ms) {
            let _removed = remove(&file)?;
            return Ok(None);
        }
        let _pinned = pinned.insert(file);
        Ok(Some(Recovered {
            disk_hash: record.disk_hash,
            text: record.text,
        }))
    }

    pub(crate) fn discard(&self, path: &Path) -> io::Result<()> {
        let file = self.record_path(path);
        let mut pinned = self.pinned();
        let _removed = pinned.remove(&file);
        remove(&file).map(|_| ())
    }

    pub(crate) fn unpin(&self, path: &Path) {
        let _removed = self.pinned().remove(&self.record_path(path));
    }

    fn pinned(&self) -> MutexGuard<'_, BTreeSet<PathBuf>> {
        self.pinned.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn sweep(&self, now_ms: i64) -> io::Result<usize> {
        let entries = match fs::read_dir(&self.dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(0),
            Err(error) => return Err(error),
        };
        let mut count = 0;
        for entry in entries {
            let entry = entry?;
            if !is_record_name(&entry.file_name()) {
                continue;
            }
            if self.remove_expired(&entry.path(), now_ms)? {
                count += 1;
            }
        }
        Ok(count)
    }

    fn remove_expired(&self, file: &Path, now_ms: i64) -> io::Result<bool> {
        // Keep the metadata check and removal atomic with publication of new records.
        let pinned = self.pinned();
        if pinned.contains(file) {
            return Ok(false);
        }
        let metadata = match fs::symlink_metadata(file) {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
            Err(error) => return Err(error),
        };
        if metadata.is_file()
            && let Ok(modified) = metadata.modified()?.duration_since(UNIX_EPOCH)
            && expired(
                i64::try_from(modified.as_millis()).unwrap_or(i64::MAX),
                now_ms,
            )
        {
            return remove(file);
        }
        Ok(false)
    }

    pub(crate) fn sweep_now(&self) {
        if let Err(error) = self.sweep(timestamp()) {
            diagnostic(format_args!("cannot expire editor recovery files: {error}"));
        }
    }

    fn record_path(&self, path: &Path) -> PathBuf {
        let hash = file::hash(path.as_os_str().as_encoded_bytes());
        self.dir.join(format!("{hash}.json"))
    }
}

pub(super) fn timestamp() -> i64 {
    i64::try_from(now_ms()).unwrap_or(i64::MAX)
}

fn read(path: &Path) -> io::Result<Record> {
    let file = File::open(path)?;
    let mut bytes = Vec::new();
    let size = file.take(RECOVERY_BYTES + 1).read_to_end(&mut bytes)?;
    if size as u64 > RECOVERY_BYTES {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "recovery file is too large",
        ));
    }
    serde_json::from_slice(&bytes)
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn expired(saved_at_ms: i64, now_ms: i64) -> bool {
    now_ms.saturating_sub(saved_at_ms) >= RECOVERY_TTL_MS
}

fn remove(path: &Path) -> io::Result<bool> {
    match fs::remove_file(path) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

fn is_record_name(name: &std::ffi::OsStr) -> bool {
    name.to_str()
        .and_then(|name| name.strip_suffix(".json"))
        .is_some_and(|hash| hash.len() == 64 && hash.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

fn create_dir(dir: &Path) -> io::Result<()> {
    #[cfg(unix)]
    {
        crate::platform::private_dir(dir)
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(dir)
    }
}

fn temp_file(dir: &Path) -> io::Result<(PathBuf, File)> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    loop {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let path = dir.join(format!(".recovery-{}-{id}.tmp", std::process::id()));
        #[cfg(unix)]
        let file = crate::platform::private_file(&path);
        #[cfg(not(unix))]
        let file = File::create_new(&path);
        match file {
            Ok(file) => return Ok((path, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use super::{RECOVERY_TTL_MS, Recovery};

    fn fixture(label: &str) -> (PathBuf, Recovery) {
        let path =
            std::env::temp_dir().join(format!("krill-recovery-{label}-{}", std::process::id()));
        let recovery = Recovery::new(path.clone());
        (path, recovery)
    }

    #[test]
    fn store_then_load_round_trips_and_pins_record() {
        let (dir, recovery) = fixture("roundtrip");
        let path = dir.join("document");
        recovery.store(&path, Some("base"), "한글😀", 100).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file = fs::read_dir(&dir).unwrap().next().unwrap().unwrap().path();
            assert_eq!(
                fs::metadata(file).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
        let restored = recovery.load(&path, 101).unwrap().unwrap();
        assert_eq!(
            (restored.disk_hash.as_deref(), restored.text.as_str()),
            (Some("base"), "한글😀")
        );
        assert!(recovery.load(&path, 102).unwrap().is_none());
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        recovery.discard(&path).unwrap();
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn load_ignores_and_deletes_expired() {
        let (dir, recovery) = fixture("take");
        let path = dir.join("document");
        recovery.store(&path, None, "old", 100).unwrap();
        assert!(
            recovery
                .load(&path, 100 + RECOVERY_TTL_MS + 1)
                .unwrap()
                .is_none()
        );
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn sweep_counts_only_expired() {
        let (dir, recovery) = fixture("sweep");
        let now = 100 + RECOVERY_TTL_MS;
        let expired = dir.join("expired");
        recovery.store(&expired, None, "old", 0).unwrap();
        fs::File::options()
            .write(true)
            .open(recovery.record_path(&expired))
            .unwrap()
            .set_modified(std::time::UNIX_EPOCH)
            .unwrap();
        recovery.store(&dir.join("live"), None, "new", now).unwrap();
        fs::write(dir.join("other.json"), b"other").unwrap();
        assert_eq!(recovery.sweep(now).unwrap(), 1);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        assert_eq!(
            recovery.load(&dir.join("live"), now).unwrap().unwrap().text,
            "new"
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
