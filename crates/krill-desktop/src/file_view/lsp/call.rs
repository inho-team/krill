//! `lsp.*` calls of the editor and what their failures mean.
//!
//! Request bodies stay in the LSP wire format: `krill-editor` builds the
//! parameters and parses the result, and the daemon forwards both unchanged.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use krill_client::{Client, ClientError};
use krill_protocol::api::Empty;
use krill_protocol::editor::EditKey;
use krill_protocol::errors::{
    DOC_NOT_OPEN, LSP_CANCELLED, LSP_ERROR, LSP_NOT_INSTALLED, LSP_UNAVAILABLE, REQUEST_CONFLICT,
};
use krill_protocol::lsp::{
    LSP_CANCEL, LSP_REQUEST, LSP_STATUS, LSP_STOP, LspCancelParams, LspRequestParams,
    LspRequestResult, LspServer, LspStatusResult, LspStopParams, LspTarget,
};
use serde_json::Value;

use crate::git_panel;

/// How long a cancellation may take; a lost one only leaves an answer to drop.
const CANCEL_TIMEOUT: Duration = Duration::from_secs(5);
/// How long a status or stop call may take.
const STATUS_TIMEOUT: Duration = Duration::from_secs(10);
/// JSON-RPC code of a method the server does not implement.
const METHOD_NOT_FOUND: i64 = -32601;

/// Numbers the editor's LSP request identifiers within this process.
static NEXT: AtomicU64 = AtomicU64::new(1);

/// A connection-local identifier for one `lsp.request`, which `lsp.cancel` names.
pub(crate) fn request_id() -> String {
    let sequence = NEXT.fetch_add(1, Ordering::Relaxed);
    format!("desktop-lsp-{}-{sequence}", std::process::id())
}

/// Why a language server request gave no answer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum LspFailure {
    /// Superseded, cancelled, or the document closed meanwhile; nobody waits for it.
    Cancelled,
    /// No server is installed for the language; `install` says how to get one.
    NotInstalled { install: String },
    /// The server could not run, with the daemon's reason.
    Unavailable(String),
    /// The server does not implement the method.
    Unsupported,
    /// The server or the connection failed, in words for the user.
    Failed(String),
}

impl LspFailure {
    /// Classifies an `lsp.request` error by the daemon's error code.
    pub(crate) fn of(error: &ClientError) -> Self {
        let ClientError::Rpc(rpc) = error else {
            return Self::Failed(git_panel::error_text(error));
        };
        let data = rpc.data.as_ref();
        let field = |key: &str| {
            data.and_then(|data| data.get(key))
                .and_then(Value::as_str)
                .map(str::to_owned)
        };
        match rpc.message.as_str() {
            LSP_CANCELLED | DOC_NOT_OPEN | REQUEST_CONFLICT => Self::Cancelled,
            LSP_NOT_INSTALLED => Self::NotInstalled {
                install: field("install").unwrap_or_default(),
            },
            LSP_UNAVAILABLE => Self::Unavailable(field("reason").unwrap_or_default()),
            LSP_ERROR => {
                let lsp = data.and_then(|data| data.get("lsp"));
                if lsp.and_then(|lsp| lsp.get("code")).and_then(Value::as_i64)
                    == Some(METHOD_NOT_FOUND)
                {
                    return Self::Unsupported;
                }
                let message = lsp
                    .and_then(|lsp| lsp.get("message"))
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                Self::Failed(message.or_else(|| field("reason")).unwrap_or_default())
            }
            _ => Self::Failed(git_panel::error_text(error)),
        }
    }
}

/// One request to the server of an open document.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Call {
    /// The identifier `lsp.cancel` names.
    pub(crate) id: String,
    /// The daemon's path of the open document.
    pub(crate) path: String,
    /// LSP method, such as `textDocument/hover`.
    pub(crate) method: &'static str,
    /// LSP parameters as `krill-editor` built them.
    pub(crate) params: String,
}

impl Call {
    /// The `lsp.request` parameters of this call.
    pub(crate) fn wire(&self) -> Result<LspRequestParams, LspFailure> {
        let params = serde_json::from_str(&self.params)
            .map_err(|error| LspFailure::Failed(error.to_string()))?;
        Ok(LspRequestParams {
            request_id: self.id.clone(),
            target: LspTarget::Path {
                path: self.path.clone(),
            },
            method: self.method.to_owned(),
            params,
        })
    }
}

