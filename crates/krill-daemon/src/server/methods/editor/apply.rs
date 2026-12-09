use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use krill_protocol::editor::{EditApplyParams, EditApplyResult, EditConflict, EditStep};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::editor::{EditorError, Peer, apply::Step, scope};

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
                resolved.push(&roots, step)?;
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
    fn push(&mut self, roots: &[PathBuf], step: EditStep) -> Result<(), EditorError> {
        let EditStep::Text {
            path,
            base,
            changes,
        } = step
        else {
            return Err(EditorError::Invalid(
                "resource edits are unavailable".into(),
            ));
        };
        if let Some(path) = self.path(roots, path) {
            self.steps.push(Step::Text {
                path,
                base,
                changes,
            });
        }
        Ok(())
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
