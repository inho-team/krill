use std::path::PathBuf;
use std::time::Duration;

use clap::Args;
use krill_protocol::worktree::{
    RepoSelector, SetupMode, WorktreeCreateParams, WorktreeCreateResult,
};
use krill_protocol::{api, orch as wire};
use serde_json::Value;

use super::{Session, read_text};
use crate::agents::Agent;
use crate::commands::{Error, RPC_TIMEOUT, agent, run};

#[derive(Args)]
pub(super) struct Start {
    #[arg(long, value_enum)]
    agent: Agent,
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
    #[command(flatten)]
    arguments: agent::AgentArgs,
}

pub(super) fn start(session: &Session, args: Start) -> Result<Value, Error> {
    let key = session.key()?;
    let spec = read_text(args.spec, args.spec_file)?;
    let mut arguments = args.arguments.resolve(&session.options, args.agent)?;
    let prepared: wire::PreparedWorker = session.retry(
        wire::WORKER_PREPARE,
        &wire::WorkerPrepare {
            key: key.clone(),
            agent: args.agent.kind(),
            task_id: args.task,
            run_id: args.run_id,
            retry_of: args.retry_of,
            spec,
            keep_open: args.keep_open,
            placement: args.worktree.clone(),
            model: args.model.clone(),
            agent_args: arguments.clone(),
            kind: None,
            slot: None,
            slot_index: None,
            promote: false,
            promote_allowed: false,
            fence: None,
        },
        RPC_TIMEOUT,
    )?;
    let placement = placement(session, &key, &args.worktree, &prepared)?;
    if let Some(model) = args.model {
        arguments.extend(["--model".into(), model]);
    }
    arguments.extend(["--".into(), prepared.preamble]);
    let run = run::prepare(
        &session.options,
        run::Run::for_agent(Some(placement), args.agent, arguments),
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
                    base: None,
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
