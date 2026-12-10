//! Editor file and settings RPCs.

use std::io;
use std::path::{Path, PathBuf};

use krill_core::editor::file::{self, Loaded};
use krill_core::editor::{project, settings};
use krill_protocol::editor::{
    EDITOR_SETTINGS, EditorSettingsParams, EditorSettingsResult, FS_PROJECT_DIR, FS_READ, FS_WRITE,
    FsProjectDirParams, FsProjectDirResult, FsReadParams, FsReadResult, FsWriteParams, HashResult,
};
use krill_protocol::errors::FS_TOO_LARGE;
use krill_protocol::lsp::Lang;
use krill_protocol::rpc::RpcError;
use serde::de::DeserializeOwned;
use serde_json::Value;

use crate::editor::docs::disk_hash;
use crate::editor::{EditorError, Peer, scope};
use crate::runtime::diagnostic;

use super::{Server, value};

mod apply;
mod documents;
mod search;

pub(super) fn call(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
) -> Option<Result<Value, RpcError>> {
    Some(match method {
        krill_protocol::editor::EDIT_APPLY => apply::call(server, peer, method, args),
        FS_READ => editor_params(args).and_then(|params| read(server, &params)),
        FS_WRITE => editor_params(args).and_then(|params: FsWriteParams| {
            server
                .editor
                .receipts
                .run(peer.conn, method, &params.key, args, || {
                    write(server, &params)
                })
        }),
        FS_PROJECT_DIR => editor_params(args).and_then(|params| project_dir(server, &params)),
        EDITOR_SETTINGS => editor_params(args).and_then(|params| run_templates(server, &params)),
        _ => {
            return documents::call(server, peer, method, args)
                .or_else(|| search::call(server, peer, method, args));
        }
    })
}

pub(super) fn editor_params<T: DeserializeOwned>(args: &Value) -> Result<T, RpcError> {
    T::deserialize(args).map_err(|error| EditorError::Invalid(error.to_string()).into())
}

pub(super) fn resolve(server: &Server, path: &str) -> Result<PathBuf, EditorError> {
    scope::resolve(&scope::roots(&server.store)?, path)
}

fn read(server: &Server, params: &FsReadParams) -> Result<Value, RpcError> {
    let _mutation = server.editor.lock_disk();
    let path = resolve(server, &params.path)?;
    let loaded = file::load(&path).map_err(EditorError::from)?;
    value(match loaded {
        Loaded::Text {
            text,
            hash,
            read_only,
        } => FsReadResult {
            text: Some(text),
            binary: false,
            hash,
            read_only,
        },
        Loaded::Binary { hash } => FsReadResult {
            text: None,
            binary: true,
            hash,
            read_only: true,
        },
    })
}

fn write(server: &Server, params: &FsWriteParams) -> Result<Value, RpcError> {
    let _mutation = server.editor.lock_disk();
    let path = resolve(server, &params.path)?;
    if file::exceeds_edit_limit(&params.text) {
        return Err(EditorError::code(FS_TOO_LARGE, "text exceeds the editing limit").into());
    }
    let bytes = params.text.as_bytes();
    let staged = file::StagedWrite::new(&path, bytes).map_err(EditorError::from)?;
    let current = disk_hash(&path)?;
    if current != params.base_hash {
        return Err(EditorError::Conflict { disk_hash: current }.into());
    }
    if current.is_some() {
        staged.replace(&path).map_err(EditorError::from)?;
    } else if let Err(error) = staged.create(&path) {
        if error.kind() == io::ErrorKind::AlreadyExists {
            return Err(EditorError::Conflict {
                disk_hash: disk_hash(&path)?,
            }
            .into());
        }
        return Err(EditorError::Io(error).into());
    }
    server.editor.docs.disk_changed(&path);
    value(HashResult {
        hash: file::hash(bytes),
    })
}

fn project_dir(server: &Server, params: &FsProjectDirParams) -> Result<Value, RpcError> {
    let roots = scope::roots(&server.store)?;
    let resolved = scope::resolve(&roots, &params.path)?;
    let root = scope::root_of(&roots, &resolved).ok_or(EditorError::NotFound)?;
    let dir = project::project_dir(&resolved, root);
    let original = Path::new(&params.path);
    let levels = resolved
        .components()
        .count()
        .saturating_sub(dir.components().count());
    let name = original
        .ancestors()
        .nth(levels)
        .ok_or_else(|| EditorError::Invalid("path cannot express the project directory".into()))?;
    value(FsProjectDirResult {
        dir: name.to_string_lossy().into_owned(),
    })
}

fn run_templates(server: &Server, params: &EditorSettingsParams) -> Result<Value, RpcError> {
    let lang = params
        .lang
        .parse::<Lang>()
        .map_err(|()| EditorError::Invalid("unknown editor language".into()))?;
    let templates = settings::run_templates(&server.editor.home, lang).unwrap_or_else(|error| {
        diagnostic(format_args!("cannot load editor run templates: {error}"));
        Vec::new()
    });
    value(EditorSettingsResult {
        run_templates: templates,
    })
}
