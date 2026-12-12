use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use krill_ide::search::{self, SearchError, TextQuery};
use krill_protocol::api::Empty;
use krill_protocol::editor::{
    FileSearchStatus, RecentFile, SEARCH_CANCEL, SEARCH_FILES, SEARCH_TEXT, SearchCancelParams,
    SearchFilesParams, SearchFilesResult, SearchStarted, SearchTextParams,
};
use krill_protocol::errors::SEARCH_TOO_MANY;
use krill_protocol::rpc::{Request, RpcError};
use serde_json::Value;

use crate::editor::{EditorError, Peer, scope};
use crate::server::connection::RESPONSE_BYTES;

use super::super::{CallContext, Reply};
use super::{Server, editor_params, resolve, value};

const DEFAULT_RANKED_LIMIT: usize = 32;
const MAX_RANKED_LIMIT: usize = 128;
const MAX_QUERY_BYTES: usize = 1024;
const MAX_RECENT_FILES: usize = 64;
const MAX_RECENT_BYTES: usize = 64 * 1024;

pub(in crate::server::methods) fn dispatch_ranked<'a>(
    server: &Server,
    context: &CallContext<'_>,
    request: &Request,
) -> Reply<'a> {
    let result = start_ranked(server, context, request);
    Reply {
        deferred: result.is_ok(),
        result: result.map(|()| Value::Null),
        ..Reply::default()
    }
}

fn start_ranked(
    server: &Server,
    context: &CallContext<'_>,
    request: &Request,
) -> Result<(), RpcError> {
    let SearchFilesParams {
        root,
        query,
        limit,
        recent_paths,
    } = editor_params(&request.params)?;
    let limit = limit.unwrap_or(DEFAULT_RANKED_LIMIT);
    let query = query.unwrap_or_default();
    if !(1..=MAX_RANKED_LIMIT).contains(&limit)
        || query.len() > MAX_QUERY_BYTES
        || recent_paths.len() > MAX_RECENT_FILES
        || recent_paths.iter().map(String::len).sum::<usize>() > MAX_RECENT_BYTES
    {
        return Err(EditorError::Invalid(
            "ranked file search arguments exceed their limits".into(),
        )
        .into());
    }
    let root = resolve(server, &root)?;
    let reply = context.sink.defer(request.id).ok_or_else(|| {
        EditorError::code(
            SEARCH_TOO_MANY,
            "the connection has too many pending replies",
        )
    })?;
    server.editor.searches.quick.submit(
        context.peer.conn,
        reply,
        Box::new(move |cancelled| {
            let list =
                search::ranked_files(&root, &query, limit, cancelled).map_err(search_error)?;
            let recent = validate_recent(&root, recent_paths, cancelled);
            file_result(list, true, recent)
        }),
    );
    Ok(())
}

fn validate_recent(root: &Path, paths: Vec<String>, cancelled: &AtomicBool) -> Vec<RecentFile> {
    let roots = [root.to_path_buf()];
    let mut recent = Vec::with_capacity(paths.len());
    for path in paths {
        if cancelled.load(Ordering::Acquire) {
            break;
        }
        let exists = scope::resolve(&roots, &path).is_ok_and(|path| path.is_file());
        recent.push(RecentFile { path, exists });
    }
    recent
}

pub(super) fn call(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
) -> Option<Result<Value, RpcError>> {
    Some(match method {
        SEARCH_TEXT => editor_params(args).and_then(|params| start(server, peer, args, params)),
        SEARCH_CANCEL => editor_params(args).and_then(|SearchCancelParams { id }| {
            server.editor.searches.cancel(peer.conn, id)?;
            value(Empty {})
        }),
        SEARCH_FILES => {
            editor_params(args).and_then(|SearchFilesParams { root, .. }| files(server, &root))
        }
        _ => return None,
    })
}

fn start(
    server: &Server,
    peer: &Peer,
    args: &Value,
    params: SearchTextParams,
) -> Result<Value, RpcError> {
    let SearchTextParams {
        key,
        root,
        query,
        regex,
        case,
        word,
        include,
        exclude,
        budget_ms,
    } = params;
    server
        .editor
        .receipts
        .run(peer.conn, SEARCH_TEXT, &key, args, || {
            let query = TextQuery {
                root: resolve(server, &root)?,
                query,
                regex,
                case,
                word,
                include,
                exclude,
            };
            search::validate(&query).map_err(search_error)?;
            let budget = budget_ms
                .map_or(search::TEXT_BUDGET, Duration::from_millis)
                .min(search::TEXT_BUDGET);
            let id = server.editor.searches.start(
                peer.conn,
                query,
                budget,
                Arc::clone(&server.editor.outbox),
            )?;
            value(SearchStarted { id })
        })
}

fn files(server: &Server, root: &str) -> Result<Value, RpcError> {
    let root = resolve(server, root)?;
    let list = search::files(&root).map_err(search_error)?;
    file_result(list, false, Vec::new())
}

fn file_result(
    mut list: search::FileList,
    ranked: bool,
    recent: Vec<RecentFile>,
) -> Result<Value, RpcError> {
    let mut bytes = if recent.is_empty() {
        0
    } else {
        encoded_len(&recent)?
    };
    let mut keep = 0;
    let reserve = if ranked { 192 } else { 128 };
    for path in &list.paths {
        bytes += encoded_len(path)? + 1;
        if bytes > RESPONSE_BYTES - reserve {
            list.truncated = true;
            break;
        }
        keep += 1;
    }
    list.paths.truncate(keep);
    let status = ranked.then_some({
        if list.truncated {
            FileSearchStatus::Truncated
        } else if list.paths.is_empty() {
            FileSearchStatus::Empty
        } else {
            FileSearchStatus::Completed
        }
    });
    value(SearchFilesResult {
        paths: list.paths,
        truncated: list.truncated,
        status,
        recent,
    })
}

fn encoded_len(item: &impl serde::Serialize) -> Result<usize, EditorError> {
    serde_json::to_vec(item)
        .map(|encoded| encoded.len())
        .map_err(|error| EditorError::Io(std::io::Error::other(error)))
}

fn search_error(error: SearchError) -> EditorError {
    match error {
        SearchError::Invalid(detail) => EditorError::Invalid(detail),
        SearchError::Io(error) if error.kind() == std::io::ErrorKind::NotFound => {
            EditorError::NotFound
        }
        SearchError::Io(error) => EditorError::Io(error),
    }
}
