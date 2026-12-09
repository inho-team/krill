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
}

pub(super) use plan::Draft;

pub(super) struct Applied {
    pub(super) result: EditApplyResult,
    pub(super) buffers: BTreeMap<PathBuf, Draft>,
}

pub(super) fn execute(
    conn: ConnId,
    steps: &[Step],
    docs: &BTreeMap<PathBuf, Doc>,
) -> Result<Applied, EditorError> {
    let mut plan = plan::Plan::prepare(conn, steps, docs)?;
    if !plan.conflicts.is_empty() {
        return Ok(Applied {
            result: EditApplyResult {
                applied: false,
                conflicts: plan.conflicts,
            },
            buffers: BTreeMap::new(),
        });
    }
    if let Some(path) = disk::commit(&plan)? {
        return Ok(Applied {
            result: EditApplyResult {
                applied: false,
                conflicts: vec![EditConflict {
                    path: path.to_string_lossy().into_owned(),
                    reason: "hash".into(),
                }],
            },
            buffers: BTreeMap::new(),
        });
    }
    plan.drafts.retain(|_, draft| draft.disk_hash.is_none());
    Ok(Applied {
        result: EditApplyResult {
            applied: true,
            conflicts: Vec::new(),
        },
        buffers: plan.drafts,
    })
}

#[cfg(test)]
mod tests;
