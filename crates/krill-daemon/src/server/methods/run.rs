use std::sync::PoisonError;

use krill_core::receipts::{self, Reservation};
use krill_core::store::{StoreError, kv};
use krill_protocol::api::{self, IdempotentRunParams, RunParams, RunResult, TermId};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::runtime::{RunRequest, Runtime, RuntimeError, TermState};

use super::{Server, rpc_error, value};

pub(super) fn require_receipt(
    server: &Server,
    params: IdempotentRunParams,
) -> Result<Value, RpcError> {
    if params.run.request_id.is_none() {
        return Err(rpc_error(-32602, errors::INVALID_PARAMS));
    }
    execute_run(server, params.run, params.reconcile_registration)
}

pub(super) fn execute(server: &Server, params: RunParams) -> Result<Value, RpcError> {
    execute_run(server, params, false)
}

fn execute_run(
    server: &Server,
    mut params: RunParams,
    reconcile_registration: bool,
) -> Result<Value, RpcError> {
    let Some(request_id) = params.request_id.take() else {
        return value(spawn(&server.runtime, params, |_| Ok(()))?);
    };
    let caller = caller(&params);
    let hash = receipts::payload_hash(api::RUN, &value(&params)?);
    // Coordinate duplicate runs without holding the database lock during holder I/O.
    let _running = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let allocated_key = format!("run-allocated:{caller}:{request_id}");
    let reservation = server
        .store
        .with(|store| receipts::reserve(store, &caller, &request_id, &hash))
        .map_err(|error| store_error(&error))?;
    let result = match reservation {
        Reservation::Replay(result) => {
            let result: Result<RunResult, RpcError> =
                serde_json::from_value(result).map_err(|error| store_error(&error.into()))?;
            return if reconcile_registration {
                value(reconcile(&server.runtime, result)?)
            } else {
                value(result?)
            };
        }
        Reservation::Conflict => return Err(rpc_error(-32003, errors::REQUEST_CONFLICT)),
        Reservation::Pending if !reconcile_registration => return Err(unconfirmed(None)),
        Reservation::Pending => {
            let id = server
                .store
                .with(|store| store.tx(|tx| kv::get(tx, &allocated_key)))
                .map_err(|error| store_error(&error))?
                .and_then(|stored| stored.parse().ok());
            Ok(reconcile(&server.runtime, Err(unconfirmed(id)))?)
        }
        Reservation::New => spawn(&server.runtime, params, |id| {
            if !reconcile_registration {
                return Ok(());
            }
            server.runtime.persist_terminal_registration()?;
            server
                .store
                .with(|store| store.write(|tx| kv::set(tx, &allocated_key, &id.0.to_string())))
                .map_err(|error| std::io::Error::other(error).into())
        }),
    };
    let terminal = terminal_id(&result);
    server
        .store
        .with(|store| {
            store.write(|tx| {
                receipts::complete_in(tx, &caller, &request_id, &serde_json::to_value(&result)?)?;
                if reconcile_registration {
                    kv::remove(tx, &allocated_key)?;
                }
                Ok(())
            })
        })
        .map_err(|error| {
            crate::runtime::diagnostic(format_args!("cannot complete run receipt: {error}"));
            unconfirmed(terminal)
        })?;
    value(result?)
}

fn terminal_id(result: &Result<RunResult, RpcError>) -> Option<TermId> {
    match result {
        Ok(result) => Some(result.id),
        Err(error) => error
            .data
            .as_ref()
            .and_then(|data| data.get("terminal"))
            .and_then(Value::as_u64)
            .and_then(|id| TermId::try_from(id).ok()),
    }
}

fn reconcile(
    runtime: &Runtime,
    result: Result<RunResult, RpcError>,
) -> Result<RunResult, RpcError> {
    if let Err(error) = &result
        && error.message == errors::REQUEST_UNCONFIRMED
        && let Some(id) = terminal_id(&result)
        && let Ok(term) = runtime.terminal(crate::runtime::TermId(id))
        && (term.state == TermState::Running
            || matches!(term.state, TermState::Exited(_)) && term.pid != 0)
    {
        return Ok(RunResult { id });
    }
    result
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

fn spawn(
    runtime: &Runtime,
    params: RunParams,
    before_send: impl FnOnce(crate::runtime::TermId) -> Result<(), RuntimeError>,
) -> Result<RunResult, RpcError> {
    let id = runtime
        .spawn_with_id(
            RunRequest {
                argv: params.argv,
                cwd: params.cwd,
                env: params.env,
                label: params.label,
                agent: params.agent,
                cols: params.cols,
                rows: params.rows,
            },
            before_send,
        )
        .map_err(|error| match error {
            RuntimeError::SpawnUnconfirmed(id) => unconfirmed(Some(id.0)),
            other => RpcError::from(other),
        })?;
    Ok(RunResult { id: id.0 })
}
