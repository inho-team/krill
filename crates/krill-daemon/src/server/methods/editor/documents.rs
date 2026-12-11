use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use krill_protocol::api::Empty;
use krill_protocol::editor::{
    DOC_CHANGE, DOC_CLOSE, DOC_LEASE, DOC_OPEN, DOC_RECOVERY_LIST, DOC_RECOVERY_READ, DOC_REVERT,
    DOC_SAVE, DocChangeParams, DocKeyParams, DocLeaseResult, DocPathParams, DocRecoveryListResult,
    DocRecoveryReadParams, DocRecoveryReadResult, DocSaveParams, DocVersionResult, HashResult,
};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::editor::{Actor, Peer};

use super::{Server, editor_params, resolve, value};

pub(super) fn call(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
) -> Option<Result<Value, RpcError>> {
    let docs = &server.editor.docs;
    Some(match method {
        DOC_RECOVERY_LIST => editor_params(args).and_then(|_: Empty| {
            value(DocRecoveryListResult {
                drafts: docs.recovery_drafts()?,
            })
        }),
        DOC_RECOVERY_READ => editor_params(args).and_then(|params: DocRecoveryReadParams| {
            let text = docs.recovery_text(&params.id)?;
            value(DocRecoveryReadResult {
                text_base64: STANDARD.encode(text.as_bytes()),
            })
        }),
        DOC_OPEN => editor_params(args).and_then(|params: DocPathParams| {
            let path = resolve(server, &params.path)?;
            value(docs.open(&Actor::from(peer), &path)?)
        }),
        DOC_CLOSE => editor_params(args).and_then(|params: DocPathParams| {
            let path = resolve(server, &params.path)?;
            docs.close(peer.conn, &path)?;
            value(Empty {})
        }),
        DOC_CHANGE => editor_params(args).and_then(|params: DocChangeParams| {
            server
                .editor
                .receipts
                .run(peer.conn, method, &params.key, args, || {
                    let path = resolve(server, &params.path)?;
                    let version = docs.change(peer.conn, &path, params.version, &params.changes)?;
                    value(DocVersionResult { version })
                })
        }),
        DOC_LEASE | DOC_REVERT => editor_params(args)
            .and_then(|params| lease_or_revert(server, peer, method, args, &params)),
        DOC_SAVE => editor_params(args).and_then(|params: DocSaveParams| {
            server
                .editor
                .receipts
                .run(peer.conn, method, &params.key, args, || {
                    let _mutation = server.editor.lock_disk();
                    let path = resolve(server, &params.path)?;
                    let hash = docs.save(
                        peer.conn,
                        &path,
                        params.base_hash.as_deref(),
                        params.expect_missing,
                    )?;
                    value(HashResult { hash })
                })
        }),
        _ => return None,
    })
}

fn lease_or_revert(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
    params: &DocKeyParams,
) -> Result<Value, RpcError> {
    let docs = &server.editor.docs;
    server
        .editor
        .receipts
        .run_with_replay(peer.conn, method, &params.key, args, |replay| {
            let path = resolve(server, &params.path)?;
            match (method, replay) {
                (DOC_LEASE, false) => value(docs.lease(&Actor::from(peer), &path)?),
                (DOC_LEASE, true) => {
                    let current = docs.leased_text(peer.conn, &path)?;
                    value(DocLeaseResult {
                        version: current.version,
                        text: current.text,
                        you: peer.holder(),
                    })
                }
                (_, false) => value(docs.revert(peer.conn, &path)?),
                (_, true) => value(docs.leased_text(peer.conn, &path)?),
            }
        })
}
