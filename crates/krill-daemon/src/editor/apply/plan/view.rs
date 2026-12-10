use std::borrow::Cow;
use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use super::Rejected;
use crate::editor::EditorError;

pub(in crate::editor::apply) enum Resource {
    Create {
        path: PathBuf,
        parents: Vec<PathBuf>,
        replace: bool,
    },
    Rename {
        from: PathBuf,
        to: PathBuf,
        replace: bool,
        case_only: bool,
    },
    Delete {
        path: PathBuf,
        recursive: bool,
    },
}

#[derive(Default)]
pub(in crate::editor::apply) struct View {
    pub(in crate::editor::apply) steps: Vec<Resource>,
    created: BTreeSet<PathBuf>,
}

pub(super) enum Entry {
    Missing,
    File(Option<PathBuf>),
    Dir(Option<PathBuf>),
    Symlink,
}

impl Entry {
    pub(super) fn exists(&self) -> bool {
        !matches!(self, Self::Missing)
    }
}

impl View {
    pub(super) fn document_path<'p>(
        &self,
        path: &'p Path,
        entry: &Entry,
    ) -> Result<Cow<'p, Path>, Rejected> {
        // Open document keys use the on-disk spelling, even for an aliased resource path.
        if matches!(entry, Entry::Dir(Some(_)) | Entry::File(Some(_))) && !self.touched(path) {
            return path.canonicalize().map(Cow::Owned).map_err(io_error);
        }
        Ok(Cow::Borrowed(path))
    }

    pub(super) fn entry(&self, path: &Path) -> Result<Entry, Rejected> {
        let mut original = path.to_path_buf();
        for step in self.steps.iter().rev() {
            match step {
                Resource::Create { path, .. } if original == *path => return Ok(Entry::File(None)),
                Resource::Create { parents, .. } if parents.contains(&original) => {
                    return Ok(Entry::Dir(None));
                }
                Resource::Rename { from, to, .. } if original.starts_with(to) => {
                    let tail = original.strip_prefix(to).unwrap_or_else(|_| Path::new(""));
                    original = with_suffix(from, tail);
                }
                Resource::Rename { from, .. } if original.starts_with(from) => {
                    return Ok(Entry::Missing);
                }
                Resource::Delete { path, .. } if original.starts_with(path) => {
                    return Ok(Entry::Missing);
                }
                _ => {}
            }
        }
        actual_entry(original)
    }

    pub(super) fn touched(&self, path: &Path) -> bool {
        self.steps
            .iter()
            .rev()
            .find_map(|step| match step {
                Resource::Create { path: created, .. } if path == created => Some(true),
                Resource::Rename { to, .. } if path.starts_with(to) => Some(true),
                Resource::Rename { from, .. } if path.starts_with(from) => Some(false),
                Resource::Delete { path: deleted, .. } if path.starts_with(deleted) => Some(false),
                _ => None,
            })
            .unwrap_or(false)
    }

    pub(super) fn missing_parents(&self, path: &Path) -> Result<Vec<PathBuf>, Rejected> {
        let mut parents = Vec::new();
        for parent in path.ancestors().skip(1) {
            match self.entry(parent)? {
                Entry::Dir(_) => break,
                Entry::Missing => parents.push(parent.to_path_buf()),
                Entry::File(_) | Entry::Symlink => return Err(Rejected::Conflict("exists")),
            }
        }
        parents.reverse();
        Ok(parents)
    }

    pub(super) fn not_empty(&self, path: &Path, origin: Option<&Path>) -> Result<bool, Rejected> {
        if self
            .created
            .iter()
            .any(|created| created.parent() == Some(path))
        {
            return Ok(true);
        }
        let Some(origin) = origin else {
            return Ok(false);
        };
        for child in fs::read_dir(origin).map_err(io_error)? {
            let child = child.map_err(io_error)?;
            match self.entry(&path.join(child.file_name())) {
                Ok(Entry::Missing) => {}
                Ok(_) | Err(Rejected::Conflict(_)) => return Ok(true),
                Err(error) => return Err(error),
            }
        }
        Ok(false)
    }

    pub(super) fn push(&mut self, resource: Resource) {
        match &resource {
            Resource::Create { path, parents, .. } => {
                let _inserted = self.created.insert(path.clone());
                self.created.extend(parents.iter().cloned());
            }
            Resource::Rename { from, to, .. } => {
                self.created.retain(|path| !path.starts_with(to));
                self.created = std::mem::take(&mut self.created)
                    .into_iter()
                    .map(|path| match path.strip_prefix(from) {
                        Ok(tail) => with_suffix(to, tail),
                        Err(_) => path,
                    })
                    .collect();
            }
            Resource::Delete { path, .. } => self.created.retain(|file| !file.starts_with(path)),
        }
        self.steps.push(resource);
    }
}

fn actual_entry(path: PathBuf) -> Result<Entry, Rejected> {
    let metadata = match fs::symlink_metadata(&path) {
        Ok(metadata) => metadata,
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::NotADirectory
            ) =>
        {
            return Ok(Entry::Missing);
        }
        Err(error) => return Err(io_error(error)),
    };
    // A preceding rename may expose a symlink in a parent resolved before the edit.
    if let Some(parent) = path.parent()
        && parent.canonicalize().map_err(io_error)? != parent
    {
        return Err(Rejected::Conflict("forbidden"));
    }
    if metadata.is_symlink() {
        Ok(Entry::Symlink)
    } else if metadata.is_dir() {
        Ok(Entry::Dir(Some(path)))
    } else if metadata.is_file() {
        Ok(Entry::File(Some(path)))
    } else {
        Err(Rejected::Conflict("not_found"))
    }
}

pub(super) fn io_error(error: io::Error) -> Rejected {
    Rejected::Error(EditorError::Io(error))
}

pub(in crate::editor::apply) fn has_exact_name(path: &Path) -> io::Result<bool> {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name()) else {
        return Ok(false);
    };
    for entry in fs::read_dir(parent)? {
        if entry?.file_name() == name {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(in crate::editor::apply) fn with_suffix(path: &Path, suffix: &Path) -> PathBuf {
    if suffix.as_os_str().is_empty() {
        path.to_path_buf()
    } else {
        path.join(suffix)
    }
}
