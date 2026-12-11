use std::path::PathBuf;
use std::time::Duration;

use clap::Args;
use krill_protocol::worktree::{
    RepoSelector, SetupMode, WorktreeCreateParams, WorktreeCreateResult,
};
use krill_protocol::{api, errors, orch as wire};
use serde::Deserialize;
use serde_json::Value;

use super::{FenceArgs, Session, read_text, task_kind};
use crate::agents::{
    Agent, config,
    slots::{self, OnRepeat, OrchConfig, Resolved},
};
use crate::commands::{Error, RPC_TIMEOUT, agent, run};

#[derive(Args)]
pub(super) struct Start {
    #[arg(long, value_enum)]
    agent: Option<Agent>,
    #[arg(long)]
    task: Option<i64>,
    #[arg(long = "run")]
    run_id: Option<i64>,
    #[arg(long)]
    retry_of: Option<i64>,
    #[arg(long, conflicts_with = "spec_file")]
    spec: Option<String>,
    #[arg(long)]
    spec_file: Option<PathBuf>,
    #[arg(long)]
    keep_open: bool,
    #[arg(long, default_value = "current")]
    worktree: String,
    #[arg(long)]
    model: Option<String>,
    #[arg(long, value_parser = task_kind)]
    kind: Option<wire::TaskKind>,
    #[arg(long)]
    slot: Option<String>,
    #[arg(long, allow_hyphen_values = true, value_name = "ARG")]
    slot_arg: Vec<String>,
    #[arg(long, requires = "retry_of")]
    promote: bool,
    #[command(flatten)]
    fence: FenceArgs,
    #[command(flatten)]
    arguments: agent::AgentArgs,
}

pub(super) fn start(session: &Session, args: Start) -> Result<Value, Error> {
    let key = session.key()?;
    let mut config = config::load(&session.options.paths)?;
    let orch = config.orch.take().unwrap_or_default();
    let (request, mut resolved) = prepare_request(session, &key, args, &orch, &mut config)?;
    let prepared: wire::PreparedWorker =
        session.retry(wire::WORKER_PREPARE, &request, RPC_TIMEOUT)?;
    if session.replay_only {
        return replay_spawn(session, &key);
    }
    let placement = placement(session, &key, &request.placement, &prepared)?;
    resolved.argv.extend(["--".into(), prepared.preamble]);
    let run = run::prepare(
        &session.options,
        run::Run::for_agent(Some(placement), resolved.agent, resolved.argv),
        None,
    )?;
    session.mutation_with_timeout(
        wire::WORKER_SPAWN,
        &wire::WorkerSpawn {
            key: key.clone(),
            dispatch_id: prepared.dispatch_id,
            run,
        },
        &key,
        Duration::from_secs(30),
    )
}

fn replay_spawn(session: &Session, key: &wire::RequestKey) -> Result<Value, Error> {
    let result: Value = session.read(wire::REQUEST_SHOW, key, RPC_TIMEOUT)?;
    let spawn = result
        .get("worker_spawn")
        .ok_or_else(|| Error::failure("워커 시작 영수증 응답이 비어 있습니다."))?;
    let kind = match spawn.get("status").and_then(Value::as_str) {
        Some("completed") => {
            let stored = serde_json::from_value::<Result<Value, krill_protocol::rpc::RpcError>>(
                spawn.get("result").cloned().unwrap_or(Value::Null),
            )
            .map_err(|error| Error::failure(error.to_string()))?;
            return stored
                .map(|mut result| {
                    if let Some(fields) = result.as_object_mut() {
                        let _old = fields
                            .insert("request_id".into(), Value::String(key.request_id.clone()));
                    }
                    result
                })
                .map_err(|error| krill_client::ClientError::Rpc(error).into());
        }
        Some("pending") => errors::REQUEST_UNCONFIRMED,
        _ => errors::REQUEST_RECEIPT_MISSING,
    };
    Err(Error {
        kind: kind.into(),
        ..Error::failure("워커 시작 영수증을 확인할 수 없습니다. 실행 대상과 요청 ID를 확인하세요.")
    })
}

