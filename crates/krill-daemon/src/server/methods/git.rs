use std::path::Path;

use krill_core::git::{self, GitError};
use krill_protocol::api::NOT_A_REPOSITORY;
use krill_protocol::errors;
use krill_protocol::git::{GitDiffParams, GitStatusParams};
use krill_protocol::rpc::RpcError;
use serde::Serialize;
use serde_json::Value;

use crate::server::connection::RESPONSE_BYTES;

use super::{rpc_error, value};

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
    if error.code() == errors::NOT_A_REPOSITORY {
        rpc_error(NOT_A_REPOSITORY, errors::NOT_A_REPOSITORY)
    } else {
        rpc_error(-32003, error.to_string())
    }
}
