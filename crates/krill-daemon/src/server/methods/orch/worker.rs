use std::sync::PoisonError;

use krill_core::orch::{dispatches, preamble, runs, tasks};
use krill_core::receipts::{self, Reservation};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::api::TermReadParams;
use krill_protocol::rpc::RpcError;
use krill_protocol::{errors, orch as wire};
use serde_json::{Value, json};

use crate::platform::TERMINATE_SIGNAL;
use crate::runtime::{RunRequest, RuntimeError, TermId};

use super::{
    Receipt, Server, coordinator_run, invalid, missing, now, read as query, receipt_id, reject,
    required_dispatch, store_error, task, write,
};

pub(super) fn prepare(server: &Server, request: &wire::WorkerPrepare) -> Result<Value, RpcError> {
    let receipt = Receipt::new(wire::WORKER_PREPARE, &request.key, request)?;
    receipt.mutate(server, |tx| {
        let caller = request.key.caller.terminal;
        let terminal = server
            .runtime
            .terminal(TermId(caller))
            .map_err(|_| missing("terminal", i64::from(caller)))?;
        let cwd = terminal
            .cwd
            .ok_or_else(|| missing("terminal working directory", i64::from(caller)))?;
        let task = choose_task(tx, request)?;
        let spec = request.spec.as_deref().unwrap_or(&task.spec);
        let dispatch = dispatches::create(
            tx,
            &dispatches::NewDispatch {
                task_id: task.id,
                agent: request.agent,
                retry_of: request.retry_of,
                keep_open: request.keep_open,
                spec,
                kind: None,
                slot: None,
                slot_index: None,
                promote: false,
                promote_allowed: request.promote_allowed,
                mode: dispatches::Mode::Worker,
            },
            now(),
        )?;
        let preamble = preamble::worker_preamble(&preamble::DispatchPreamble {
            task_id: &task.id.to_string(),
            dispatch_id: &dispatch.id.to_string(),
            task: spec,
        });
        let _dispatch = dispatches::set_preamble(tx, dispatch.id, &preamble, now())?;
        Ok(serde_json::to_value(wire::PreparedWorker {
            dispatch_id: dispatch.id,
            task_id: task.id,
            run_id: task.run_id,
            preamble,
            cwd,
            worktree: terminal.worktree,
            base_commit: None,
            skipped_uncommitted: Vec::new(),
            skipped_total: 0,
            fenced: false,
        })?)
    })
}

fn choose_task(
    tx: &Transaction<'_>,
    request: &wire::WorkerPrepare,
) -> Result<tasks::Task, StoreError> {
    let terminal = request.key.caller.terminal;
    let retry_task = request
        .retry_of
        .map(|id| required_dispatch(tx, id))
        .transpose()?
        .map(|d| d.task_id);
    if let Some(id) = request.task_id.or(retry_task) {
        let task = tasks::get(tx, id)?.ok_or_else(|| missing("task", id))?;
        if request.run_id.is_some_and(|run| run != task.run_id) {
            return Err(invalid("task does not belong to the supplied run"));
        }
        let _run = coordinator_run(tx, terminal, Some(task.run_id))?;
        return Ok(task);
    }
    let spec = request
        .spec
        .as_deref()
        .ok_or_else(|| invalid("supply --task, --retry-of or --spec"))?;
    let run = if request.run_id.is_some() {
        coordinator_run(tx, terminal, request.run_id)?
    } else if let Some(run) = runs::find_by_coordinator(tx, terminal)? {
        run
    } else {
        runs::create(tx, terminal, task::default_title(spec), now())?
    };
    tasks::create(
        tx,
        &tasks::NewTask {
            run_id: run.id,
            title: task::default_title(spec),
            spec,
            deps: &[],
            kind: None,
            fence: None,
        },
        now(),
    )
}

pub(super) fn spawn(server: &Server, request: wire::WorkerSpawn) -> Result<Value, RpcError> {
    let receipt = Receipt::new(wire::WORKER_SPAWN, &request.key, &request)?;
    let _launch = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if let Some(result) = write(server, |tx| reserve_spawn(tx, &receipt, &request))? {
        return decode_spawn(result);
    }
    let dispatch_id = request.dispatch_id;
    let run = request.run;
    let terminal = server.runtime.spawn(RunRequest {
        argv: run.argv,
        cwd: run.cwd.clone(),
        env: run.env,
        label: run.label,
        agent: run.agent,
        cols: run.cols,
        rows: run.rows,
    });
    let result = match terminal {
        Ok(id) => {
            let info = server.runtime.terminal(id)?;
            write(server, |tx| {
                let dispatch = dispatches::bind_worker(
                    tx,
                    dispatch_id,
                    dispatches::WorkerIdentity {
                        terminal_id: id.0,
                        holder_pid: info.holder_pid,
                    },
                    info.worktree,
                    &dispatches::Placement::default(),
                    now(),
                )?;
                let result = Ok(
                    json!({"dispatch_id":dispatch.id,"task_id":dispatch.task_id,"run_id":dispatch.run_id,
                    "terminal":id.0,"holder_pid":info.holder_pid,"cwd":run.cwd,"worktree":info.worktree,
                    "next":"End your turn while the worker runs, or use krill orchestration check --wait."}),
                );
                let stored = serde_json::to_value::<Result<Value, RpcError>>(result)?;
                receipt.complete(tx, &stored)?;
                Ok(stored)
            })?
        }
        Err(error @ RuntimeError::SpawnUnconfirmed(_)) => return Err(error.into()),
        Err(error) => write(server, |tx| {
            let _dispatch = dispatches::fail_start(
                tx,
                dispatch_id,
                &error.to_string(),
                &dispatches::Policy::default(),
                now(),
            )?;
            let stored = serde_json::to_value(Result::<Value, _>::Err(RpcError::from(error)))?;
            receipt.complete(tx, &stored)?;
            Ok(stored)
        })?,
    };
    decode_spawn(result)
}

