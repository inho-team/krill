use std::sync::PoisonError;

use krill_core::receipts::{self, Reservation};
use krill_core::store::StoreError;
use krill_protocol::api::{self, RunParams, RunResult, TermId};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::{RunRequest, Runtime, RuntimeError};

use super::{Server, rpc_error, value};

pub(super) fn require_receipt(server: &Server, params: RunParams) -> Result<Value, RpcError> {
    if params.request_id.is_none() {
        return Err(rpc_error(-32602, errors::INVALID_PARAMS));
    }
    execute(server, params)
}

pub(super) fn execute(server: &Server, mut params: RunParams) -> Result<Value, RpcError> {
    let Some(request_id) = params.request_id.take() else {
        return value(spawn(&server.runtime, params)?);
    };
    let caller = caller(&params);
    let hash = receipts::payload_hash(api::RUN, &value(&params)?);
    // Coordinate duplicate runs without holding the database lock during holder I/O.
    let _running = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let reservation = server
        .store
        .with(|store| receipts::reserve(store, &caller, &request_id, &hash))
        .map_err(|error| store_error(&error))?;
    match reservation {
        Reservation::Replay(result) => {
            let result: Result<RunResult, RpcError> =
                serde_json::from_value(result).map_err(|error| store_error(&error.into()))?;
            value(result?)
        }
        Reservation::Conflict => Err(rpc_error(-32003, errors::REQUEST_CONFLICT)),
        Reservation::Pending => Err(unconfirmed(None)),
        Reservation::New => {
            let result = spawn(&server.runtime, params);
            let terminal = match &result {
                Ok(result) => Some(result.id),
                Err(error) => error
                    .data
                    .as_ref()
                    .and_then(|data| data.get("terminal"))
                    .and_then(Value::as_u64)
                    .and_then(|id| TermId::try_from(id).ok()),
            };
            server
                .store
                .with(|store| {
                    receipts::complete(store, &caller, &request_id, &serde_json::to_value(&result)?)
                })
                .map_err(|error| {
                    crate::runtime::diagnostic(format_args!(
                        "cannot complete run receipt: {error}"
                    ));
                    unconfirmed(terminal)
                })?;
            value(result?)
        }
    }
}

fn unconfirmed(terminal: Option<TermId>) -> RpcError {
    let mut error = RpcError::with_next(-32003, errors::REQUEST_UNCONFIRMED, "krill terminal list");
    if let (Some(terminal), Some(data)) =
        (terminal, error.data.as_mut().and_then(Value::as_object_mut))
    {
        drop(data.insert("terminal".into(), Value::from(terminal)));
        drop(data.insert(
            "next".into(),
            Value::from(format!("krill terminal show --terminal {terminal}")),
        ));
    }
    error
}

fn store_error(error: &StoreError) -> RpcError {
    rpc_error(-32003, error.to_string())
}

fn caller(params: &RunParams) -> String {
    params
        .env
        .iter()
        .rev()
        .find(|(name, _)| name == "KRILL_TERMINAL_ID")
        .and_then(|(_, value)| value.parse::<TermId>().ok())
        .map_or_else(|| "cli".into(), |id| id.to_string())
}

fn spawn(runtime: &Runtime, params: RunParams) -> Result<RunResult, RpcError> {
    let id = runtime
        .spawn(RunRequest {
            argv: params.argv,
            cwd: params.cwd,
            env: params.env,
            label: params.label,
            agent: params.agent,
            cols: params.cols,
            rows: params.rows,
        })
        .map_err(|error| match error {
            RuntimeError::SpawnUnconfirmed(id) => unconfirmed(Some(id.0)),
            other => RpcError::from(other),
        })?;
    Ok(RunResult { id: id.0 })
}
