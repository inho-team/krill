use std::collections::HashSet;
use std::iter::once;
use std::path::{Path, PathBuf};
use std::sync::PoisonError;
use std::time::Duration;

use krill_core::git;
use krill_core::orch::{dispatches, fence, preamble, runs, tasks};
use krill_core::receipts::{self, Reservation};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::api::TermReadParams;
use krill_protocol::rpc::RpcError;
use krill_protocol::{errors, orch as wire};
use serde_json::{Value, json};

use crate::platform::TERMINATE_SIGNAL;
use crate::runtime::{RunRequest, RuntimeError, TermId, TermInfo, TermState};

use super::{
    Receipt, Server, confirmed_exit, coordinator_run, generation, invalid, missing, now,
    read as query, receipt_id, reconcile, reconcile_exit, reject, required_dispatch,
    required_terminal, store_error, task, write,
};

const SKIPPED_PATH_LIMIT: usize = 20;

pub(super) fn prepare(server: &Server, request: &wire::WorkerPrepare) -> Result<Value, RpcError> {
    let receipt = Receipt::new(wire::WORKER_PREPARE, &request.key, request)?;
    receipt.mutate(server, |tx| {
        let caller = request.key.caller.terminal;
        if request.kind.is_some() || request.fence.is_some() {
            task::guard_fence_change(tx, caller)?;
        }
        let terminal = required_terminal(server, caller)?;
        let cwd = terminal
            .cwd
            .ok_or_else(|| missing("terminal working directory", i64::from(caller)))?;
        let task = choose_task(tx, request, &cwd)?;
        let snapshot = task.fence.as_ref().filter(|rules| rules.fence.is_active());
        let fenced = snapshot.is_some();
        let contract = if fenced {
            runs::contract(tx, task.run_id)?
        } else {
            Vec::new()
        };
        let launch = prepare_placement(&request.placement, &cwd, fenced, &contract)?;
        let spec = request.spec.as_deref().unwrap_or(&task.spec);
        let dispatch = dispatches::create(
            tx,
            &dispatches::NewDispatch {
                task_id: task.id,
                agent: request.agent,
                retry_of: request.retry_of,
                keep_open: request.keep_open,
                spec,
                kind: request.kind,
                slot: request.slot.as_deref(),
                slot_index: request.slot_index,
                promote: request.promote,
                promote_allowed: request.promote_allowed,
                mode: dispatches::Mode::Worker,
            },
            now(),
        )?;
        let preamble = render_preamble(task.id, dispatch.id, spec, snapshot, &contract);
        let _dispatch = dispatches::set_preamble(tx, dispatch.id, &preamble, now())?;
        Ok(serde_json::to_value(wire::PreparedWorker {
            dispatch_id: dispatch.id,
            task_id: task.id,
            run_id: task.run_id,
            preamble,
            cwd,
            worktree: terminal.worktree,
            base_commit: launch.base_commit,
            skipped_uncommitted: launch.skipped_uncommitted,
            skipped_total: launch.skipped_total,
            fenced,
        })?)
    })
}

fn render_preamble(
    task_id: i64,
    dispatch_id: i64,
    spec: &str,
    snapshot: Option<&wire::FenceSnapshot>,
    contract: &[String],
) -> String {
    let deny = snapshot.map_or_else(Vec::new, |snapshot| {
        let mut seen = HashSet::new();
        contract
            .iter()
            .chain(&snapshot.protected)
            .chain(&snapshot.fence.deny)
            .map(String::as_str)
            .chain(once("krill.toml"))
            .filter(|path| seen.insert(*path))
            .map(str::to_owned)
            .collect()
    });
    preamble::worker_preamble(&preamble::DispatchPreamble {
        task_id: &task_id.to_string(),
        dispatch_id: &dispatch_id.to_string(),
        task: spec,
        contract: snapshot.map(|snapshot| preamble::ContractText {
            allow: &snapshot.fence.allow,
            deny: &deny,
            done_cmds: &snapshot.fence.done_cmds,
        }),
    })
}

#[derive(Default)]
struct PreparedPlacement {
    base_commit: Option<String>,
    skipped_uncommitted: Vec<PathBuf>,
    skipped_total: u32,
}

