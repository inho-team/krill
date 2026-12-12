//! Bounded editor file reads and atomic writes.

use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use krill_protocol::text::LineIndex;
use sha2::{Digest, Sha256};

use super::{EDIT_MAX_BYTES, EDIT_MAX_LINES, READ_MAX_BYTES};

/// A loaded file classified by its bytes.
#[derive(Debug)]
pub enum Loaded {
    /// UTF-8 text with no NUL bytes.
    Text {
        /// The exact file contents.
        text: String,
        /// SHA-256 of the file bytes.
        hash: String,
        /// Whether the text exceeds the editing limits.
        read_only: bool,
    },
    /// Data containing a NUL byte or invalid UTF-8.
    Binary {
        /// SHA-256 of the file bytes.
        hash: String,
    },
}

/// Reasons a file cannot be loaded.
#[derive(Debug)]
pub enum FileError {
    /// The requested path does not exist.
    NotFound,
    /// The path does not refer to a regular file.
    NotAFile,
    /// The file exceeds the read limit.
    TooLarge {
        /// Observed size, at least the number of bytes already read.
        size_bytes: u64,
    },
    /// An operating system error occurred.
    Io(io::Error),
}

/// Return the lowercase hexadecimal SHA-256 of the exact bytes.
pub fn hash(bytes: &[u8]) -> String {
    let mut hash = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        let _result = write!(hash, "{byte:02x}");
    }
    hash
}

/// Check the editor's byte and LSP line-count limits.
pub fn exceeds_edit_limit(text: &str) -> bool {
    text.len() > EDIT_MAX_BYTES || LineIndex::new(text).line_count() as usize > EDIT_MAX_LINES
}

/// Read a regular file into memory and classify its bytes.
///
/// # Errors
/// Returns an error if the path is missing, is not a regular file, exceeds
/// the read limit, or cannot be read.
pub fn load(path: &Path) -> Result<Loaded, FileError> {
    check_metadata(&fs::metadata(path).map_err(read_error)?)?;
    let file = File::open(path).map_err(read_error)?;
    check_metadata(&file.metadata().map_err(read_error)?)?;
    let mut bytes = Vec::new();
    let _len = (&file)
        .take(READ_MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(read_error)?;
    if bytes.len() as u64 > READ_MAX_BYTES {
        let observed = bytes.len() as u64;
        return Err(FileError::TooLarge {
            size_bytes: file
                .metadata()
                .map_or(observed, |meta| meta.len().max(observed)),
        });
    }
    let hash = hash(&bytes);
    if bytes.contains(&0) {
        return Ok(Loaded::Binary { hash });
    }
    Ok(match String::from_utf8(bytes) {
        Ok(text) => Loaded::Text {
            read_only: exceeds_edit_limit(&text),
            text,
            hash,
        },
        Err(_) => Loaded::Binary { hash },
    })
}

fn check_metadata(metadata: &fs::Metadata) -> Result<(), FileError> {
    if !metadata.is_file() {
        return Err(FileError::NotAFile);
    }
    if metadata.len() > READ_MAX_BYTES {
        return Err(FileError::TooLarge {
            size_bytes: metadata.len(),
        });
    }
    Ok(())
}

fn read_error(error: io::Error) -> FileError {
    match error.kind() {
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory => FileError::NotFound,
        _ => FileError::Io(error),
    }
}

static NEXT_TEMP: AtomicU64 = AtomicU64::new(0);

/// Write and sync a sibling temporary file, then rename it over the destination.
///
/// On Unix, preserve the permissions of an existing regular file.
///
/// # Errors
/// Returns any error creating, writing, syncing, or renaming the temporary file.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> io::Result<()> {
    StagedWrite::new(path, bytes)?.replace(path)
}

/// A synced temporary file ready for publication beside its destination.
pub struct StagedWrite {
    temp: Option<PathBuf>,
}

impl StagedWrite {
    /// Prepare bytes in a unique sibling file, preserving an existing regular file's Unix mode.
    ///
    /// # Errors
    /// Returns any error creating, writing, or syncing the temporary file.
    pub fn new(path: &Path, bytes: &[u8]) -> io::Result<Self> {
        let (temp, file) = temporary_file(path)?;
        let staged = Self { temp: Some(temp) };
        write_temp(path, file, bytes)?;
        Ok(staged)
    }

