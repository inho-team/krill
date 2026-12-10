use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use krill_core::bots::memory::Archived;
use krill_core::editor::file::{StagedWrite, write_atomic};

use crate::runtime::diagnostic;

pub(super) struct FileChange {
    pub(super) path: PathBuf,
    pub(super) original: Option<Vec<u8>>,
    pub(super) replacement: Vec<u8>,
}

pub(super) fn read_file(path: &Path) -> io::Result<Option<Vec<u8>>> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => fs::read(path).map(Some),
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "메모리 경로가 일반 파일이 아닙니다.",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error),
    }
}

fn archive_dir(home: &Path) -> io::Result<PathBuf> {
    let dir = home.join("memory");
    match fs::symlink_metadata(&dir) {
        Ok(metadata) if metadata.is_dir() => Ok(dir),
        Ok(_) => Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "메모리 보관 경로가 일반 폴더가 아닙니다.",
        )),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(dir),
        Err(error) => Err(error),
    }
}

pub(super) fn read_archive(home: &Path, month: &str) -> io::Result<Option<Vec<u8>>> {
    read_file(&archive_dir(home)?.join(format!("log-{month}.md")))
}

pub(super) fn contains_line(bytes: &[u8], line: &str) -> bool {
    bytes
        .split(|&byte| byte == b'\n')
        .any(|entry| entry.strip_suffix(b"\r").unwrap_or(entry) == line.as_bytes())
}

pub(super) fn archives(home: &Path, lines: Vec<Archived>) -> io::Result<Vec<FileChange>> {
    if lines.is_empty() {
        return Ok(Vec::new());
    }
    fs::create_dir_all(archive_dir(home)?)?;
    let dir = archive_dir(home)?;
    let mut months = BTreeMap::<String, Vec<String>>::new();
    for line in lines {
        months.entry(line.month).or_default().push(line.line);
    }
    let mut changes = Vec::new();
    for (month, added) in months {
        let path = dir.join(format!("log-{month}.md"));
        let original = read_file(&path)?;
        let existing = original.as_deref().unwrap_or_default();
        let mut replacement = existing.to_vec();
        for line in added {
            if contains_line(existing, &line) {
                continue;
            }
            if !replacement.is_empty() && !replacement.ends_with(b"\n") {
                replacement.push(b'\n');
            }
            replacement.extend_from_slice(line.as_bytes());
            replacement.push(b'\n');
        }
        if replacement != existing {
            changes.push(FileChange {
                path,
                original,
                replacement,
            });
        }
    }
    Ok(changes)
}

/// Rolls back published files on error until the database transaction commits.
#[derive(Default)]
pub(crate) struct Published<'a> {
    files: Vec<&'a FileChange>,
}

impl<'a> Published<'a> {
    pub(super) fn extend(&mut self, changes: &'a [FileChange]) -> io::Result<()> {
        let staged = changes
            .iter()
            .map(|file| StagedWrite::new(&file.path, &file.replacement))
            .collect::<io::Result<Vec<_>>>()?;
        for (file, stage) in changes.iter().zip(staged) {
            if read_file(&file.path)? != file.original {
                return Err(io::Error::other(
                    "쓰기 전에 메모리 파일이 변경되었습니다. 다시 시도하세요.",
                ));
            }
            stage.replace(&file.path)?;
            self.files.push(file);
        }
        Ok(())
    }

    pub(crate) fn confirm(mut self) {
        self.files.clear();
    }
}

fn restore(file: &FileChange) -> io::Result<()> {
    if read_file(&file.path)?.as_deref() != Some(file.replacement.as_slice()) {
        return Err(io::Error::other("memory file changed after publication"));
    }
    match &file.original {
        Some(bytes) => write_atomic(&file.path, bytes),
        None => fs::remove_file(&file.path),
    }
}

impl Drop for Published<'_> {
    fn drop(&mut self) {
        for file in self.files.iter().rev() {
            if let Err(error) = restore(file) {
                diagnostic(format_args!(
                    "cannot restore memory file {}: {error}",
                    file.path.display()
                ));
            }
        }
    }
}
