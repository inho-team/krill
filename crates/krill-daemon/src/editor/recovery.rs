//! Session-owned recovery for unsaved documents.

use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use krill_core::editor::{EDIT_MAX_BYTES, file};
use serde::{Deserialize, Serialize};

use crate::runtime::{diagnostic, now_ms};

pub(crate) const RECOVERY_TTL_MS: i64 = 24 * 60 * 60 * 1000;
const RECOVERY_BYTES: u64 = (6 * EDIT_MAX_BYTES + 65_536) as u64;

pub(crate) struct Recovery {
    dir: PathBuf,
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
        Self { dir }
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
        let result = written.and_then(|()| fs::rename(&temp, path));
        if result.is_err() {
            let _removed = fs::remove_file(temp);
        }
        result
    }

    pub(crate) fn take(&self, path: &Path, now_ms: i64) -> io::Result<Option<Recovered>> {
        let file = self.record_path(path);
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
        fs::remove_file(&file)?;
        if expired(&record, now_ms) {
            return Ok(None);
        }
        Ok(Some(Recovered {
            disk_hash: record.disk_hash,
            text: record.text,
        }))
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
            if !entry.file_type()?.is_file() || !is_record_name(&entry.file_name()) {
                continue;
            }
            let path = entry.path();
            if read(&path).is_ok_and(|record| expired(&record, now_ms)) {
                fs::remove_file(&path)?;
                count += 1;
            }
        }
        Ok(count)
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

fn expired(record: &Record, now_ms: i64) -> bool {
    now_ms.saturating_sub(record.saved_at_ms) >= RECOVERY_TTL_MS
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
    fn store_then_take_round_trips() {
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
        let restored = recovery.take(&path, 101).unwrap().unwrap();
        assert_eq!(
            (restored.disk_hash.as_deref(), restored.text.as_str()),
            (Some("base"), "한글😀")
        );
        assert!(recovery.take(&path, 102).unwrap().is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn take_ignores_and_deletes_expired() {
        let (dir, recovery) = fixture("take");
        let path = dir.join("document");
        recovery.store(&path, None, "old", 100).unwrap();
        assert!(
            recovery
                .take(&path, 100 + RECOVERY_TTL_MS + 1)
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
        recovery
            .store(&dir.join("expired"), None, "old", 0)
            .unwrap();
        recovery.store(&dir.join("live"), None, "new", now).unwrap();
        fs::write(dir.join("other.json"), b"other").unwrap();
        assert_eq!(recovery.sweep(now).unwrap(), 1);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 2);
        assert_eq!(
            recovery.take(&dir.join("live"), now).unwrap().unwrap().text,
            "new"
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