    /// Rename the staged file over its destination.
    ///
    /// # Errors
    /// Returns any error renaming the file.
    pub fn replace(mut self, path: &Path) -> io::Result<()> {
        fs::rename(
            self.temp.as_deref().ok_or(io::ErrorKind::InvalidInput)?,
            path,
        )?;
        self.temp = None;
        Ok(())
    }

    /// Publish the file only if the destination has not already been created.
    ///
    /// # Errors
    /// Returns an error if the destination exists or a hard link cannot be created.
    pub fn create(self, path: &Path) -> io::Result<()> {
        fs::hard_link(
            self.temp.as_deref().ok_or(io::ErrorKind::InvalidInput)?,
            path,
        )
    }
}

impl Drop for StagedWrite {
    fn drop(&mut self) {
        if let Some(temp) = self.temp.take() {
            let _cleanup = fs::remove_file(temp);
        }
    }
}

fn temporary_file(path: &Path) -> io::Result<(PathBuf, File)> {
    let name = path.file_name().ok_or(io::ErrorKind::InvalidInput)?;
    let name = if name.len() <= 160 {
        name.to_string_lossy()
    } else {
        "file".into()
    };
    loop {
        let id = NEXT_TEMP.fetch_add(1, Ordering::Relaxed);
        let temp = path.with_file_name(format!(".{name}.krill-{}-{id}.tmp", std::process::id()));
        match File::create_new(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
}

fn write_temp(
    #[cfg(unix)] path: &Path,
    #[cfg(not(unix))] _path: &Path,
    mut file: File,
    bytes: &[u8],
) -> io::Result<()> {
    file.write_all(bytes)?;
    #[cfg(unix)]
    match fs::symlink_metadata(path) {
        Ok(metadata) if !metadata.is_symlink() => file.set_permissions(metadata.permissions())?,
        Ok(_) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    file.sync_all()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::{FileError, Loaded, hash, load, write_atomic};
    use crate::editor::{EDIT_MAX_BYTES, EDIT_MAX_LINES, READ_MAX_BYTES, TempDir};

    #[test]
    fn hash_matches_known_vector() {
        assert_eq!(
            hash(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn load_classifies_files() {
        let dir = TempDir::new("classify");
        let file = dir.0.join("file");
        assert!(matches!(load(&file), Err(FileError::NotFound)));
        assert!(matches!(load(&dir.0), Err(FileError::NotAFile)));
        for bytes in [b"a\0b".as_slice(), b"\xff"] {
            fs::write(&file, bytes).unwrap();
            assert!(
                matches!(load(&file).unwrap(), Loaded::Binary { hash: sum } if sum == hash(bytes))
            );
        }
        fs::write(&file, "한글😀\r\n").unwrap();
        assert!(
            matches!(load(&file).unwrap(), Loaded::Text { text, read_only: false, .. } if text == "한글😀\r\n")
        );
    }

    #[test]
    fn load_enforces_edit_and_read_limits() {
        let dir = TempDir::new("limits");
        let file = dir.0.join("file");
        for text in [
            "\r\n".repeat(EDIT_MAX_LINES),
            "a".repeat(EDIT_MAX_BYTES + 1),
        ] {
            fs::write(&file, text).unwrap();
            assert!(matches!(
                load(&file).unwrap(),
                Loaded::Text {
                    read_only: true,
                    ..
                }
            ));
        }
        fs::File::options()
            .write(true)
            .open(&file)
            .unwrap()
            .set_len(READ_MAX_BYTES + 1)
            .unwrap();
        assert!(
            matches!(load(&file), Err(FileError::TooLarge { size_bytes }) if size_bytes == READ_MAX_BYTES + 1)
        );
    }

    #[test]
    fn write_atomic_replaces_and_leaves_no_temp() {
        let dir = TempDir::new("replace");
        let file = dir.0.join("file");
        fs::write(&file, b"old").unwrap();
        write_atomic(&file, b"new").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"new");
        assert_eq!(fs::read_dir(&dir.0).unwrap().count(), 1);
        assert!(write_atomic(&dir.0, b"cannot replace directory").is_err());
    }

    #[test]
    #[cfg(unix)]
    fn write_atomic_keeps_mode() {
        use std::os::unix::fs::PermissionsExt;

        let dir = TempDir::new("mode");
        let file = dir.0.join("file");
        fs::write(&file, b"old").unwrap();
        fs::set_permissions(&file, fs::Permissions::from_mode(0o640)).unwrap();
        write_atomic(&file, b"new").unwrap();
        assert_eq!(
            fs::metadata(&file).unwrap().permissions().mode() & 0o777,
            0o640
        );
    }
}
