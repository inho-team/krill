//! Verified, standalone snapshots of the profile database.

use std::ffi::OsString;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, ErrorCode, OpenFlags};

use super::{Store, StoreError, migrations};

const BACKUP_INTERVAL: Duration = Duration::from_mins(5);

impl Store {
    /// Checks an existing profile and restores the newest readable snapshot if it is corrupt.
    ///
    /// Returns true after restoring a snapshot. New profiles remain unopened.
    ///
    /// # Errors
    ///
    /// Returns an error if the profile cannot be checked or restored.
    pub fn recover_profile(path: &Path) -> Result<bool, StoreError> {
        match check(path) {
            Ok(()) => Ok(false),
            Err(StoreError::Backup(error)) if error.kind() == io::ErrorKind::NotFound => {
                if suffix(path, ".backup.0").try_exists()?
                    || suffix(path, ".backup.1").try_exists()?
                {
                    restore(path).map(|()| true)
                } else {
                    Ok(false)
                }
            }
            Err(error) if corrupt(&error) => restore(path).map(|()| true),
            Err(error) => Err(error),
        }
    }

    /// Saves a verified standalone profile snapshot, including committed WAL data.
    ///
    /// A recent snapshot is reused unless an immediate checkpoint was requested.
    ///
    /// # Errors
    ///
    /// Returns an error if creating, verifying, or publishing the backup fails.
    pub fn backup_profile(&self, path: &Path, checkpoint: bool) -> Result<(), StoreError> {
        let latest = suffix(path, ".backup.0");
        if !checkpoint
            && latest
                .metadata()
                .and_then(|file| file.modified())
                .is_ok_and(|mtime| mtime.elapsed().is_ok_and(|age| age < BACKUP_INTERVAL))
        {
            return Ok(());
        }
        let stage = suffix(path, ".backup.tmp");
        remove_if_present(&stage)?;
        for sidecar in ["-journal", "-wal", "-shm"] {
            remove_if_present(&suffix(&stage, sidecar))?;
        }
        drop(private_file(&stage)?);
        self.connection
            .backup(rusqlite::MAIN_DB, &stage, rusqlite::backup::NO_PROGRESS)?;
        let snapshot = Connection::open(&stage)?;
        let mode: String =
            snapshot.pragma_update_and_check(None, "journal_mode", "DELETE", |row| row.get(0))?;
        if mode != "delete" {
            return Err(StoreError::CorruptProfile(
                "snapshot is not in standalone journal mode",
            ));
        }
        drop(snapshot);
        check(&stage)?;
        File::open(&stage)?.sync_all()?;
        if check(&latest).is_ok() {
            fs::rename(&latest, suffix(path, ".backup.1"))?;
            sync_parent(path)?;
        }
        fs::rename(&stage, latest)?;
        sync_parent(path)?;
        Ok(())
    }
}

fn check(path: &Path) -> Result<(), StoreError> {
    // Reject torn headers before SQLite can rebuild a corrupt profile's shared-memory index.
    let mut header = [0; 16];
    match File::open(path)?.read_exact(&mut header) {
        Ok(()) if &header == b"SQLite format 3\0" => {}
        Ok(()) => return Err(StoreError::CorruptProfile("invalid database header")),
        Err(error) if error.kind() == io::ErrorKind::UnexpectedEof => {
            return Err(StoreError::CorruptProfile("truncated database header"));
        }
        Err(error) => return Err(error.into()),
    }
    let connection = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    connection.busy_timeout(Duration::from_secs(5))?;
    let status: String = connection.query_row("PRAGMA quick_check(1)", [], |row| row.get(0))?;
    if status != "ok" {
        return Err(StoreError::CorruptProfile("SQLite quick_check failed"));
    }
    let has_schema = connection.query_row(
        "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type='table' AND name='repos')",
        [],
        |row| row.get::<_, bool>(0),
    )?;
    let version = connection.pragma_query_one::<i64>(None, "user_version")?;
    if !(0..=migrations::latest_version()).contains(&version) {
        return Err(StoreError::UnsupportedVersion(version));
    }
    if !has_schema {
        return Err(StoreError::CorruptProfile("missing profile schema"));
    }
    Ok(())
}

fn corrupt(error: &StoreError) -> bool {
    match error {
        StoreError::CorruptProfile(_) => true,
        StoreError::Sqlite(rusqlite::Error::SqliteFailure(error, _)) => {
            matches!(
                error.code,
                ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase
            )
        }
        _ => false,
    }
}

fn restore(path: &Path) -> Result<(), StoreError> {
    let backup = [suffix(path, ".backup.0"), suffix(path, ".backup.1")]
        .into_iter()
        .find(|backup| check(backup).is_ok())
        .ok_or(StoreError::CorruptProfile("no readable backup"))?;
    let stage = suffix(path, ".restore.tmp");
    remove_if_present(&stage)?;
    let mut file = private_file(&stage)?;
    let _bytes = io::copy(&mut File::open(backup)?, &mut file)?;
    file.sync_all()?;
    drop(file);
    check(&stage)?;
    quarantine(path)?;
    fs::rename(stage, path)?;
    sync_parent(path)?;
    Ok(())
}

fn quarantine(path: &Path) -> io::Result<()> {
    let pending = suffix(path, ".quarantine.tmp");
    let files = [suffix(path, "-wal"), suffix(path, "-shm"), path.to_owned()];
    if !pending.try_exists()?
        && files
            .iter()
            .all(|file| file.try_exists().is_ok_and(|exists| !exists))
    {
        return Ok(());
    }
    match fs::create_dir(&pending) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
        Err(error) => return Err(error),
    }
    for source in files {
        let name = source.file_name().ok_or(io::ErrorKind::InvalidInput)?;
        match fs::rename(&source, pending.join(name)) {
            Ok(()) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    #[cfg(unix)]
    File::open(&pending)?.sync_all()?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    fs::rename(pending, suffix(path, &format!(".corrupt.{stamp}")))?;
    sync_parent(path)
}

fn private_file(path: &Path) -> io::Result<File> {
    let mut options = OpenOptions::new();
    let _options = options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _options = options.mode(0o600);
    }
    options.open(path)
}

fn suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name: OsString = path.as_os_str().to_owned();
    name.push(suffix);
    name.into()
}

fn remove_if_present(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}

#[cfg(unix)]
fn sync_parent(path: &Path) -> io::Result<()> {
    if let Some(parent) = path
        .parent()
        .filter(|parent| !parent.as_os_str().is_empty())
    {
        File::open(parent)?.sync_all()?;
    }
    Ok(())
}

// Directory entries cannot be synced through a file handle on this platform.
#[cfg(not(unix))]
#[expect(
    clippy::unnecessary_wraps,
    reason = "callers share one signature across platforms"
)]
fn sync_parent(path: &Path) -> io::Result<()> {
    let _ = path;
    Ok(())
}
