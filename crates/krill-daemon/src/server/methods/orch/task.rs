use krill_core::orch::{dispatches, runs, tasks};
use krill_protocol::rpc::RpcError;
use krill_protocol::{api::Empty, orch as wire};
use serde_json::{Value, json};

use super::{Receipt, Server, coordinator_run, invalid, missing, now, read};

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

pub(super) fn task_create(server: &Server, request: &wire::TaskCreate) -> Result<Value, RpcError> {
    Receipt::new(wire::TASK_CREATE, &request.key, request)?.mutate(server, |tx| {
        let run = coordinator_run(tx, request.key.caller.terminal, request.run_id)?;
        let task = tasks::create(tx, &tasks::NewTask {
            run_id: run.id,
            title: request.title.as_deref().unwrap_or_else(|| default_title(&request.spec)),
            spec: &request.spec, deps: &request.deps, kind: None, fence: None,
        }, now())?;
        Ok(json!({"task":task, "next":"Use krill orchestration task-list --ready to find dispatchable work."}))
    })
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

fn parse_status(status: &str) -> Result<tasks::TaskStatus, krill_core::store::StoreError> {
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
