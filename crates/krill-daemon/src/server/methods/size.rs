//! Terminal size ownership methods.

use krill_protocol::api::Empty;
use krill_protocol::rpc::RpcError;
use krill_protocol::size::{self, PolicyParams, ReclaimParams, RestoreAllResult, SetPolicyParams};
use serde_json::Value;

use super::{empty, params, rpc_error, value};
use crate::runtime::{Runtime, TermId};

pub(super) fn call(runtime: &Runtime, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        size::RECLAIM => {
            let ReclaimParams { id } = params(args)?;
            empty(runtime.reclaim_size(TermId(id)))
        }
        size::RESTORE_ALL => {
            let _: Empty = params(args)?;
            value(RestoreAllResult {
                ids: runtime
                    .restore_all_sizes()
                    .into_iter()
                    .map(|id| id.0)
                    .collect(),
            })
        }
        size::POLICY => {
            let PolicyParams { id } = params(args)?;
            value(
                runtime
                    .size_policy(id.map(TermId))
                    .map_err(RpcError::from)?,
            )
        }
        size::SET_POLICY => {
            let SetPolicyParams { id, policy } = params(args)?;
            if id.is_none() && policy.is_none() {
                return Err(rpc_error(-32602, "기본 정책은 비울 수 없습니다"));
            }
            if policy.is_some_and(|policy| !policy.is_valid()) {
                return Err(rpc_error(
                    -32602,
                    format!("복원 시간은 1~{}분이어야 합니다", size::MAX_RESTORE_MINUTES),
                ));
            }
            empty(runtime.set_size_policy(id.map(TermId), policy))
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}
