//! Agent CLI update methods.

use krill_protocol::agent_update::{
    self, CheckParams, MANUAL_UPDATE, NOT_INSTALLED, RunParams, UPDATE_RUNNING,
};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{params, rpc_error, value};
use crate::agent_update::{AgentUpdates, RunError};

pub(super) fn call(updates: &AgentUpdates, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        agent_update::CHECK => {
            let CheckParams { path } = params(args)?;
            value(updates.check(path.as_deref()))
        }
        agent_update::RUN => {
            let RunParams { agent, path } = params(args)?;
            match updates.run(agent, path) {
                Ok(started) => value(started),
                Err(RunError::NotInstalled) => Err(rpc_error(-32003, NOT_INSTALLED)),
                Err(RunError::Manual(command)) => {
                    Err(RpcError::with_next(-32003, MANUAL_UPDATE, &command))
                }
                Err(RunError::Running) => Err(rpc_error(-32003, UPDATE_RUNNING)),
                Err(RunError::Unavailable(reason)) => Err(rpc_error(-32003, reason)),
            }
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}
