use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use krill_ide::editor::file::{self, FileError, Loaded};
use krill_protocol::editor::{Base, EditConflict};
use krill_protocol::text::{self, Change, TextError};

use super::{DocAction, Step};
use crate::editor::{ConnId, EditorError, docs::Doc};

mod view;
use view::{Entry, View, io_error, with_suffix};
pub(super) use view::{Resource, has_exact_name};

pub(super) struct Draft {
    pub(super) text: String,
    pub(super) disk_hash: Option<String>,
    pub(super) changes: Vec<Change>,
    pub(super) last_text: usize,
}

pub(super) struct Plan<'a> {
    pub(super) drafts: BTreeMap<PathBuf, Draft>,
    pub(super) conflicts: Vec<EditConflict>,
    pub(super) doc_actions: Vec<DocAction>,
    pub(super) resources: View,
    open: BTreeMap<PathBuf, &'a Doc>,
}

enum Rejected {
    Conflict(&'static str),
    Error(EditorError),
}

impl<'a> Plan<'a> {
    pub(super) fn prepare(
        conn: ConnId,
        steps: &[Step],
        docs: &'a BTreeMap<PathBuf, Doc>,
    ) -> Result<Self, EditorError> {
        let mut plan = Self {
            drafts: BTreeMap::new(),
            conflicts: Vec::new(),
            doc_actions: Vec::new(),
            resources: View::default(),
            open: docs.iter().map(|(path, doc)| (path.clone(), doc)).collect(),
        };
        for step in steps {
            if let Err((path, error)) = plan.step(conn, step) {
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

    fn step<'b>(&mut self, conn: ConnId, step: &'b Step) -> Result<(), (&'b Path, Rejected)> {
        match step {
            Step::Text {
                path,
                base,
                changes,
            } => self
                .text(conn, path, base, changes)
                .map_err(|error| (path.as_path(), error)),
            Step::Create {
                path,
                overwrite,
                ignore_if_exists,
            } => self
                .create(path, *overwrite, *ignore_if_exists)
                .map_err(|error| (path.as_path(), error)),
            Step::Rename {
                from,
                to,
                overwrite,
                ignore_if_exists,
            } => self.rename(conn, from, to, *overwrite, *ignore_if_exists),
            Step::Delete {
                path,
                recursive,
                ignore_if_not_exists,
            } => self
                .delete(conn, path, *recursive, *ignore_if_not_exists)
                .map_err(|error| (path.as_path(), error)),
        }
    }

    fn text(
        &mut self,
        conn: ConnId,
        path: &Path,
        base: &Base,
        changes: &[Change],
    ) -> Result<(), Rejected> {
        let mut next = None;
        let draft = if let Some(existing) = self.drafts.get_mut(path) {
            existing
        } else {
            let touched = self.resources.touched(path);
            let draft = match self.open.get(path) {
                Some(open) => Draft::open(open, conn, base, touched)?,
                None => Draft::closed(self.resources.entry(path)?, base, touched)?,
            };
            next.insert(draft)
        };
        draft.apply(changes)?;
        if draft.disk_hash.is_none() {
            draft.last_text = self.doc_actions.len();
            self.doc_actions.push(DocAction::Text(path.to_path_buf()));
        }
        if let Some(draft) = next {
            let _prior = self.drafts.insert(path.to_path_buf(), draft);
        }
        Ok(())
    }

    fn create(&mut self, path: &Path, overwrite: bool, ignore: bool) -> Result<(), Rejected> {
        let entry = self.resources.entry(path)?;
        if entry.exists() && !overwrite {
            return if ignore {
                Ok(())
            } else {
                Err(Rejected::Conflict("exists"))
            };
        }
        if matches!(entry, Entry::Dir(_)) {
            return Err(Rejected::Conflict("exists"));
        }
        let document_path = self.resources.document_path(path, &entry)?;
        if self
            .open
            .keys()
            .any(|open| open.starts_with(&document_path))
        {
            return Err(Rejected::Conflict("open"));
        }
        let parents = self.resources.missing_parents(path)?;
        self.drafts
            .retain(|draft, _| !draft.starts_with(&document_path));
        self.resources.push(Resource::Create {
            path: path.to_path_buf(),
            parents,
            replace: entry.exists(),
        });
        Ok(())
    }

    fn rename<'b>(
        &mut self,
        conn: ConnId,
        from: &'b Path,
        to: &'b Path,
        overwrite: bool,
        ignore: bool,
    ) -> Result<(), (&'b Path, Rejected)> {
        let source = self.resources.entry(from).map_err(|error| (from, error))?;
        if !source.exists() {
            return Err((from, Rejected::Conflict("not_found")));
        }
        if from == to {
            return Ok(());
        }
        let from_key = self
            .resources
            .document_path(from, &source)
            .map_err(|error| (from, error))?;
        let case_only = same_name_ignoring_case(from, to);
        if case_only && from_key == to {
            return Ok(());
        }
        if from_key.starts_with(to) || to.starts_with(&from_key) {
            return Err((to, Rejected::Conflict("forbidden")));
        }
        let (to_key, replace) = self
            .rename_destination(to, case_only)
            .map_err(|error| (to, error))?;
        if replace && !overwrite {
            return if ignore {
                Ok(())
            } else {
                Err((to, Rejected::Conflict("exists")))
            };
        }
        if self.open.keys().any(|open| open.starts_with(&to_key)) {
            return Err((to, Rejected::Conflict("open")));
        }
        self.check_open(conn, &from_key, false)
            .map_err(|error| (from, error))?;
        if let Some(parent) = to.parent() {
            let entry = self.resources.entry(parent).map_err(|error| (to, error))?;
            if !matches!(entry, Entry::Dir(_)) {
                return Err((to, Rejected::Conflict("not_found")));
            }
        }
        self.drafts.retain(|path, _| !path.starts_with(&to_key));
        move_keys(&mut self.drafts, &from_key, to);
        move_keys(&mut self.open, &from_key, to);
        self.doc_actions.push(DocAction::Rename {
            from: from_key.into_owned(),
            to: to.to_path_buf(),
        });
        self.resources.push(Resource::Rename {
            from: from.to_path_buf(),
            to: to.to_path_buf(),
            replace,
            case_only,
        });
        Ok(())
    }

    fn rename_destination<'p>(
        &self,
        to: &'p Path,
        case_only: bool,
    ) -> Result<(std::borrow::Cow<'p, Path>, bool), Rejected> {
        let entry = self.resources.entry(to)?;
        let replace = entry.exists()
            && (!case_only
                || self.resources.touched(to)
                || has_exact_name(to).map_err(io_error)?);
        if replace {
            return Ok((self.resources.document_path(to, &entry)?, true));
        }
        Ok((std::borrow::Cow::Borrowed(to), false))
    }