/// Sends `call` and waits; the answer is the LSP response `{"result": …}` that
/// `krill-editor`'s parsers read.
pub(crate) fn request(
    client: &Client,
    call: &Call,
    timeout: Duration,
) -> Result<String, LspFailure> {
    let params = call.wire()?;
    let result: LspRequestResult = client
        .call_with_timeout(LSP_REQUEST, &params, timeout)
        .map_err(|error| LspFailure::of(&error))?;
    serde_json::to_string(&result).map_err(|error| LspFailure::Failed(error.to_string()))
}

/// Cancels request `id`; its pending call then ends with [`LspFailure::Cancelled`].
pub(crate) fn cancel(client: &Client, id: String) {
    drop(client.call_with_timeout::<_, Empty>(
        LSP_CANCEL,
        &LspCancelParams { request_id: id },
        CANCEL_TIMEOUT,
    ));
}

/// Lists the language servers the daemon runs.
///
/// # Errors
///
/// Returns the call's error when the daemon cannot be reached or refuses.
pub(crate) fn status(client: &Client) -> Result<Vec<LspServer>, ClientError> {
    client
        .call_with_timeout::<_, LspStatusResult>(LSP_STATUS, &Empty {}, STATUS_TIMEOUT)
        .map(|status| status.servers)
}

/// Stops the server of `lang` for workspace `root`.
///
/// # Errors
///
/// Returns the call's error, such as `not_found` when it already stopped.
pub(crate) fn stop(client: &Client, lang: String, root: String) -> Result<(), ClientError> {
    let params = LspStopParams {
        key: EditKey {
            request_id: request_id(),
        },
        lang,
        root,
    };
    client
        .call_with_timeout::<_, Empty>(LSP_STOP, &params, STATUS_TIMEOUT)
        .map(|_| ())
}

#[cfg(test)]
mod tests {
    use krill_protocol::rpc::RpcError;
    use serde_json::json;

    use super::*;

    fn rpc(message: &str, data: Value) -> ClientError {
        ClientError::Rpc(RpcError {
            code: -32000,
            message: message.to_owned(),
            data: Some(data),
        })
    }

    #[test]
    fn 서버_오류는_종류별로_나눈다() {
        assert_eq!(
            LspFailure::of(&rpc(
                LSP_NOT_INSTALLED,
                json!({"install": "rustup component add rust-analyzer", "tried": []})
            )),
            LspFailure::NotInstalled {
                install: "rustup component add rust-analyzer".to_owned()
            }
        );
        assert_eq!(
            LspFailure::of(&rpc(LSP_CANCELLED, Value::Null)),
            LspFailure::Cancelled
        );
        assert_eq!(
            LspFailure::of(&rpc(DOC_NOT_OPEN, Value::Null)),
            LspFailure::Cancelled
        );
        assert_eq!(
            LspFailure::of(&rpc(LSP_UNAVAILABLE, json!({"reason": "failed"}))),
            LspFailure::Unavailable("failed".to_owned())
        );
        assert_eq!(
            LspFailure::of(&rpc(
                LSP_ERROR,
                json!({"lsp": {"code": -32601, "message": "no"}})
            )),
            LspFailure::Unsupported
        );
        assert_eq!(
            LspFailure::of(&rpc(
                LSP_ERROR,
                json!({"lsp": {"code": -32603, "message": "boom"}})
            )),
            LspFailure::Failed("boom".to_owned())
        );
    }

    #[test]
    fn 요청은_문서_경로와_lsp_인자를_그대로_싣는다() {
        let call = Call {
            id: request_id(),
            path: "/r/한.rs".to_owned(),
            method: "textDocument/hover",
            params: r#"{"position":{"line":1,"character":3}}"#.to_owned(),
        };
        let wire = call.wire().unwrap();
        assert_eq!(wire.method, "textDocument/hover");
        assert_eq!(
            wire.target,
            LspTarget::Path {
                path: "/r/한.rs".to_owned()
            }
        );
        assert_eq!(
            wire.params,
            json!({"position": {"line": 1, "character": 3}})
        );
        assert_ne!(request_id(), request_id());
    }
}
