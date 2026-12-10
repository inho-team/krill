use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use krill_core::editor::file::StagedWrite;

use crate::editor::{EditorError, docs::disk_hash};
use crate::runtime::diagnostic;

use super::plan::{Plan, Resource, has_exact_name};

pub(super) fn commit(plan: &Plan<'_>) -> Result<Option<PathBuf>, EditorError> {
    let mut journal = Journal::default();
    for operation in &plan.resources.steps {
        journal.resource(operation)?;
    }
    let mut staged = Vec::new();
    for (path, draft) in &plan.drafts {
        if let Some(hash) = &draft.disk_hash {
            staged.push((path, hash, StagedWrite::new(path, draft.text.as_bytes())?));
        }
    }
    for (path, hash, draft) in staged {
        let current = disk_hash(path)?;
        if current.as_deref() != Some(hash) {
            return Ok(Some(path.clone()));
        }
        journal.backup(path, Backup::Link)?;
        draft.replace(path)?;
    }
    journal.finish();
    Ok(None)
}

#[derive(Default)]
struct Journal {
    entries: Vec<Undo>,
    cleanup: Vec<PathBuf>,
    committed: bool,
}

enum Undo {
    Restore {
        original: PathBuf,
        backup: PathBuf,
        slot: PathBuf,
    },
    Move {
        from: PathBuf,
        to: PathBuf,
    },
    CreatedFile(PathBuf),
    CreatedDir(PathBuf),
}

#[derive(Clone, Copy)]
enum Backup {
    Link,
    Move,
}

impl Journal {
    fn resource(&mut self, action: &Resource) -> io::Result<()> {
        match action {
            Resource::Create {
                path,
                parents,
                replace,
            } => self.create(path, parents, *replace),
            Resource::Rename {
                from,
                to,
                replace,
                case_only,
            } => self.rename(from, to, *replace, *case_only),
            Resource::Delete { path, recursive } => self.delete(path, *recursive),
        }
    }

    fn create(&mut self, path: &Path, parents: &[PathBuf], replace: bool) -> io::Result<()> {
        for parent in parents {
            fs::create_dir(parent)?;
            self.entries.push(Undo::CreatedDir(parent.clone()));
        }
        let staged = StagedWrite::new(path, b"")?;
        check_exists(path, replace)?;
        if replace {
            self.backup(path, Backup::Move)?;
        }
        staged.create(path)?;
        self.entries.push(Undo::CreatedFile(path.into()));
        Ok(())
    }

    fn rename(&mut self, from: &Path, to: &Path, replace: bool, case_only: bool) -> io::Result<()> {
        if case_only && !replace {
            // A case-insensitive lookup sees the source even when this spelling is new.
            if has_exact_name(to)? {
                return Err(io::ErrorKind::AlreadyExists.into());
            }
        } else {
            check_exists(to, replace)?;
        }
        if replace {
            self.backup(to, Backup::Move)?;
        }
        fs::rename(from, to)?;
        self.rebase_cleanup(from, to);
        self.entries.push(Undo::Move {
            from: from.into(),
            to: to.into(),
        });
        Ok(())
    }

    fn delete(&mut self, path: &Path, recursive: bool) -> io::Result<()> {
        if !recursive && fs::symlink_metadata(path)?.is_dir() {
            self.ensure_empty(path)?;
        }
        self.backup(path, Backup::Move)
    }

    fn ensure_empty(&self, path: &Path) -> io::Result<()> {
        for child in fs::read_dir(path)? {
            if !self.cleanup.contains(&child?.path()) {
                return Err(io::ErrorKind::DirectoryNotEmpty.into());
            }
        }
        Ok(())
    }

    fn backup(&mut self, path: &Path, mode: Backup) -> io::Result<()> {
        let slot = backup_slot(path)?;
        let backup = slot.join("previous");
        let result = match mode {
            Backup::Link => fs::hard_link(path, &backup),
            Backup::Move => fs::rename(path, &backup),
        };
        if let Err(error) = result {
            let _cleanup = fs::remove_dir(&slot);
            return Err(error);
        }
        if matches!(mode, Backup::Move) {
            self.rebase_cleanup(path, &backup);
        }
        self.cleanup.push(slot.clone());
        self.entries.push(Undo::Restore {
            original: path.into(),
            backup,
            slot,
        });
        Ok(())
    }

    fn rebase_cleanup(&mut self, from: &Path, to: &Path) {
        for path in &mut self.cleanup {
            if let Ok(tail) = path.strip_prefix(from) {
                *path = to.join(tail);
            }
        }
    }

    fn finish(mut self) {
        self.committed = true;
    }
}

impl Undo {
    fn rollback(self) -> io::Result<()> {
        match self {
            Self::Move { from, to } => fs::rename(to, from),
            Self::CreatedFile(path) => fs::remove_file(path),
            Self::CreatedDir(path) => fs::remove_dir(path),
            Self::Restore {
                original,
                backup,
                slot,
            } => {
                fs::rename(&backup, original)?;
                // When replacement failed, both paths can still link to the same file.
                if backup.is_file() {
                    fs::remove_file(backup)?;
                }
                fs::remove_dir(slot)
            }
        }
    }
}

impl Drop for Journal {
    fn drop(&mut self) {
        if !self.committed {
            self.rollback();
            return;
        }
        for slot in self.cleanup.iter().rev() {
            if let Err(error) = fs::remove_dir_all(slot)
                && error.kind() != io::ErrorKind::NotFound
            {
                diagnostic(format_args!(
                    "cannot remove editor transaction backup: {error}"
                ));
            }
        }
    }
}

impl Journal {
    fn rollback(&mut self) {
        while let Some(entry) = self.entries.pop() {
            if let Err(error) = entry.rollback() {
                diagnostic(format_args!("cannot roll back editor transaction: {error}"));
            }
        }
    }
}

fn check_exists(path: &Path, expected: bool) -> io::Result<()> {
    match fs::symlink_metadata(path) {
        Ok(_) if expected => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound && !expected => Ok(()),
        Ok(_) => Err(io::ErrorKind::AlreadyExists.into()),
        Err(error) => Err(error),
    }
}

fn backup_slot(path: &Path) -> io::Result<PathBuf> {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    loop {
        let id = NEXT.fetch_add(1, Ordering::Relaxed);
        let slot = path.with_file_name(format!(".krill-edit-{}-{id}", std::process::id()));
        match fs::create_dir(&slot) {
            Ok(()) => return Ok(slot),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
}
