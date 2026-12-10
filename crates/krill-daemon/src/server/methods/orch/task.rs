use std::path::Path;

use krill_core::git;
use krill_core::orch::{dispatches, fence, repo_rules, runs, tasks};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::rpc::RpcError;
use krill_protocol::{api::Empty, errors, orch as wire};
use serde_json::{Value, json};

use super::{
    Receipt, Server, coordinator_run, invalid, missing, now, read, reject, required_terminal,
};

pub(super) fn run_create(server: &Server, request: &wire::RunCreate) -> Result<Value, RpcError> {
    Receipt::new(wire::RUN_CREATE, &request.key, request)?.mutate(server, |tx| {
        let run = runs::create(tx, request.key.caller.terminal, &request.objective, now())?;
        Ok(json!({"run":run, "next":"Create tasks with krill orchestration task-create."}))
    })
}

pub(super) fn run_current(server: &Server, caller: &wire::Caller) -> Result<Value, RpcError> {
    read(server, |tx| {
        let run = runs::find_by_coordinator(tx, caller.terminal)?;
        let next = if run.is_some() {
            "List tasks with krill orchestration task-list."
        } else {
            "Create a run with krill orchestration run-create."
        };
        Ok(json!({"run":run, "next":next}))
    })
}

pub(super) fn run_list(server: &Server, _: Empty) -> Result<Value, RpcError> {
    read(server, |tx| {
        Ok(json!({"runs":runs::list(tx)?, "next":"Use krill orchestration task-list --run ID."}))
    })
}

pub(super) fn run_contract(
    server: &Server,
    request: &wire::RunContract,
) -> Result<Value, RpcError> {
    Receipt::new(wire::RUN_CONTRACT, &request.key, request)?.mutate(server, |tx| {
        let caller = request.key.caller.terminal;
        guard_fence_change(tx, caller)?;
        let run = coordinator_run(tx, caller, request.run_id)?;
        let contract = runs::edit_contract(tx, run.id, &request.add, &request.remove, now())?;
        let _matches = fence::contract_paths(&contract, &[])?;
        Ok(json!({"contract":contract, "next":"Use krill orchestration task-create to create a fenced task."}))
    })
}

pub(super) fn task_create(server: &Server, request: &wire::TaskCreate) -> Result<Value, RpcError> {
    Receipt::new(wire::TASK_CREATE, &request.key, request)?.mutate(server, |tx| {
        let caller = request.key.caller.terminal;
        if request.kind.is_some() || request.fence.is_some() {
            guard_fence_change(tx, caller)?;
        }
        let run = coordinator_run(tx, caller, request.run_id)?;
        let fence = request.fence.as_ref().filter(|fence| fence.is_active()).map(|fence| {
            let terminal = required_terminal(server, caller)?;
            let cwd = terminal.cwd.ok_or_else(|| missing("terminal working directory", i64::from(caller)))?;
            snapshot(&cwd, fence, &run.contract)
        }).transpose()?;
        let task = tasks::create(tx, &tasks::NewTask {
            run_id: run.id,
            title: request.title.as_deref().unwrap_or_else(|| default_title(&request.spec)),
            spec: &request.spec, deps: &request.deps, kind: request.kind, fence: fence.as_ref(),
        }, now())?;
        Ok(json!({"task":task, "next":"Use krill orchestration task-list --ready to find dispatchable work."}))
    })
}

pub(super) fn guard_fence_change(tx: &Transaction<'_>, caller: u32) -> Result<(), StoreError> {
    if dispatches::current(tx, caller)?.is_some() {
        return Err(reject(
            errors::FENCE_FORBIDDEN,
            "워커는 작업 종류나 계약 울타리를 정하거나 바꿀 수 없습니다",
        ));
    }
    Ok(())
}

pub(super) fn snapshot(
    cwd: &Path,
    requested: &wire::Fence,
    contract: &[String],
) -> Result<wire::FenceSnapshot, StoreError> {
    let root = git::toplevel(cwd).map_err(|error| git_invalid(cwd, &error))?;
    let repo_rules = repo_rules::read(&root)
        .map_err(|error| invalid(format!("{}: {error}", root.join("krill.toml").display())))?;
    let snapshot = repo_rules::snapshot(requested, &repo_rules);
    let _rules = fence::Rules::compile(&snapshot, contract)?;
    Ok(snapshot)
}

pub(super) fn git_invalid(path: &Path, error: &git::GitError) -> StoreError {
    invalid(format!("{}: git: {error}", path.display()))
}

pub(super) fn default_title(spec: &str) -> &str {
    spec.lines()
        .find(|line| !line.trim().is_empty())
        .map_or("Worker task", str::trim)
}

