use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use krill_protocol::editor::{EditApplyParams, EditApplyResult, EditConflict, EditStep};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::editor::{Peer, apply::Step, scope};

use super::{Server, editor_params, value};

pub(super) fn call(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
) -> Result<Value, RpcError> {
    let EditApplyParams { key, steps } = editor_params(args)?;
    server
        .editor
        .receipts
        .run(peer.conn, method, &key, args, || {
            let _mutation = server.editor.lock_disk();
            let roots = scope::roots(&server.store)?;
            let mut resolved = Resolved::default();
            for step in steps {
                if let Some(step) = resolved.step(&roots, step) {
                    resolved.steps.push(step);
                }
            }
            if !resolved.conflicts.is_empty() {
                return value(EditApplyResult {
                    applied: false,
                    conflicts: resolved.conflicts,
                });
            }
            let mut result = server.editor.docs.apply(peer.conn, &resolved.steps)?;
            for conflict in &mut result.conflicts {
                if let Some(original) = resolved.paths.get(Path::new(&conflict.path)) {
                    conflict.path.clone_from(original);
                }
            }
            value(result)
        })
}

#[derive(Default)]
struct Resolved {
    steps: Vec<Step>,
    conflicts: Vec<EditConflict>,
    paths: BTreeMap<PathBuf, String>,
}

impl Resolved {
    fn step(&mut self, roots: &[PathBuf], step: EditStep) -> Option<Step> {
        Some(match step {
            EditStep::Text {
                path,
                base,
                changes,
            } => Step::Text {
                path: self.path(roots, path)?,
                base,
                changes,
            },
            EditStep::Create {
                path,
                overwrite,
                ignore_if_exists,
            } => Step::Create {
                path: self.resource_path(roots, path)?,
                overwrite,
                ignore_if_exists,
            },
            EditStep::Rename {
                from,
                to,
                overwrite,
                ignore_if_exists,
            } => {
                let from = self.resource_path(roots, from);
                let to = self.resource_path(roots, to);
                Step::Rename {
                    from: from?,
                    to: to?,
                    overwrite,
                    ignore_if_exists,
                }
            }
            EditStep::Delete {
                path,
                recursive,
                ignore_if_not_exists,
            } => Step::Delete {
                path: self.resource_path(roots, path)?,
                recursive,
                ignore_if_not_exists,
            },
        })
    }

    fn resource_path(&mut self, roots: &[PathBuf], original: String) -> Option<PathBuf> {
        let path = self.path(roots, original.clone())?;
        if roots.iter().any(|root| root.starts_with(&path)) {
            self.conflicts.push(EditConflict {
                path: original,
                reason: "forbidden".into(),
            });
            return None;
        }
        Some(path)
    }

    fn path(&mut self, roots: &[PathBuf], original: String) -> Option<PathBuf> {
        if let Ok(path) = scope::resolve(roots, &original) {
            let _original = self.paths.entry(path.clone()).or_insert(original);
            Some(path)
        } else {
            self.conflicts.push(EditConflict {
                path: original,
                reason: "forbidden".into(),
            });
            None
        }
    }
}
