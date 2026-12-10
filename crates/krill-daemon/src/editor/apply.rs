//! Validate and commit ordered, all-or-nothing editor changes.

use std::collections::BTreeMap;
use std::path::PathBuf;

use krill_protocol::editor::{Base, EditApplyResult, EditConflict};
use krill_protocol::text::Change;

use super::{ConnId, EditorError, docs::Doc};

mod disk;
mod plan;

pub(crate) enum Step {
    Text {
        path: PathBuf,
        base: Base,
        changes: Vec<Change>,
    },
    Create {
        path: PathBuf,
        overwrite: bool,
        ignore_if_exists: bool,
    },
    Rename {
        from: PathBuf,
        to: PathBuf,
        overwrite: bool,
        ignore_if_exists: bool,
    },
    Delete {
        path: PathBuf,
        recursive: bool,
        ignore_if_not_exists: bool,
    },
}

pub(super) enum DocUpdate {
    Text {
        path: PathBuf,
        text: String,
        changes: Vec<Change>,
    },
    Rename {
        from: PathBuf,
        to: PathBuf,
    },
    Delete(PathBuf),
}

enum DocAction {
    Text(PathBuf),
    Rename { from: PathBuf, to: PathBuf },
    Delete(PathBuf),
}

pub(super) struct Applied {
    pub(super) result: EditApplyResult,
    pub(super) updates: Vec<DocUpdate>,
}

pub(super) fn execute(
    conn: ConnId,
    steps: &[Step],
    docs: &BTreeMap<PathBuf, Doc>,
) -> Result<Applied, EditorError> {
    let plan = plan::Plan::prepare(conn, steps, docs)?;
    if !plan.conflicts.is_empty() {
        return Ok(conflicted(plan.conflicts));
    }
    if let Some(path) = disk::commit(&plan)? {
        return Ok(conflicted(vec![EditConflict {
            path: path.to_string_lossy().into_owned(),
            reason: "hash".into(),
        }]));
    }
    Ok(Applied {
        result: EditApplyResult {
            applied: true,
            conflicts: Vec::new(),
        },
        updates: updates(plan),
    })
}

fn conflicted(conflicts: Vec<EditConflict>) -> Applied {
    Applied {
        result: EditApplyResult {
            applied: false,
            conflicts,
        },
        updates: Vec::new(),
    }
}

fn updates(plan: plan::Plan<'_>) -> Vec<DocUpdate> {
    let mut drafts: BTreeMap<_, _> = plan
        .drafts
        .into_values()
        .filter(|draft| draft.disk_hash.is_none())
        .map(|draft| (draft.last_text, draft))
        .collect();
    plan.doc_actions
        .into_iter()
        .enumerate()
        .filter_map(|(index, action)| {
            Some(match action {
                DocAction::Text(path) => {
                    let draft = drafts.remove(&index)?;
                    DocUpdate::Text {
                        path,
                        text: draft.text,
                        changes: draft.changes,
                    }
                }
                DocAction::Rename { from, to } => DocUpdate::Rename { from, to },
                DocAction::Delete(path) => DocUpdate::Delete(path),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests;