    fn delete(
        &mut self,
        conn: ConnId,
        path: &Path,
        recursive: bool,
        ignore: bool,
    ) -> Result<(), Rejected> {
        let entry = self.resources.entry(path)?;
        if !entry.exists() {
            return if ignore {
                Ok(())
            } else {
                Err(Rejected::Conflict("not_found"))
            };
        }
        if let Entry::Dir(origin) = &entry
            && !recursive
            && self.resources.not_empty(path, origin.as_deref())?
        {
            return Err(Rejected::Conflict("not_empty"));
        }
        let document_path = self.resources.document_path(path, &entry)?;
        self.check_open(conn, &document_path, true)?;
        self.drafts
            .retain(|draft, _| !draft.starts_with(&document_path));
        self.doc_actions
            .push(DocAction::Delete(document_path.into_owned()));
        self.resources.push(Resource::Delete {
            path: path.to_path_buf(),
            recursive,
        });
        Ok(())
    }

    fn check_open(&self, conn: ConnId, path: &Path, deleting: bool) -> Result<(), Rejected> {
        for (open_path, doc) in self.open.iter().filter(|(open, _)| open.starts_with(path)) {
            if deleting && (doc.dirty || self.drafts.contains_key(open_path)) {
                return Err(Rejected::Conflict("dirty"));
            }
            if doc
                .lease
                .as_ref()
                .is_some_and(|(held_by, _)| *held_by != conn)
            {
                return Err(Rejected::Conflict("leased"));
            }
        }
        Ok(())
    }
}

fn same_name_ignoring_case(from: &Path, to: &Path) -> bool {
    if from.parent() != to.parent() {
        return false;
    }
    let (Some(from), Some(to)) = (from.file_name(), to.file_name()) else {
        return false;
    };
    from.eq_ignore_ascii_case(to)
        || ((!from.is_ascii() || !to.is_ascii())
            && from
                .to_str()
                .zip(to.to_str())
                .is_some_and(|(from, to)| from.to_lowercase() == to.to_lowercase()))
}

fn move_keys<T>(entries: &mut BTreeMap<PathBuf, T>, from: &Path, to: &Path) {
    let moved: Vec<_> = entries
        .keys()
        .filter_map(|path| Some((path.clone(), with_suffix(to, path.strip_prefix(from).ok()?))))
        .collect();
    for (old, new) in moved {
        if let Some(value) = entries.remove(&old) {
            let _prior = entries.insert(new, value);
        }
    }
}

impl Draft {
    fn open(doc: &Doc, conn: ConnId, base: &Base, touched: bool) -> Result<Self, Rejected> {
        if doc.lease.as_ref().is_some_and(|(owner, _)| *owner != conn) {
            return Err(Rejected::Conflict("leased"));
        }
        if !touched && !matches!(base, Base::Version(version) if *version == doc.version) {
            return Err(Rejected::Conflict("version"));
        }
        if doc.read_only {
            return Err(Rejected::Conflict("too_large"));
        }
        Ok(Self {
            text: doc.text.clone(),
            disk_hash: None,
            changes: Vec::new(),
            last_text: 0,
        })
    }

