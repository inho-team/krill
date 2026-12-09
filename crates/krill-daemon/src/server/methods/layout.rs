use krill_protocol::api::STALE_REV;
use krill_protocol::layout::{Layout, LayoutSetParams};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::Runtime;

use super::{rpc_error, value};

pub(super) fn get(runtime: &Runtime) -> Result<Value, RpcError> {
    let layout = runtime
        .store
        .with(|store| store.layout())
        .map_err(|error| rpc_error(-32003, error.to_string()))?;
    value(layout)
}

pub(super) fn set(runtime: &Runtime, params: LayoutSetParams) -> Result<Value, RpcError> {
    let layout = Layout {
        rev: params.expect_rev.saturating_add(1),
        spaces: params.spaces,
    };
    layout
        .validate()
        .map_err(|error| rpc_error(-32602, error.to_string()))?;
    let result = runtime
        .store
        .with(|store| {
            let result = store.set_layout(params.expect_rev, &layout.spaces)?;
            if let Ok(saved) = &result {
                runtime.layout_changed(saved.rev);
            }
            Ok(result)
        })
        .map_err(|error| rpc_error(-32003, error.to_string()))?;
    match result {
        Ok(saved) => value(saved),
        Err(rev) => Err(RpcError {
            code: STALE_REV,
            message: "stale_rev".into(),
            data: Some(serde_json::json!({"rev": rev})),
        }),
    }
}
