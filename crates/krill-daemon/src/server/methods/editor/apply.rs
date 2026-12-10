use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use krill_protocol::editor::{EditApplyParams, EditApplyResult, EditConflict, EditStep};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::editor::{ConnId, Editor, EditorError, Peer, apply::Step, scope};
use crate::store_handle::StoreHandle;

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
            value(apply(&server.editor, &server.store, peer.conn, steps)?)
        })
}

fn apply(
    editor: &Editor,
    store: &StoreHandle,
    conn: ConnId,
    steps: Vec<EditStep>,
) -> Result<EditApplyResult, EditorError> {
    let _mutation = editor.lock_disk();
    let roots = scope::roots(store)?;
    let mut resolved = Resolved::default();
    for step in steps {
        if let Some(step) = resolved.step(&roots, step) {
            resolved.steps.push(step);
        }
    }
    if !resolved.conflicts.is_empty() {
        return Ok(EditApplyResult {
            applied: false,
            conflicts: resolved.conflicts,
        });
    }
    let mut result = editor.docs.apply(conn, &resolved.steps)?;
    for conflict in &mut result.conflicts {
        if let Some(original) = resolved.paths.get(Path::new(&conflict.path)) {
            conflict.path.clone_from(original);
        }
    }
    Ok(result)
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
        let resolved = scope::resolve_resource(roots, &original);
        self.record_path(original, resolved)
    }

    fn path(&mut self, roots: &[PathBuf], original: String) -> Option<PathBuf> {
        let resolved = scope::resolve(roots, &original);
        self.record_path(original, resolved)
    }

    fn record_path(
        &mut self,
        original: String,
        resolved: Result<PathBuf, EditorError>,
    ) -> Option<PathBuf> {
        if let Ok(path) = resolved {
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

#[cfg(test)]
mod tests {
    use std::fs;
    use std::time::{Duration, Instant};

    use krill_protocol::paths::SessionPaths;

    use super::{ConnId, EditStep, Editor, Peer, StoreHandle, apply};
    use crate::editor::Actor;
    use crate::server::ConnectionOrigin;

    #[test]
    fn rename_of_watched_document_parent_keeps_watching() {
        let home = std::env::temp_dir().join(format!("krill-watch-rename-{}", std::process::id()));
        let paths = SessionPaths::at(home.clone(), "watch-rename");
        fs::create_dir_all(&paths.root).unwrap();
        let project = home.canonicalize().unwrap().join("project");
        let from = project.join("before");
        let to = project.join("after");
        fs::create_dir_all(&from).unwrap();
        fs::write(from.join("file"), "before").unwrap();
        let store = StoreHandle::new(&paths);
        let _repo = store
            .with(|db| db.add_repo(&project.to_string_lossy(), "project", "main"))
            .unwrap();
        let editor = Editor::new(&paths);
        let actor = Actor::from(&Peer {
            conn: ConnId(1),
            origin: ConnectionOrigin::Local,
        });
        let _open = editor.docs.open(&actor, &from.join("file")).unwrap();
        let result = apply(
            &editor,
            &store,
            actor.conn,
            vec![EditStep::Rename {
                from: from.to_string_lossy().into_owned(),
                to: to.to_string_lossy().into_owned(),
                overwrite: false,
                ignore_if_exists: false,
            }],
        )
        .unwrap();
        assert!(result.applied, "{:?}", result.conflicts);
        let moved = to.join("file");
        assert_eq!(editor.docs.open_paths(), std::slice::from_ref(&moved));
        fs::write(&moved, "after").unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        while editor
            .docs
            .text(&moved)
            .as_ref()
            .map(|(_, text)| text.as_str())
            != Some("after")
        {
            assert!(Instant::now() < deadline, "renamed document lost its watch");
            std::thread::sleep(Duration::from_millis(10));
        }
        editor.docs.close(actor.conn, &moved).unwrap();
        drop(store);
        fs::remove_dir_all(home).unwrap();
    }
}
