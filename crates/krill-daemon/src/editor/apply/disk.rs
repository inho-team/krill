use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use krill_core::editor::file::StagedWrite;

use crate::editor::{EditorError, docs::disk_hash};
use crate::runtime::diagnostic;

use super::plan::Plan;

pub(super) fn commit(plan: &Plan) -> Result<Option<PathBuf>, EditorError> {
    let mut staged = Vec::new();
    for (path, draft) in &plan.drafts {
        if let Some(hash) = &draft.disk_hash {
            staged.push((path, hash, StagedWrite::new(path, draft.text.as_bytes())?));
        }
    }
    let mut journal = Journal::default();
    for (path, hash, draft) in staged {
        let current = disk_hash(path)?;
        if current.as_deref() != Some(hash) {
            return Ok(Some(path.clone()));
        }
        journal.save_file(path)?;
        draft.replace(path)?;
    }
    journal.finish();
    Ok(None)
}

#[derive(Default)]
struct Journal {
    entries: Vec<Undo>,
    committed: bool,
}

struct Undo {
    original: PathBuf,
    backup: PathBuf,
    slot: PathBuf,
}

impl Journal {
    fn save_file(&mut self, path: &Path) -> io::Result<()> {
        let slot = backup_slot(path)?;
        let backup = slot.join("previous");
        if let Err(error) = fs::hard_link(path, &backup) {
            let _cleanup = fs::remove_dir(&slot);
            return Err(error);
        }
        self.entries.push(Undo {
            original: path.into(),
            backup,
            slot,
        });
        Ok(())
    }

    fn finish(mut self) {
        self.committed = true;
    }
}

impl Drop for Journal {
    fn drop(&mut self) {
        for entry in self.entries.iter().rev() {
            let outcome = if self.committed {
                fs::remove_file(&entry.backup)
            } else {
                fs::rename(&entry.backup, &entry.original)
            };
            if let Err(error) = outcome {
                diagnostic(format_args!(
                    "cannot settle editor transaction backup: {error}"
                ));
                continue;
            }
            // A failed replacement can leave the original hard link in place.
            if !self.committed && entry.backup.exists() {
                let _cleanup = fs::remove_file(&entry.backup);
            }
            let _cleanup = fs::remove_dir(&entry.slot);
        }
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