fn prepare_placement(
    placement: &str,
    cwd: &Path,
    fenced: bool,
    contract: &[String],
) -> Result<PreparedPlacement, StoreError> {
    if !fenced {
        return Ok(PreparedPlacement::default());
    }
    if placement == "current" {
        return Err(fence_requires_worktree());
    }
    if placement != "new" {
        return Ok(PreparedPlacement::default());
    }
    let root = git::toplevel(cwd).map_err(|error| task::git_invalid(cwd, &error))?;
    let head = git::head(&root).map_err(|error| task::git_invalid(&root, &error))?;
    let dirty = git::dirty_paths(&root).map_err(|error| task::git_invalid(&root, &error))?;
    let conflicts = fence::contract_paths(contract, &dirty)?;
    if !conflicts.is_empty() {
        return Err(reject(
            errors::CONTRACT_DIRTY,
            format!(
                "커밋하지 않은 계약 파일이 있습니다\n{}",
                conflicts.join("\n")
            ),
        ));
    }
    Ok(PreparedPlacement {
        base_commit: Some(head),
        skipped_total: u32::try_from(dirty.len()).unwrap_or(u32::MAX),
        skipped_uncommitted: dirty
            .into_iter()
            .take(SKIPPED_PATH_LIMIT)
            .map(PathBuf::from)
            .collect(),
    })
}

fn fence_requires_worktree() -> StoreError {
    reject(
        errors::FENCE_REQUIRES_WORKTREE,
        "울타리가 설정된 작업은 코디네이터와 다른 워크트리에서 시작해야 합니다",
    )
}

