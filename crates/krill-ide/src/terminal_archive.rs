//! Bounded disk checkpoints and append-only output for one session.

use std::ffi::{OsStr, OsString};
use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

#[cfg(unix)]
use std::os::unix::fs::{DirBuilderExt, OpenOptionsExt};

use krill_core::tail::{Tail, TailSlice};
use krill_protocol::paths::SessionPaths;

const HEADER: u64 = 8;
const FILE_BYTES: u64 = 4 << 20;
const CHECKPOINT_TMP: &str = "checkpoint.tmp";
// One slot is reserved for the atomic replacement file, including after a crash.
const ARCHIVES: usize = 31;

/// Locates the terminal history for a single Krill session.
pub struct Archive {
    directory: PathBuf,
    session: OsString,
}

impl Archive {
    /// Locates the archive without opening any files.
    #[must_use]
    pub fn new(paths: &SessionPaths) -> Self {
        let home = paths
            .root
            .parent()
            .and_then(Path::parent)
            .unwrap_or(&paths.root);
        let session = paths.root.file_name().unwrap_or(OsStr::new("default"));
        Self {
            directory: home.join("terminal-output"),
            session: session.to_owned(),
        }
    }

    /// Appends live bytes, replacing the oldest part with a bounded checkpoint when needed.
    ///
    /// # Errors
    /// Returns an I/O error if the archive cannot be updated.
    pub fn append(&self, id: u32, tail: &Tail, bytes: &[u8]) -> io::Result<()> {
        if bytes.len() as u64 > FILE_BYTES - HEADER {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let _lock = self.lock(true)?;
        let path = self.path(id);
        match writable().append(true).read(true).open(&path) {
            Ok(mut file) => {
                let len = file.metadata()?.len();
                if len.saturating_add(bytes.len() as u64) <= FILE_BYTES
                    && read_start(&mut file)
                        .ok()
                        .and_then(|start| start.checked_add(len.checked_sub(HEADER)?))
                        == Some(tail.end_offset())
                {
                    return file.write_all(bytes);
                }
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => self.make_room()?,
            Err(error) => return Err(error),
        }
        self.checkpoint(&path, tail, bytes)
    }

    /// Reads the retained raw range, preserving its original stream offset.
    ///
    /// # Errors
    /// Returns an I/O error for an inaccessible or invalid archive.
    pub fn read(&self, id: u32) -> io::Result<Option<TailSlice>> {
        let Some(_lock) = self.existing_lock()? else {
            return Ok(None);
        };
        let mut file = match File::open(self.path(id)) {
            Ok(file) => file,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        let start = read_start(&mut file)?;
        let mut bytes = Vec::new();
        let _count = file.take(FILE_BYTES - HEADER).read_to_end(&mut bytes)?;
        if start.checked_add(bytes.len() as u64).is_none() {
            return Err(io::ErrorKind::InvalidData.into());
        }
        Ok(Some(TailSlice {
            start,
            bytes,
            lost: start != 0,
        }))
    }

    /// Checks whether the archive still contains output for this terminal.
    ///
    /// # Errors
    /// Returns an I/O error if the archive cannot be inspected.
    pub fn end(&self, id: u32) -> io::Result<Option<u64>> {
        let Some(_lock) = self.existing_lock()? else {
            return Ok(None);
        };
        match File::open(self.path(id)) {
            Ok(mut file) => {
                let len = file.metadata()?.len().saturating_sub(HEADER);
                Ok(read_start(&mut file)?.checked_add(len))
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    /// Removes the history after the terminal is explicitly removed.
    ///
    /// # Errors
    /// Returns an I/O error if the history cannot be removed.
    pub fn remove(&self, id: u32) -> io::Result<()> {
        let Some(_lock) = self.existing_lock()? else {
            return Ok(());
        };
        // The lock excludes active writers, so any scratch file is left by an interrupted write.
        remove_if_present(self.directory.join(CHECKPOINT_TMP))?;
        remove_if_present(self.path(id))
    }

    fn path(&self, id: u32) -> PathBuf {
        let mut name = self.session.clone();
        name.push(format!("-{id}.log"));
        self.directory.join(name)
    }

    fn existing_lock(&self) -> io::Result<Option<File>> {
        match self.lock(false) {
            Ok(lock) => Ok(Some(lock)),
            Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error),
        }
    }

    fn lock(&self, create: bool) -> io::Result<File> {
        if create {
            match private_dir_builder().create(&self.directory) {
                Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
                result => result?,
            }
        }
        let lock = writable()
            .read(true)
            .create(create)
            .truncate(false)
            .open(self.directory.join("lock"))?;
        lock.lock()?;
        Ok(lock)
    }

    fn checkpoint(&self, path: &Path, tail: &Tail, bytes: &[u8]) -> io::Result<()> {
        let snapshot = tail.since(0);
        if snapshot.bytes.len().saturating_add(bytes.len()) as u64 > FILE_BYTES - HEADER {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        let pending = self.directory.join(CHECKPOINT_TMP);
        let result = (|| {
            let mut file = writable().create(true).truncate(true).open(&pending)?;
            file.write_all(&snapshot.start.to_le_bytes())?;
            file.write_all(&snapshot.bytes)?;
            file.write_all(bytes)?;
            file.sync_data()?;
            fs::rename(&pending, path)
        })();
        if result.is_err() {
            drop(fs::remove_file(pending));
        }
        result
    }

    fn make_room(&self) -> io::Result<()> {
        let mut files = Vec::with_capacity(ARCHIVES);
        for entry in fs::read_dir(&self.directory)? {
            let entry = entry?;
            let path = entry.path();
            let known = path
                .file_stem()
                .and_then(|name| name.to_str())
                .and_then(|name| name.rsplit_once('-'))
                .is_some_and(|(_, id)| id.parse::<u32>().is_ok());
            if known && path.extension().is_some_and(|extension| extension == "log") {
                files.push((entry.metadata()?.modified()?, path));
            }
        }
        let excess = files.len().saturating_add(1).saturating_sub(ARCHIVES);
        if excess != 0 {
            files.sort_unstable();
            for (_, path) in files.into_iter().take(excess) {
                fs::remove_file(path)?;
            }
        }
        Ok(())
    }
}

#[cfg(unix)]
fn private_dir_builder() -> DirBuilder {
    let mut builder = DirBuilder::new();
    let _private = builder.mode(0o700);
    builder
}

#[cfg(not(unix))]
fn private_dir_builder() -> DirBuilder {
    DirBuilder::new()
}

fn writable() -> OpenOptions {
    let mut options = OpenOptions::new();
    let _write = options.write(true);
    #[cfg(unix)]
    let _private = options.mode(0o600);
    options
}

fn read_start(file: &mut File) -> io::Result<u64> {
    let mut bytes = [0; size_of::<u64>()];
    file.read_exact(&mut bytes)?;
    Ok(u64::from_le_bytes(bytes))
}

fn remove_if_present(path: PathBuf) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

#[cfg(all(test, unix))]
mod tests {
    use std::fs::{File, metadata};
    use std::os::unix::fs::PermissionsExt;
    use std::time::UNIX_EPOCH;

    use super::{ARCHIVES, Archive, CHECKPOINT_TMP, FILE_BYTES, SessionPaths, Tail};

    #[test]
    fn archive_rotates_and_evicts_the_oldest_private_file() {
        let root = std::env::temp_dir().join(format!("krill-archive-{}", std::process::id()));
        assert!(std::fs::create_dir(&root).is_ok());
        let original = Archive::new(&SessionPaths::at(root.clone(), "other"));
        let archive = Archive::new(&SessionPaths::at(root.clone(), "active"));
        let tail = Tail::new(16);
        original.append(1, &tail, b"oldest").unwrap();
        File::open(original.path(1))
            .unwrap()
            .set_modified(UNIX_EPOCH)
            .unwrap();
        let id = u32::try_from(ARCHIVES).unwrap() + 1;
        for id in 2..=id {
            archive.append(id, &tail, b"newer").unwrap();
        }
        assert!(original.read(1).unwrap().is_none());
        assert_eq!(
            metadata(&archive.directory).unwrap().permissions().mode() & 0o777,
            0o700
        );
        assert_eq!(
            metadata(archive.path(id)).unwrap().permissions().mode() & 0o777,
            0o600
        );

        let mut tail = Tail::new(16);
        tail.append(b"newer");
        let chunk = vec![b'x'; 4096];
        for _ in 0..FILE_BYTES / 4096 {
            archive.append(id, &tail, &chunk).unwrap();
            tail.append(&chunk);
        }
        archive.append(id, &tail, b"end").unwrap();
        let recovered = archive.read(id).unwrap().unwrap();
        assert!(recovered.start > 0);
        assert!(recovered.bytes.ends_with(b"end"));
        assert_eq!(
            recovered.start + recovered.bytes.len() as u64,
            tail.end_offset() + 3
        );
        assert!(metadata(archive.path(id)).unwrap().len() <= FILE_BYTES);
        let pending = archive.directory.join(CHECKPOINT_TMP);
        std::fs::write(&pending, b"interrupted checkpoint").unwrap();
        archive.remove(id).unwrap();
        assert!(!archive.path(id).exists());
        assert!(!pending.exists());
        std::fs::remove_dir_all(root).unwrap();
    }
}
