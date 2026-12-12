use std::collections::BinaryHeap;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};
use std::sync::Weak;

use krill_protocol::fs::{FS_LIST, FS_WATCH};
use krill_protocol::fs::{FsEntry, FsListParams, FsListResult, NOT_FOUND};
use krill_protocol::git::GIT_WATCH_STATUS;
use krill_protocol::rpc::{Request, RpcError};
use serde_json::Value;

use crate::editor::Peer;
use crate::platform::Wake;
use crate::server::connection::RESPONSE_BYTES;

use super::{Server, params, rpc_error, value};

const MAX_ENTRIES: usize = 2000;
// The last entry can appear twice, once in the list and once in the cursor.
const RESULT_BUDGET: usize = RESPONSE_BYTES - 256;

pub(super) fn call(
    server: &Server,
    peer: &Peer,
    request: Request,
    wake: Weak<Wake>,
) -> Result<Value, RpcError> {
    let editor = &server.editor;
    match request.method.as_str() {
        FS_LIST => list(&params(request.params)?),
        FS_WATCH => value(editor.workspace.files(
            &editor.watcher,
            peer.conn,
            params(request.params)?,
        )?),
        GIT_WATCH_STATUS => value(editor.workspace.changes(
            &editor.watcher,
            peer.conn,
            &params(request.params)?,
            wake,
        )?),
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn list(params: &FsListParams) -> Result<Value, RpcError> {
    let mut names = BinaryHeap::new();
    let mut truncated = false;
    let mut more = false;
    let listing = children(params)?;
    for item in listing {
        let entry = match item.and_then(|(path, kind)| read_entry(&path, kind, params)) {
            Ok(Some(entry)) => entry,
            Ok(None) => continue,
            Err(_) => {
                truncated = true;
                continue;
            }
        };
        names.push(entry);
        if names.len() > MAX_ENTRIES {
            drop(names.pop());
            more = true;
        }
    }
    value(bound_result(names, truncated, more)?)
}

type Child = io::Result<(PathBuf, fs::FileType)>;

fn children(params: &FsListParams) -> Result<Box<dyn Iterator<Item = Child>>, RpcError> {
    let path = Path::new(&params.path);
    let listing = fs::read_dir(path).map_err(|error| io_error(&error))?;
    Ok(if params.hide_ignored {
        Box::new(krill_ide::filesystem::visible_children(
            path,
            params.hide_dotfiles,
        ))
    } else {
        Box::new(
            listing.map(|item| {
                item.and_then(|entry| entry.file_type().map(|kind| (entry.path(), kind)))
            }),
        )
    })
}

fn read_entry(
    path: &Path,
    kind: fs::FileType,
    params: &FsListParams,
) -> io::Result<Option<(String, bool)>> {
    let name = path
        .file_name()
        .and_then(std::ffi::OsStr::to_str)
        .ok_or(ErrorKind::InvalidData)?;
    if name.eq_ignore_ascii_case(".git")
        || params.hide_dotfiles && name.starts_with('.')
        || params
            .cursor
            .as_deref()
            .is_some_and(|cursor| name <= cursor)
    {
        return Ok(None);
    }
    let dir = if kind.is_symlink() {
        match fs::metadata(path) {
            Ok(target) => target.is_dir(),
            Err(error)
                if matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) =>
            {
                false
            }
            Err(error) => return Err(error),
        }
    } else {
        kind.is_dir()
    };
    if dir && params.hide_ignored && krill_ide::filesystem::watch_excluded(name.as_ref()) {
        return Ok(None);
    }
    Ok(Some((name.to_owned(), dir)))
}

fn bound_result(
    names: BinaryHeap<(String, bool)>,
    truncated: bool,
    mut more: bool,
) -> Result<FsListResult, RpcError> {
    let mut entries = Vec::with_capacity(names.len());
    let mut bytes = 0;
    for (name, dir) in names.into_sorted_vec() {
        let entry = FsEntry { name, dir };
        let length = serde_json::to_vec(&entry)
            .map_err(|error| rpc_error(-32003, error.to_string()))?
            .len();
        bytes += length + 1;
        if bytes + length > RESULT_BUDGET {
            more = true;
            break;
        }
        entries.push(entry);
    }
    let next_cursor = if more {
        entries.last().map(|entry| entry.name.clone())
    } else {
        None
    };
    Ok(FsListResult {
        entries,
        truncated: truncated || more,
        next_cursor,
    })
}

fn io_error(error: &io::Error) -> RpcError {
    match error.kind() {
        ErrorKind::NotFound | ErrorKind::NotADirectory => rpc_error(NOT_FOUND, "not_found"),
        _ => rpc_error(-32003, error.to_string()),
    }
}
