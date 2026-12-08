use std::env;
use std::fs;
use std::path::PathBuf;

use clap::{Args, Subcommand};
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, RunParams, RunResult};
use krill_protocol::errors;
use serde::Serialize;
use uuid::Uuid;

use super::{Error, RPC_TIMEOUT, options, run};
use crate::{agents::Agent, output, platform};

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "새 터미널에서 에이전트를 실행합니다.")]
    Launch(Launch),
    #[command(about = "PATH에서 실행할 수 있는 에이전트를 확인합니다.")]
    Installed,
}

#[derive(Args)]
pub(super) struct Launch {
    #[arg(long, value_enum)]
    agent: Agent,
    #[arg(long)]
    cwd: Option<PathBuf>,
    #[arg(long, conflicts_with = "prompt_file")]
    prompt: Option<String>,
    #[arg(long)]
    prompt_file: Option<PathBuf>,
    #[arg(long)]
    model: Option<String>,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    match action {
        Action::Launch(args) => launch(args, json),
        Action::Installed => installed(json),
    }
}

fn launch(settings: Launch, json: bool) -> Result<(), Error> {
    let prompt = match settings.prompt_file {
        Some(path) => Some(fs::read_to_string(path)?),
        None => settings.prompt,
    };
    let mut argv = Vec::new();
    if let Some(model) = settings.model {
        argv.extend(["--model".into(), model]);
    }
    if let Some(prompt) = prompt {
        argv.extend(["--".into(), prompt]);
    }
    let options = options()?;
    let run = run::Run::for_agent(settings.cwd, settings.agent, argv);
    let params = run::prepare(&options, run, Some(Uuid::new_v4().to_string()))?;
    let result = match call_launch(&options, &params) {
        Err(ClientError::Io(_) | ClientError::Timeout | ClientError::DaemonExited) => {
            call_launch(&options, &params)
        }
        result => result,
    };
    let result = result.map_err(|error| match error {
        ClientError::Rpc(ref rpc) if rpc.code == -32601 => Error {
            kind: errors::PROTOCOL_MISMATCH.into(),
            next: Some("krill daemon restart".into()),
            ..Error::failure("데몬이 요청 재시도를 지원하지 않습니다. 데몬을 재시작하세요")
        },
        error => error.into(),
    })?;
    run::show_result(result, json)
}

fn call_launch(options: &ConnectOptions, params: &RunParams) -> Result<RunResult, ClientError> {
    Client::connect(options)?.call_with_timeout(api::TERM_RUN_IDEMPOTENT, params, RPC_TIMEOUT)
}

#[derive(Serialize)]
struct Installed {
    claude: bool,
    codex: bool,
}

fn installed(json: bool) -> Result<(), Error> {
    let path = env::var_os("PATH").unwrap_or_default();
    let available = |agent: Agent| {
        env::split_paths(&path).any(|dir| platform::is_executable(&dir, agent.executable()))
    };
    let result = Installed {
        claude: available(Agent::Claude),
        codex: available(Agent::Codex),
    };
    if json {
        return output::ok(&result, true);
    }
    for (agent, found) in [("claude", result.claude), ("codex", result.codex)] {
        let status = if found {
            "설치됨"
        } else {
            "PATH에서 찾을 수 없음"
        };
        output::line(format_args!("{agent}: {status}"))?;
    }
    Ok(())
}
