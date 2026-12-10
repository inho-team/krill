//! Validation and conversion of LSP workspace edits.

use std::cmp::Reverse;
use std::collections::{BTreeMap, HashMap, HashSet, hash_map::Entry};

use krill_protocol::editor::{Base, EditStep};
use serde::Deserialize;
use serde_json::Value;

use crate::error::EditorError;
use crate::text::Change;

use super::response::{TextEdit, local_path, result_of};

mod wire;

/// The safe version or hash to use for an unversioned file edit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PathBase {
    /// Absolute path of the document.
    pub path: String,
    /// Expected opened-document version or on-disk hash.
    pub base: Base,
}

/// A server-initiated request to apply an edit after user review.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyEditRequest {
    /// Optional display label supplied by the server.
    pub label: Option<String>,
    /// Original workspace edit JSON.
    pub edit_json: String,
}

#[derive(Deserialize)]
struct ApplyParams {
    label: Option<String>,
    edit: Value,
}

enum Step {
    Text {
        path: String,
        base: Option<Base>,
        edits: Vec<TextEdit>,
    },
    Resource(EditStep),
}

#[derive(Default)]
struct MergeSlot {
    index: usize,
    blocked: bool,
}

/// Returns the original workspace edit from a rename response.
///
/// # Errors
///
/// Returns a JSON error for a malformed response or workspace edit.
pub fn parse_rename(response: &str) -> Result<Option<String>, EditorError> {
    let value = result_of(response)?;
    if value.is_null() {
        return Ok(None);
    }
    Ok(Some(edit_json(&value)?))
}

/// Extracts the label and original edit from server-initiated request parameters.
///
/// # Errors
///
/// Returns a JSON error for malformed parameters or a malformed workspace edit.
pub fn parse_apply_edit_request(params_json: &str) -> Result<ApplyEditRequest, EditorError> {
    let params: ApplyParams =
        serde_json::from_str(params_json).map_err(|error| EditorError::Json(error.to_string()))?;
    Ok(ApplyEditRequest {
        label: params.label,
        edit_json: edit_json(&params.edit)?,
    })
}

pub(super) fn edit_json(value: &Value) -> Result<String, EditorError> {
    if !value.is_object() {
        return Err(EditorError::Json("expected a workspace edit object".into()));
    }
    Ok(value.to_string())
}

/// Lists unversioned text edit paths in their first occurrence order.
///
/// # Errors
///
/// Returns an error if the workspace edit is malformed or refers to an unsupported URI.
pub fn workspace_edit_needs_base(json: &str) -> Result<Vec<String>, EditorError> {
    let mut seen = HashSet::new();
    Ok(wire::steps(json)?
        .into_iter()
        .filter_map(|step| {
            if let Step::Text {
                path, base: None, ..
            } = step
                && seen.insert(path.clone())
            {
                return Some(path);
            }
            None
        })
        .collect())
}

/// Converts a workspace edit to ordered, version- or hash-checked edit steps.
///
/// # Errors
///
/// Returns an error for malformed, unsupported, baseless, misordered, or overlapping edits.
pub fn workspace_edit_to_steps(
    json: &str,
    bases: &[PathBase],
) -> Result<Vec<EditStep>, EditorError> {
    let mut base_map = BTreeMap::new();
    for base in bases {
        let _stored = base_map.entry(base.path.as_str()).or_insert(&base.base);
    }
    let mut pending = Vec::new();
    let mut slots = HashMap::new();
    for step in wire::steps(json)? {
        match step {
            Step::Text { path, base, edits } => {
                let base = base
                    .or_else(|| base_map.get(path.as_str()).map(|base| (*base).clone()))
                    .ok_or_else(|| missing_base(&path))?;
                merge_edits(&mut pending, &mut slots, path, base, edits)?;
            }
            Step::Resource(operation) => {
                block_merges(&mut slots, &operation);
                pending.push(Step::Resource(operation));
            }
        }
    }
    pending
        .into_iter()
        .map(|step| match step {
            Step::Resource(operation) => Ok(operation),
            Step::Text { path, base, edits } => {
                let base = base.ok_or_else(|| missing_base(&path))?;
                Ok(EditStep::Text {
                    path,
                    base,
                    changes: text_edits_to_changes(&edits)?,
                })
            }
        })
        .collect()
}

fn merge_edits(
    pending: &mut Vec<Step>,
    slots: &mut HashMap<String, MergeSlot>,
    path: String,
    base: Base,
    edits: Vec<TextEdit>,
) -> Result<(), EditorError> {
    match slots.entry(path.clone()) {
        Entry::Vacant(entry) => {
            let _slot = entry.insert(MergeSlot {
                index: pending.len(),
                blocked: false,
            });
            pending.push(Step::Text {
                path,
                base: Some(base),
                edits,
            });
        }
        Entry::Occupied(entry) => {
            let slot = entry.get();
            if !slot.blocked
                && let Some(Step::Text {
                    base: Some(previous_base),
                    edits: previous,
                    ..
                }) = pending.get_mut(slot.index)
                && *previous_base == base
            {
                previous.extend(edits);
            } else {
                return Err(EditorError::Lsp {
                    code: "edit_order",
                    message: path,
                });
            }
        }
    }
    Ok(())
}

fn block_merges(slots: &mut HashMap<String, MergeSlot>, edit: &EditStep) {
    let paths = match edit {
        EditStep::Create { path, .. } | EditStep::Delete { path, .. } => [Some(path), None],
        EditStep::Rename { from, to, .. } => [Some(from), Some(to)],
        EditStep::Text { .. } => [None, None],
    };
    for path in paths.into_iter().flatten() {
        if let Some(slot) = slots.get_mut(path) {
            slot.blocked = true;
        }
    }
}

fn missing_base(path: &str) -> EditorError {
    EditorError::Lsp {
        code: "missing_base",
        message: path.into(),
    }
}

/// Orders original-coordinate replacements for sequential document application.
///
/// # Errors
///
/// Returns an overlap error for intersecting or inverted ranges.
pub fn text_edits_to_changes(edits: &[TextEdit]) -> Result<Vec<Change>, EditorError> {
    let mut ordered: Vec<_> = edits.iter().enumerate().collect();
    // At one start, apply the nonempty replacement before the ordered insertions.
    ordered.sort_unstable_by_key(|(index, edit)| {
        (
            Reverse(edit.range.start),
            edit.range.start == edit.range.end,
            Reverse(*index),
        )
    });
    let mut next_start = None;
    let mut changes = Vec::with_capacity(ordered.len());
    for (_, edit) in ordered {
        if edit.range.start > edit.range.end
            || next_start.is_some_and(|start| edit.range.end > start)
        {
            return Err(EditorError::Lsp {
                code: "overlapping_edits",
                message: "text edits contain overlapping or inverted ranges".into(),
            });
        }
        next_start = Some(edit.range.start);
        changes.push(Change {
            range: Some(edit.range),
            text: edit.new_text.clone(),
        });
    }
    Ok(changes)
}
