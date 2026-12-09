//! Sleep prevention methods.

use krill_protocol::api::Empty;
use krill_protocol::power::{self, SetModeParams};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{params, rpc_error, value};
use crate::runtime::Runtime;

pub(super) fn call(runtime: &Runtime, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        power::STATUS => {
            let _: Empty = params(args)?;
            value(runtime.power_status())
        }
        power::SET_MODE => {
            let SetModeParams { mode } = params(args)?;
            value(runtime.set_power_mode(mode))
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}