fn reserve_spawn(
    tx: &Transaction<'_>,
    receipt: &Receipt,
    request: &wire::WorkerSpawn,
) -> Result<Option<Value>, StoreError> {
    if let Some(result) = Receipt::existing(receipt.reserve(tx)?)? {
        return Ok(Some(result));
    }
    let prepare_id = receipt_id(wire::WORKER_PREPARE, &request.key.request_id);
    let Some(Reservation::Replay(stored)) = receipts::lookup(tx, &receipt.caller, &prepare_id)?
    else {
        return Err(invalid(
            "worker_spawn requires a matching worker_prepare request",
        ));
    };
    let prepared: wire::PreparedWorker = serde_json::from_value(stored)?;
    let dispatch = required_dispatch(tx, request.dispatch_id)?;
    if prepared.dispatch_id != dispatch.id
        || dispatch.status != "pending"
        || request.run.agent != Some(dispatch.agent)
        || request.run.argv.last() != Some(&dispatch.preamble)
    {
        return Err(invalid(
            "worker launch does not match the prepared dispatch",
        ));
    }
    Ok(None)
}

fn decode_spawn(result: Value) -> Result<Value, RpcError> {
    serde_json::from_value::<Result<Value, RpcError>>(result)
        .map_err(|err| store_error(err.into()))?
}

pub(super) fn show(server: &Server, request: &wire::WorkerId) -> Result<Value, RpcError> {
    query(server, |tx| {
        let dispatch = required_dispatch(tx, request.id)?;
        let checks = dispatches::checks(tx, dispatch.id)?;
        let queued = dispatches::queued_checks(tx)?;
        let terminal = dispatch
            .terminal_id
            .and_then(|id| server.runtime.terminal(TermId(id)).ok())
            .map(super::super::term_info);
        Ok(
            json!({"dispatch":dispatch,"terminal":terminal,"checks":checks,"queued":queued,
                "bounce_count":dispatch.bounce_count,"next":"Use krill orchestration worker-read --id to read its output."}),
        )
    })
}

pub(super) fn read(server: &Server, request: &wire::WorkerRead) -> Result<Value, RpcError> {
    let id = query(server, |tx| {
        required_dispatch(tx, request.id)?
            .terminal_id
            .ok_or_else(|| invalid("dispatch has no terminal"))
    })?;
    let mut result = super::super::terminal::read(
        &server.runtime,
        TermReadParams {
            id,
            cursor: request.cursor,
            limit: request.limit,
        },
    )?;
    if let Some(object) = result.as_object_mut() {
        let _previous = object.insert(
            "next".into(),
            json!("Omit --cursor for a fresh screen view, or pass next_cursor to read the text stream."),
        );
    }
    Ok(result)
}

pub(super) fn stop(server: &Server, request: &wire::WorkerStop) -> Result<Value, RpcError> {
    let receipt = Receipt::new(wire::WORKER_STOP, &request.key, request)?;
    let _launch = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let dispatch = write(server, |tx| {
        if let Some(result) = Receipt::existing(receipt.reserve(tx)?)? {
            return Ok(Err(result));
        }
        let dispatch = required_dispatch(tx, request.id)?;
        let _run = coordinator_run(tx, request.key.caller.terminal, Some(dispatch.run_id))?;
        if dispatch.status != "dispatched" || dispatch.terminal_id.is_none() {
            return Err(invalid("dispatch is not active"));
        }
        Ok(Ok(dispatch))
    })?;
    let dispatch = match dispatch {
        Ok(dispatch) => dispatch,
        Err(replay) => return decode_spawn(replay),
    };
    let outcome = signal(server, &dispatch);
    let stored = write(server, |tx| {
        let result = match outcome {
            Ok(()) => {
                let stopped =
                    dispatches::stop(tx, request.id, &dispatches::Policy::default(), now())?;
                Ok(
                    json!({"dispatch":stopped,"next":"Read its final output with krill orchestration worker-read."}),
                )
            }
            Err(error) => Err(error),
        };
        let stored = serde_json::to_value(result)?;
        receipt.complete(tx, &stored)?;
        Ok(stored)
    })?;
    decode_spawn(stored)
}

fn signal(server: &Server, dispatch: &dispatches::Dispatch) -> Result<(), RpcError> {
    let terminal = TermId(
        dispatch
            .terminal_id
            .ok_or_else(|| store_error(invalid("dispatch has no terminal")))?,
    );
    let info = server.runtime.terminal(terminal)?;
    if dispatch.holder_pid != Some(info.holder_pid) {
        return Err(store_error(reject(
            errors::WORKER_IDENTITY_CHANGED,
            "worker holder changed",
        )));
    }
    if !matches!(info.state, crate::runtime::TermState::Exited(_)) {
        server.runtime.signal(terminal, TERMINATE_SIGNAL)?;
    }
    Ok(())
}
