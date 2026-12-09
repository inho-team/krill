use std::collections::BinaryHeap;
use std::fs;
use std::io::{self, ErrorKind};

use krill_protocol::fs::{FsEntry, FsListParams, FsListResult, NOT_FOUND};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::server::connection::RESPONSE_BYTES;

use super::{rpc_error, value};

const MAX_ENTRIES: usize = 2000;
const RESULT_BUDGET: usize = RESPONSE_BYTES - 128;

pub(super) fn list(params: &FsListParams) -> Result<Value, RpcError> {
    let mut names = BinaryHeap::new();
    let mut truncated = false;
    let listing = fs::read_dir(&params.path).map_err(|error| io_error(&error))?;
    for item in listing {
        let item = item.map_err(|error| io_error(&error))?;
        let Ok(name) = item.file_name().into_string() else {
            truncated = true;
            continue;
        };
        if name == ".git" {
            continue;
        }
        let dir = item.file_type().map_err(|error| io_error(&error))?.is_dir();
        names.push((name, dir));
        if names.len() > MAX_ENTRIES {
            drop(names.pop());
            truncated = true;
        }
    }
    value(bound_result(names, truncated)?)
}

fn bound_result(
    names: BinaryHeap<(String, bool)>,
    mut truncated: bool,
) -> Result<FsListResult, RpcError> {
    let mut entries = Vec::with_capacity(names.len());
    let mut bytes = 0;
    for (name, dir) in names.into_sorted_vec() {
        let entry = FsEntry { name, dir };
        let length = serde_json::to_vec(&entry)
            .map_err(|error| rpc_error(-32003, error.to_string()))?
            .len();
        bytes += length + 1;
        if bytes > RESULT_BUDGET {
            truncated = true;
            break;
        }
        entries.push(entry);
    }
    Ok(FsListResult { entries, truncated })
}

fn io_error(error: &io::Error) -> RpcError {
    match error.kind() {
        ErrorKind::NotFound | ErrorKind::NotADirectory => rpc_error(NOT_FOUND, "not_found"),
        _ => rpc_error(-32003, error.to_string()),
    }
}