fn prepare_request(
    session: &Session,
    key: &wire::RequestKey,
    args: Start,
    orch: &OrchConfig,
    config: &mut config::Config,
) -> Result<(wire::WorkerPrepare, Resolved), Error> {
    if orch.slots.is_empty() && args.agent.is_none() && !args.promote {
        return Err(Error::usage("설정에 슬롯이 없으므로 --agent를 지정하세요"));
    }
    let previous = args
        .retry_of
        .map(|dispatch| {
            session.read::<_, WorkerDetails>(
                wire::WORKER_SHOW,
                &wire::WorkerId { id: dispatch },
                RPC_TIMEOUT,
            )
        })
        .transpose()?
        .map(|worker| worker.dispatch);
    let task_id = args
        .task
        .or_else(|| previous.as_ref().map(|dispatch| dispatch.task_id));
    let known_run = previous
        .as_ref()
        .filter(|dispatch| task_id == Some(dispatch.task_id))
        .map(|dispatch| dispatch.run_id);
    let task = task_id
        .map(|id| task_details(session, key, id, args.run_id.or(known_run)))
        .transpose()?;
    let fence = args.fence.into_wire();
    if task_id.is_some() && fence.is_some() {
        return Err(Error::usage(
            "울타리 옵션은 worker-start에서 새 작업을 만들 때만 지정할 수 있습니다",
        ));
    }
    require_worktree(&args.worktree, fence.as_ref(), task.as_ref())?;

    let kind = args.kind.or_else(|| task.and_then(|task| task.kind));
    let promote_from = if args.promote && (args.slot.is_none() || orch.slots.is_empty()) {
        Some(
            previous
                .and_then(|dispatch| dispatch.slot_index)
                .ok_or_else(slots::promote_unavailable)?,
        )
    } else {
        None
    };
    let picked = slots::pick(orch, kind, args.slot.as_deref(), promote_from)?;
    let agent = slots::launch_agent(args.agent, picked)?;
    let base = args.arguments.with_config(config, agent);
    let slot_args = (!args.slot_arg.is_empty()).then_some(args.slot_arg);
    let mut resolved = slots::assemble(base, args.agent, args.model, slot_args, picked)?;
    let promote_allowed = resolved.slot.is_some()
        && picked.is_some_and(|(index, slot)| {
            slot.on_repeat == OnRepeat::Promote && index + 1 < orch.slots.len()
        });
    let (slot, slot_index) = resolved.slot.take().unzip();
    let request = wire::WorkerPrepare {
        key: key.clone(),
        agent: resolved.agent.kind(),
        task_id: args.task,
        run_id: args.run_id,
        retry_of: args.retry_of,
        spec: read_text(args.spec, args.spec_file)?,
        keep_open: args.keep_open,
        placement: args.worktree,
        model: resolved.model.clone(),
        agent_args: resolved.agent_args().to_vec(),
        kind: args.kind,
        slot,
        slot_index,
        promote: args.promote,
        promote_allowed,
        fence,
    };
    Ok((request, resolved))
}

#[derive(Deserialize)]
struct WorkerDetails {
    dispatch: DispatchDetails,
}

#[derive(Deserialize)]
struct DispatchDetails {
    task_id: i64,
    run_id: i64,
    slot_index: Option<u32>,
}

#[derive(Deserialize)]
struct RunList {
    runs: Vec<RunDetails>,
}

#[derive(Deserialize)]
struct RunDetails {
    id: i64,
    coordinator_terminal_id: u32,
}

#[derive(Deserialize)]
struct TaskList {
    tasks: Vec<TaskDetails>,
}

#[derive(Deserialize)]
struct TaskDetails {
    id: i64,
    kind: Option<wire::TaskKind>,
    fence: Option<wire::FenceSnapshot>,
}

fn task_details(
    session: &Session,
    key: &wire::RequestKey,
    id: i64,
    run_id: Option<i64>,
) -> Result<TaskDetails, Error> {
    let runs = if let Some(run) = run_id {
        vec![run]
    } else {
        let result: RunList = session.read(wire::RUN_LIST, &api::Empty {}, RPC_TIMEOUT)?;
        result
            .runs
            .into_iter()
            .rev()
            .filter(|run| run.coordinator_terminal_id == key.caller.terminal)
            .map(|run| run.id)
            .collect()
    };
    for run_id in runs {
        let result: TaskList = session.read(
            wire::TASK_LIST,
            &wire::TaskList {
                caller: key.caller.clone(),
                run_id: Some(run_id),
                ready: false,
            },
            RPC_TIMEOUT,
        )?;
        if let Some(task) = result.tasks.into_iter().find(|task| task.id == id) {
            return Ok(task);
        }
    }
    Err(Error {
        kind: errors::NOT_FOUND.into(),
        ..Error::failure(format!("작업 번호 {id}에 해당하는 작업을 찾을 수 없습니다"))
    })
}

fn require_worktree(
    placement: &str,
    inline: Option<&wire::Fence>,
    task: Option<&TaskDetails>,
) -> Result<(), Error> {
    let fence = inline.or_else(|| {
        task.and_then(|task| task.fence.as_ref())
            .map(|snapshot| &snapshot.fence)
    });
    if placement == "current" && fence.is_some_and(wire::Fence::is_active) {
        return Err(Error {
            kind: errors::FENCE_REQUIRES_WORKTREE.into(),
            ..Error::failure(
                "울타리가 설정된 작업에는 --worktree new 또는 다른 워크트리 경로를 지정하세요",
            )
        });
    }
    Ok(())
}

fn placement(
    session: &Session,
    key: &wire::RequestKey,
    selector: &str,
    prepared: &wire::PreparedWorker,
) -> Result<PathBuf, Error> {
    match selector {
        "current" => {
            let caller = std::env::var("KRILL_TERMINAL_ID")
                .ok()
                .and_then(|id| id.parse::<u32>().ok());
            if caller == Some(key.caller.terminal) {
                return Ok(std::env::current_dir()?);
            }
            Ok(prepared.cwd.clone())
        }
        "new" => {
            let created: WorktreeCreateResult = session.retry(
                api::WORKTREE_CREATE,
                &WorktreeCreateParams {
                    repo: RepoSelector {
                        selector: None,
                        cwd: prepared.cwd.clone(),
                    },
                    name: format!("worker-{}", prepared.dispatch_id),
                    base: prepared.base_commit.clone(),
                    parent: prepared.worktree.map(|id| format!("id:{id}")),
                    setup: SetupMode::Run,
                    caller: Some(key.caller.terminal),
                    request_id: Some(format!("orch-worktree-{}", key.request_id)),
                },
                Duration::from_mins(3),
            )?;
            Ok(created.worktree.path)
        }
        path => {
            let path = std::fs::canonicalize(path)?;
            if !path.is_dir() {
                return Err(Error::usage("--worktree에는 디렉터리 경로를 지정하세요"));
            }
            Ok(path)
        }
    }
}
