use std::sync::Arc;

use krill_core::search::{self, SearchError, TextQuery};
use krill_protocol::api::Empty;
use krill_protocol::editor::{
    SEARCH_CANCEL, SEARCH_FILES, SEARCH_TEXT, SearchCancelParams, SearchFilesParams,
    SearchFilesResult, SearchStarted, SearchTextParams,
};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::editor::{EditorError, Peer};
use crate::server::connection::RESPONSE_BYTES;

use super::{Server, editor_params, resolve, value};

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
            editor_params(args).and_then(|SearchFilesParams { root }| files(server, &root))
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
            let id = server.editor.searches.start(
                peer.conn,
                query,
                Arc::clone(&server.editor.outbox),
            )?;
            value(SearchStarted { id })
        })
}

fn files(server: &Server, root: &str) -> Result<Value, RpcError> {
    let root = resolve(server, root)?;
    let mut list = search::files(&root).map_err(search_error)?;
    let mut bytes = 0;
    let mut keep = 0;
    for path in &list.paths {
        let encoded = serde_json::to_vec(path)
            .map_err(|error| EditorError::Io(std::io::Error::other(error)))?;
        bytes += encoded.len() + 1;
        if bytes > RESPONSE_BYTES - 128 {
            list.truncated = true;
            break;
        }
        keep += 1;
    }
    list.paths.truncate(keep);
    value(SearchFilesResult {
        paths: list.paths,
        truncated: list.truncated,
    })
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