    fn closed(entry: Entry, base: &Base, touched: bool) -> Result<Self, Rejected> {
        let (text, hash) = match entry {
            Entry::File(Some(path)) => load_text(&path)?,
            Entry::File(None) => (String::new(), file::hash(b"")),
            Entry::Symlink => return Err(Rejected::Conflict("forbidden")),
            Entry::Missing | Entry::Dir(_) => return Err(Rejected::Conflict("not_found")),
        };
        if !touched && !matches!(base, Base::Hash(wanted) if *wanted == hash) {
            return Err(Rejected::Conflict("hash"));
        }
        Ok(Self {
            text,
            disk_hash: Some(hash),
            changes: Vec::new(),
            last_text: 0,
        })
    }

    fn apply(&mut self, changes: &[Change]) -> Result<(), Rejected> {
        let mut text = self.text.clone();
        text::apply(&mut text, changes).map_err(|error| match error {
            TextError::InvalidRange => Rejected::Conflict("range"),
            TextError::IndexMismatch => io_error(std::io::Error::other(error)),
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

fn load_text(path: &Path) -> Result<(String, String), Rejected> {
    match file::load(path) {
        Ok(Loaded::Text {
            text,
            hash,
            read_only: false,
        }) => Ok((text, hash)),
        Ok(Loaded::Text {
            read_only: true, ..
        })
        | Err(FileError::TooLarge { .. }) => Err(Rejected::Conflict("too_large")),
        Ok(Loaded::Binary { .. }) => Err(Rejected::Conflict("binary")),
        Err(FileError::NotFound | FileError::NotAFile) => Err(Rejected::Conflict("not_found")),
        Err(FileError::Io(error)) => Err(io_error(error)),
    }
}