pub(super) fn task_list(server: &Server, request: &wire::TaskList) -> Result<Value, RpcError> {
    read(server, |tx| {
        let run = coordinator_run(tx, request.caller.terminal, request.run_id)?;
        Ok(
            json!({"tasks":tasks::list(tx, run.id, request.ready)?, "next":"Start a ready task with krill orchestration worker-start --task ID."}),
        )
    })
}

pub(super) fn task_update(server: &Server, request: &wire::TaskUpdate) -> Result<Value, RpcError> {
    Receipt::new(wire::TASK_UPDATE, &request.key, request)?.mutate(server, |tx| {
        let terminal = request.key.caller.terminal;
        let status = request.status.as_deref().map(parse_status).transpose()?;
        if status.is_some() && dispatches::current(tx, terminal)?.is_some() {
            return Err(invalid("워커는 작업 상태를 바꿀 수 없습니다"));
        }
        let id = if let Some(id) = request.id {
            let task = tasks::get(tx, id)?.ok_or_else(|| missing("task", id))?;
            let _run = coordinator_run(tx, terminal, Some(task.run_id))?;
            id
        } else {
            if status.is_some() {
                return Err(invalid("status updates require a task identifier"));
            }
            dispatches::current(tx, terminal)?
                .ok_or_else(|| invalid("terminal has no active dispatch"))?
                .task_id
        };
        let task = tasks::update(tx, id, status, request.note.as_deref(), now())?;
        Ok(json!({"task":task,"next":"Review the task list with krill orchestration task-list."}))
    })
}

pub(super) fn task_takeover(
    server: &Server,
    request: &wire::TaskTakeover,
) -> Result<Value, RpcError> {
    Receipt::new(wire::TASK_TAKEOVER, &request.key, request)?.mutate(server, |tx| {
        let caller = request.key.caller.terminal;
        let task = tasks::get(tx, request.task_id)?.ok_or_else(|| missing("task", request.task_id))?;
        let _run = coordinator_run(tx, caller, Some(task.run_id))?;
        let terminal = required_terminal(server, caller)?;
        let agent = terminal.agent.ok_or_else(|| invalid("코디네이터 터미널이 에이전트가 아님"))?;
        let previous = dispatches::latest_worker(tx, task.id)?;
        let workdir = request.workdir.as_deref()
            .or_else(|| previous.as_ref().and_then(|worker| worker.workdir.as_deref()))
            .or(terminal.cwd.as_deref())
            .ok_or_else(|| missing("terminal working directory", i64::from(caller)))?;
        let (base, dirty_paths) = takeover_base(workdir, previous.as_ref())?;
        let placement = dispatches::Placement {
            workdir,
            base_commit: Some(&base),
            env: &request.env,
        };
        let coordinator = dispatches::WorkerIdentity {
            terminal_id: caller,
            holder_pid: terminal.holder_pid,
        };
        let dispatch = dispatches::takeover(tx, task.id, coordinator, agent, &placement, now())?;
        let warnings: Vec<_> = (!dirty_paths.is_empty())
            .then_some("기존 미커밋 변경도 takeover 검사 대상에 포함됩니다.")
            .into_iter()
            .collect();
        Ok(json!({"dispatch":dispatch, "dirty_paths":dirty_paths, "warnings":warnings,
            "next":format!("Report completion with krill orchestration send --type worker_done --dispatch-id {}.", dispatch.id)}))
    })
}

fn takeover_base(
    workdir: &Path,
    previous: Option<&dispatches::Dispatch>,
) -> Result<(String, Vec<String>), StoreError> {
    if let Some(base) = previous.and_then(|worker| worker.base_commit.as_ref()) {
        return Ok((base.clone(), Vec::new()));
    }
    let root = git::toplevel(workdir).map_err(|error| git_invalid(workdir, &error))?;
    let base = git::head(&root).map_err(|error| git_invalid(&root, &error))?;
    let dirty = git::dirty_paths(&root).map_err(|error| git_invalid(&root, &error))?;
    Ok((base, dirty))
}

fn parse_status(status: &str) -> Result<tasks::TaskStatus, StoreError> {
    match status {
        "pending" => Ok(tasks::TaskStatus::Pending),
        "ready" => Ok(tasks::TaskStatus::Ready),
        "dispatched" => Ok(tasks::TaskStatus::Dispatched),
        "failed" => Ok(tasks::TaskStatus::Failed),
        "completed" => Ok(tasks::TaskStatus::Completed),
        "cancelled" => Ok(tasks::TaskStatus::Cancelled),
        _ => Err(invalid("invalid task status")),
    }
}
