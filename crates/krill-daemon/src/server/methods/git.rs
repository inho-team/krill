use std::path::Path;

use krill_core::git::{self, GitError, HunkTarget};
use krill_protocol::api::{Empty, NOT_A_REPOSITORY};
use krill_protocol::errors;
use krill_protocol::git::{
    GIT_BLAME, GIT_LOG_FILE, GIT_REVERT_HUNK, GIT_SHOW, GitBlameResult, GitDiffParams,
    GitHunkParams, GitLogFileParams, GitLogFileResult, GitPathParams, GitShowParams, GitShowResult,
    GitStatusParams,
};
use krill_protocol::rpc::RpcError;
use serde::Serialize;
use serde_json::Value;

use crate::editor::{EditorError, Peer};
use crate::server::connection::RESPONSE_BYTES;

use super::{Server, editor, rpc_error, value};

// The response includes the frame header, RPC identifier, and fixed result fields.
const RESULT_BUDGET: usize = RESPONSE_BYTES - 128;

pub(super) fn status(params: &GitStatusParams) -> Result<Value, RpcError> {
    let mut status = git::status(Path::new(&params.path)).map_err(|error| git_error(&error))?;
    let mut bytes = json_size(&status.root)? + json_size(&status.branch)?;
    let mut kept = 0;
    for entry in &status.entries {
        bytes += json_size(entry)? + 1;
        if bytes > RESULT_BUDGET {
            break;
        }
        kept += 1;
    }
    status.truncated |= kept < status.entries.len();
    status.entries.truncate(kept);
    value(status)
}

pub(super) fn diff(params: &GitDiffParams) -> Result<Value, RpcError> {
    let mut patch = git::diff(Path::new(&params.path), &params.file, params.staged)
        .map_err(|error| git_error(&error))?;
    let mut bytes = 0;
    if let Some(end) = patch.text.char_indices().find_map(|(offset, c)| {
        bytes += quoted_size(c);
        (bytes > RESULT_BUDGET).then_some(offset)
    }) {
        patch.text.truncate(end);
        patch.truncated = true;
    }
    value(patch)
}

fn quoted_size(c: char) -> usize {
    match c {
        '"' | '\\' | '\n' | '\r' | '\t' | '\u{08}' | '\u{0c}' => 2,
        c if c <= '\u{1f}' => 6,
        _ => c.len_utf8(),
    }
}

fn json_size(value: &impl Serialize) -> Result<usize, RpcError> {
    serde_json::to_vec(value)
        .map(|encoded| encoded.len())
        .map_err(|error| rpc_error(-32003, error.to_string()))
}

fn git_error(error: &GitError) -> RpcError {
    match error.code() {
        errors::NOT_A_REPOSITORY => rpc_error(NOT_A_REPOSITORY, errors::NOT_A_REPOSITORY),
        errors::INVALID_PARAMS => EditorError::Invalid(error.to_string()).into(),
        errors::NOT_FOUND | errors::FS_TOO_LARGE => {
            EditorError::code(error.code(), error.to_string()).into()
        }
        errors::RESPONSE_TOO_LARGE => rpc_error(-32000, errors::RESPONSE_TOO_LARGE),
        _ => rpc_error(-32003, error.to_string()),
    }
}

pub(super) fn editor_call(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
) -> Result<Value, RpcError> {
    match method {
        GIT_BLAME => {
            let GitPathParams { path } = editor::editor_params(args)?;
            let file = editor::resolve(server, &path)?;
            let lines = git::blame(&file).map_err(|error| git_error(&error))?;
            value(GitBlameResult { lines })
        }
        GIT_LOG_FILE => {
            let GitLogFileParams { path, limit } = editor::editor_params(args)?;
            let file = editor::resolve(server, &path)?;
            let commits = git::log_file(&file, limit).map_err(|error| git_error(&error))?;
            value(GitLogFileResult { commits })
        }
        GIT_SHOW => {
            let GitShowParams { path, commit } = editor::editor_params(args)?;
            let file = editor::resolve(server, &path)?;
            show(&file, &commit)
        }
        _ => {
            let GitHunkParams { key, path, patch } = editor::editor_params(args)?;
            server
                .editor
                .receipts
                .run(peer.conn, method, &key, args, || {
                    let _disk = server.editor.lock_disk();
                    let file = editor::resolve(server, &path)?;
                    hunk(server, &file, &patch, method == GIT_REVERT_HUNK)
                })
        }
    }
}

fn show(file: &Path, commit: &str) -> Result<Value, RpcError> {
    let bytes = git::show(file, commit).map_err(|error| git_error(&error))?;
    let binary = || EditorError::code(errors::FS_BINARY, "Git blob is binary");
    if bytes.contains(&0) {
        return Err(binary().into());
    }
    let text = String::from_utf8(bytes).map_err(|_| binary())?;
    value(GitShowResult { text })
}

fn hunk(server: &Server, file: &Path, patch: &str, revert: bool) -> Result<Value, RpcError> {
    if patch.len() > 1 << 20 {
        return Err(EditorError::Invalid("hunk patch exceeds 1 MiB".into()).into());
    }
    if revert && server.editor.docs.is_dirty(file) {
        return Err(
            EditorError::code(errors::EDIT_CONFLICT, "document has unsaved changes").into(),
        );
    }
    apply_hunk(file, patch, revert)?;
    if revert {
        server.editor.docs.disk_changed(file);
    }
    value(Empty {})
}

fn apply_hunk(file: &Path, patch: &str, revert: bool) -> Result<(), EditorError> {
    let target = if revert {
        HunkTarget::WorkTree
    } else {
        HunkTarget::Index
    };
    git::apply_hunk(file, patch, target, revert).map_err(|error| match error.code() {
        errors::INVALID_PARAMS => EditorError::Invalid(error.to_string()),
        errors::GIT_FAILED => EditorError::code(errors::EDIT_CONFLICT, error.to_string()),
        code => EditorError::code(code, error.to_string()),
    })
}
