use std::collections::BTreeMap;

use krill_protocol::editor::{Base, EditStep};
use serde::Deserialize;
use serde_json::Value;

use crate::error::EditorError;
use crate::lsp::response::decode;

use super::{Step, local_path};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceEdit {
    changes: Option<Value>,
    document_changes: Option<Vec<WireStep>>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum WireStep {
    Resource(Resource),
    Text(WireText),
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct WireText {
    text_document: Document,
    edits: Vec<lsp_types::TextEdit>,
}

#[derive(Deserialize)]
struct Document {
    uri: String,
    version: Option<i64>,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum Resource {
    Create {
        uri: String,
        options: Option<CreateOptions>,
    },
    Rename {
        old_uri: String,
        new_uri: String,
        options: Option<CreateOptions>,
    },
    Delete {
        uri: String,
        options: Option<DeleteOptions>,
    },
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct CreateOptions {
    overwrite: bool,
    ignore_if_exists: bool,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct DeleteOptions {
    recursive: bool,
    ignore_if_not_exists: bool,
}

pub(super) fn steps(json: &str) -> Result<Vec<Step>, EditorError> {
    let edit: WorkspaceEdit =
        serde_json::from_str(json).map_err(|error| EditorError::Json(error.to_string()))?;
    if let Some(operations) = edit.document_changes {
        return operations.into_iter().map(step).collect();
    }
    let Some(changes) = edit.changes else {
        return Ok(Vec::new());
    };
    let changes: BTreeMap<String, Vec<lsp_types::TextEdit>> = decode(&changes)?;
    let mut ordered = changes
        .into_iter()
        .map(|(uri, edits)| Ok((path(&uri)?, edits)))
        .collect::<Result<Vec<_>, EditorError>>()?;
    ordered.sort_by(|left, right| left.0.cmp(&right.0));
    Ok(ordered
        .into_iter()
        .map(|(path, edits)| Step::Text {
            path,
            base: None,
            edits: edits.into_iter().map(Into::into).collect(),
        })
        .collect())
}

fn step(value: WireStep) -> Result<Step, EditorError> {
    match value {
        WireStep::Text(value) => Ok(Step::Text {
            path: path(&value.text_document.uri)?,
            base: value.text_document.version.map(Base::Version),
            edits: value.edits.into_iter().map(Into::into).collect(),
        }),
        WireStep::Resource(value) => resource(value).map(Step::Resource),
    }
}

fn resource(value: Resource) -> Result<EditStep, EditorError> {
    Ok(match value {
        Resource::Create { uri, options } => {
            let options = options.unwrap_or_default();
            EditStep::Create {
                path: path(&uri)?,
                overwrite: options.overwrite,
                ignore_if_exists: options.ignore_if_exists,
            }
        }
        Resource::Rename {
            old_uri,
            new_uri,
            options,
        } => {
            let options = options.unwrap_or_default();
            EditStep::Rename {
                from: path(&old_uri)?,
                to: path(&new_uri)?,
                overwrite: options.overwrite,
                ignore_if_exists: options.ignore_if_exists,
            }
        }
        Resource::Delete { uri, options } => {
            let options = options.unwrap_or_default();
            EditStep::Delete {
                path: path(&uri)?,
                recursive: options.recursive,
                ignore_if_not_exists: options.ignore_if_not_exists,
            }
        }
    })
}

fn path(uri: &str) -> Result<String, EditorError> {
    local_path(uri).ok_or_else(|| EditorError::Lsp {
        code: "unsupported_uri",
        message: uri.into(),
    })
}