fn choose_task(
    tx: &Transaction<'_>,
    request: &wire::WorkerPrepare,
    cwd: &Path,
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
    let fence = request
        .fence
        .as_ref()
        .filter(|fence| fence.is_active())
        .map(|fence| task::snapshot(cwd, fence, &run.contract))
        .transpose()?;
    tasks::create(
        tx,
        &tasks::NewTask {
            run_id: run.id,
            title: task::default_title(spec),
            spec,
            deps: &[],
            kind: request.kind,
            fence: fence.as_ref(),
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
    let prepared = match write(server, |tx| reserve_spawn(tx, &receipt, &request))? {
        Ok(prepared) => prepared,
        Err(replay) => return decode_spawn(replay),
    };
    let dispatch_id = request.dispatch_id;
    let run = request.run;
    let base_commit = match spawn_base(&prepared, &run.cwd) {
        Ok(base) => base,
        Err(error) => return fail_spawn(server, &receipt, dispatch_id, store_error(error)),
    };
    let placement = dispatches::Placement {
        workdir: &run.cwd,
        base_commit: base_commit.as_deref(),
        env: &run.env,
    };
    let terminal = server.runtime.spawn(RunRequest {
        argv: run.argv,
        cwd: run.cwd.clone(),
        env: run.env.clone(),
        label: run.label,
        agent: run.agent,
        cols: run.cols,
        rows: run.rows,
    });
    let result = match terminal {
        Ok(id) => {
            let info = server.runtime.terminal(id)?;
            let stored = write(server, |tx| {
                let dispatch = dispatches::bind_worker(
                    tx,
                    dispatch_id,
                    dispatches::WorkerIdentity {
                        terminal_id: id.0,
                        holder_pid: info.holder_pid,
                    },
                    info.worktree,
                    &placement,
                    now(),
                )?;
                let result = Ok(spawn_result(&dispatch, &info, &prepared, &run.cwd));
                let stored = serde_json::to_value::<Result<Value, RpcError>>(result)?;
                receipt.complete(tx, &stored)?;
                Ok(stored)
            })?;
            if let Ok(current) = server.runtime.terminal(id) {
                reconcile_exit(server, &current);
            }
            stored
        }
        Err(error @ RuntimeError::SpawnUnconfirmed(_)) => return Err(error.into()),
        Err(error) => return fail_spawn(server, &receipt, dispatch_id, error.into()),
    };
    decode_spawn(result)
}

fn spawn_base(
    prepared: &wire::PreparedWorker,
    workdir: &Path,
) -> Result<Option<String>, StoreError> {
    if !prepared.fenced {
        return Ok(git::head(workdir).ok());
    }
    let canonical = |path: &Path| {
        path.canonicalize()
            .map_err(|error| invalid(format!("{}: {error}", path.display())))
    };
    let workdir = canonical(workdir)?;
    if workdir == canonical(&prepared.cwd)? {
        return Err(fence_requires_worktree());
    }
    let root = git::toplevel(&workdir).map_err(|error| task::git_invalid(&workdir, &error))?;
    if git::toplevel(&prepared.cwd)
        .as_ref()
        .is_ok_and(|cwd_root| cwd_root == &root)
    {
        return Err(fence_requires_worktree());
    }
    if let Some(base) = &prepared.base_commit {
        return Ok(Some(base.clone()));
    }
    let base = git::head(&root).map_err(|error| task::git_invalid(&root, &error))?;
    Ok(Some(base))
}

fn spawn_result(
    dispatch: &dispatches::Dispatch,
    terminal: &TermInfo,
    prepared: &wire::PreparedWorker,
    cwd: &Path,
) -> Value {
    let mut result = json!({
        "dispatch_id":dispatch.id,"task_id":dispatch.task_id,"run_id":dispatch.run_id,
        "terminal":terminal.id.0,"holder_pid":terminal.holder_pid,"cwd":cwd,"worktree":terminal.worktree,
        "next":"End your turn while the worker runs, or use krill orchestration check --wait."
    });
    if prepared.skipped_total != 0
        && let Some(fields) = result.as_object_mut()
    {
        let _paths = fields.insert(
            "skipped_uncommitted".into(),
            json!(prepared.skipped_uncommitted),
        );
        let _total = fields.insert("skipped_total".into(), json!(prepared.skipped_total));
    }
    result
}

fn fail_spawn(
    server: &Server,
    receipt: &Receipt,
    dispatch: i64,
    error: RpcError,
) -> Result<Value, RpcError> {
    let policy = server.verifier.settings().policy();
    let stored = write(server, |tx| {
        let reason = error
            .data
            .as_ref()
            .and_then(|data| data.get("detail"))
            .and_then(Value::as_str)
            .unwrap_or(&error.message);
        let _dispatch = dispatches::fail_start(tx, dispatch, reason, &policy, now())?;
        let stored = serde_json::to_value(Result::<Value, _>::Err(error))?;
        receipt.complete(tx, &stored)?;
        Ok(stored)
    })?;
    decode_spawn(stored)
}

fn reserve_spawn(
    tx: &Transaction<'_>,
    receipt: &Receipt,
    request: &wire::WorkerSpawn,
) -> Result<Result<wire::PreparedWorker, Value>, StoreError> {
    if let Some(result) = Receipt::existing(receipt.reserve(tx)?)? {
        return Ok(Err(result));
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
    Ok(Ok(prepared))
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
            .and_then(|id| server.runtime.terminal(TermId(id)).ok());
        let liveness = worker_liveness(&dispatch, terminal.as_ref());
        let terminal = terminal.map(super::super::term_info);
        Ok(
            json!({"dispatch":dispatch,"terminal":terminal,"liveness":liveness,"checks":checks,"queued":queued,
                "bounce_count":dispatch.bounce_count,"next":"Use krill orchestration worker-read --id to read its output."}),
        )
    })
}

fn worker_liveness(dispatch: &dispatches::Dispatch, terminal: Option<&TermInfo>) -> &'static str {
    let Some(info) = terminal.filter(|info| dispatch.holder_pid == Some(info.holder_pid)) else {
        return "unknown";
    };
    if confirmed_exit(info.state) {
        "exited"
    } else if info.state == TermState::Running {
        "running"
    } else {
        "unknown"
    }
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
    let launch = server
        .receipted_runs
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    let dispatch = write(server, |tx| {
        if let Some(result) = Receipt::existing(receipt.reserve(tx)?)? {
            return Ok(Err(result));
        }
        let dispatch = required_dispatch(tx, request.id)?;
        let _run = coordinator_run(tx, request.key.caller.terminal, Some(dispatch.run_id))?;
        if !matches!(dispatch.status.as_str(), "dispatched" | "verifying")
            || dispatch.terminal_id.is_none()
        {
            return Err(invalid("dispatch is not active"));
        }
        Ok(Ok(dispatch))
    })?;
    drop(launch);
    let dispatch = match dispatch {
        Ok(dispatch) => dispatch,
        Err(replay) => return decode_spawn(replay),
    };
    let outcome = if dispatch.mode == dispatches::Mode::Worker {
        stop_worker(server, &dispatch)
    } else {
        Ok(())
    };
    let policy = server.verifier.settings().policy();
    let stored = write(server, |tx| {
        let result = match outcome {
            Ok(()) => {
                let stopped = if dispatch.mode == dispatches::Mode::Worker {
                    required_dispatch(tx, request.id)?
                } else {
                    dispatches::stop(tx, request.id, &policy, now())?
                };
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

fn stop_worker(server: &Server, dispatch: &dispatches::Dispatch) -> Result<(), RpcError> {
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
    if info.state == TermState::Running {
        let current_generation = generation(server);
        write(server, |tx| {
            dispatches::request_stop(tx, dispatch.id, current_generation)
        })?;
        if let Err(error) = server.runtime.signal(terminal, TERMINATE_SIGNAL) {
            diagnostic_stop(dispatch.id, &error);
        }
    }
    let exit = server
        .runtime
        .wait_terminal(terminal, Duration::from_secs(3), |info| {
            confirmed_exit(info.state)
        })?;
    let Some(exit) = exit else {
        return Err(RpcError::with_next(
            -32003,
            errors::REQUEST_UNCONFIRMED,
            &format!("krill orchestration worker-show --dispatch {}", dispatch.id),
        ));
    };
    reconcile(server, &exit)
}

fn diagnostic_stop(dispatch: i64, error: &RuntimeError) {
    crate::runtime::diagnostic(format_args!(
        "worker {dispatch} stop was not confirmed: {error}"
    ));
}
