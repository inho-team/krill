use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use krill_core::editor::file::{self, FileError, Loaded};
use krill_protocol::editor::{Base, EditConflict};
use krill_protocol::text::{self, Change, TextError};

use super::Step;
use crate::editor::{ConnId, EditorError, docs::Doc};

pub(in crate::editor) struct Draft {
    pub(in crate::editor) text: String,
    pub(super) disk_hash: Option<String>,
    pub(in crate::editor) changes: Vec<Change>,
}

pub(super) struct Plan {
    pub(super) drafts: BTreeMap<PathBuf, Draft>,
    pub(super) conflicts: Vec<EditConflict>,
}

enum Rejected {
    Conflict(&'static str),
    Error(EditorError),
}

impl Plan {
    pub(super) fn prepare(
        conn: ConnId,
        steps: &[Step],
        docs: &BTreeMap<PathBuf, Doc>,
    ) -> Result<Self, EditorError> {
        let mut plan = Self {
            drafts: BTreeMap::new(),
            conflicts: Vec::new(),
        };
        for Step::Text {
            path,
            base,
            changes,
        } in steps
        {
            if let Err(error) = plan.text(conn, path, base, changes, docs) {
                match error {
                    Rejected::Conflict(reason) => plan.conflicts.push(EditConflict {
                        path: path.to_string_lossy().into_owned(),
                        reason: reason.into(),
                    }),
                    Rejected::Error(error) => return Err(error),
                }
            }
        }
        Ok(plan)
    }

    fn text(
        &mut self,
        conn: ConnId,
        path: &Path,
        base: &Base,
        changes: &[Change],
        docs: &BTreeMap<PathBuf, Doc>,
    ) -> Result<(), Rejected> {
        if let Some(existing) = self.drafts.get_mut(path) {
            return existing.apply(changes);
        }
        let mut draft = match docs.get(path) {
            Some(open) => Draft::open(open, conn, base)?,
            None => Draft::closed(path, base)?,
        };
        draft.apply(changes)?;
        let _prior = self.drafts.insert(path.to_path_buf(), draft);
        Ok(())
    }
}

impl Draft {
    fn open(doc: &Doc, conn: ConnId, base: &Base) -> Result<Self, Rejected> {
        if doc.lease.as_ref().is_some_and(|(owner, _)| *owner != conn) {
            return Err(Rejected::Conflict("leased"));
        }
        if !matches!(base, Base::Version(version) if *version == doc.version) {
            return Err(Rejected::Conflict("version"));
        }
        if doc.read_only {
            return Err(Rejected::Conflict("too_large"));
        }
        Ok(Self {
            text: doc.text.clone(),
            disk_hash: None,
            changes: Vec::new(),
        })
    }

    fn closed(path: &Path, base: &Base) -> Result<Self, Rejected> {
        let Loaded::Text {
            text,
            hash,
            read_only,
        } = file::load(path).map_err(read_error)?
        else {
            return Err(Rejected::Conflict("binary"));
        };
        if !matches!(base, Base::Hash(wanted) if *wanted == hash) {
            return Err(Rejected::Conflict("hash"));
        }
        if read_only {
            return Err(Rejected::Conflict("too_large"));
        }
        Ok(Self {
            text,
            disk_hash: Some(hash),
            changes: Vec::new(),
        })
    }

    fn apply(&mut self, changes: &[Change]) -> Result<(), Rejected> {
        let mut text = self.text.clone();
        text::apply(&mut text, changes).map_err(|error| match error {
            TextError::InvalidRange => Rejected::Conflict("range"),
            TextError::IndexMismatch => {
                Rejected::Error(EditorError::Io(std::io::Error::other(error)))
            }
        })?;
        if file::exceeds_edit_limit(&text) {
            return Err(Rejected::Conflict("too_large"));
        }
        self.text = text;
        if self.disk_hash.is_none() {
            self.changes.extend_from_slice(changes);
        }
        Ok(())
    }
}

fn read_error(error: FileError) -> Rejected {
    match error {
        FileError::NotFound | FileError::NotAFile => Rejected::Conflict("not_found"),
        FileError::TooLarge => Rejected::Conflict("too_large"),
        FileError::Io(error) => Rejected::Error(error.into()),
    }
}
