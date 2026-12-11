use std::env;
use std::fs;
use std::path::PathBuf;

use clap::{Args, Subcommand};
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, RunParams, RunResult};
use krill_protocol::errors;
use serde::Serialize;
use uuid::Uuid;

use super::{Error, RPC_TIMEOUT, options, run, worktree};

mod update;
use crate::{
    agents::{Agent, config},
    output, platform,
};

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "새 터미널에서 에이전트를 실행합니다.")]
    Launch(Box<Launch>),
    #[command(about = "PATH에서 실행할 수 있는 에이전트를 확인합니다.")]
    Installed,
    #[command(about = "에이전트 CLI의 새 버전을 확인하고 업데이트합니다.")]
    Update(update::Update),
}

#[derive(Args)]
pub(super) struct Launch {
    #[arg(long, value_enum)]
    agent: Agent,
    #[arg(long, conflicts_with = "worktree")]
    cwd: Option<PathBuf>,
    #[arg(long)]
    worktree: Option<String>,
    #[arg(long, help = "터미널에 표시할 이름을 지정합니다.")]
    label: Option<String>,
    #[arg(
        long,
        value_name = "SESSION",
        help = "저장된 에이전트 대화를 이어서 실행합니다."
    )]
    resume: Option<String>,
    #[command(flatten)]
    options: AgentOptions,
}

#[derive(Args)]
#[command(group(clap::ArgGroup::new("agent_arguments").args(["agent_arg", "no_agent_args"]).requires("agent")))]
pub(super) struct AgentOptions {
    #[arg(long, requires = "agent", conflicts_with = "prompt_file")]
    prompt: Option<String>,
    #[arg(long, requires = "agent")]
    prompt_file: Option<PathBuf>,
    #[arg(long, requires = "agent")]
    model: Option<String>,
    #[command(flatten)]
    arguments: AgentArgs,
}

#[derive(Args)]
pub(super) struct AgentArgs {
    #[arg(
        long,
        allow_hyphen_values = true,
        conflicts_with = "no_agent_args",
        value_name = "ARG",
        help = "설정 파일의 에이전트 인자를 대체합니다. 여러 번 지정할 수 있습니다."
    )]
    agent_arg: Vec<String>,
    #[arg(long, help = "추가 에이전트 인자를 전달하지 않습니다.")]
    no_agent_args: bool,
}

impl AgentArgs {
    pub(super) fn resolve(
        self,
        options: &ConnectOptions,
        agent: Agent,
    ) -> Result<Vec<String>, Error> {
        Ok(self.with_config(&mut config::load(&options.paths)?, agent))
    }

    pub(super) fn with_config(self, config: &mut config::Config, agent: Agent) -> Vec<String> {
        if self.no_agent_args {
            Vec::new()
        } else if self.agent_arg.is_empty() {
            config.agent_args(agent)
        } else {
            self.agent_arg
        }
    }
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    match action {
        Action::Launch(args) => launch(*args, json),
        Action::Installed => installed(json),
        Action::Update(args) => update::execute(args, json),
    }
}

impl AgentOptions {
    pub(super) fn argv(
        self,
        options: &ConnectOptions,
        agent: Option<Agent>,
    ) -> Result<Vec<String>, Error> {
        let Some(agent) = agent else {
            return Ok(Vec::new());
        };
        let mut argv = self.arguments.resolve(options, agent)?;
        let prompt = match self.prompt_file {
            Some(path) => Some(fs::read_to_string(path)?),
            None => self.prompt,
        };
        if let Some(model) = self.model {
            argv.extend(["--model".into(), model]);
        }
        if let Some(prompt) = prompt {
            argv.extend(["--".into(), prompt]);
        }
        Ok(argv)
    }
}

fn launch(settings: Launch, json: bool) -> Result<(), Error> {
    let options = options()?;
    let mut argv = settings.options.argv(&options, Some(settings.agent))?;
    if let Some(session) = settings.resume {
        let _configured = argv.splice(0..0, resume_args(settings.agent, session));
    }
    let cwd = match settings.worktree {
        Some(selector) => Some(worktree::lookup(&Client::connect(&options)?, &selector)?.path),
        None => settings.cwd,
    };
    let run = run::Run::for_agent(cwd, settings.agent, argv).labeled(settings.label);
    let result = spawn_run(&options, run, Uuid::new_v4().to_string())?;
    run::show_result(result, json)
}

/// Returns the agent arguments that resume a saved conversation.
///
/// Claude takes `--resume <id>` anywhere; Codex needs the `resume <id>` subcommand right after
/// the executable, which is where agent arguments start.
fn resume_args(agent: Agent, session: String) -> [String; 2] {
    match agent {
        Agent::Claude => ["--resume".into(), session],
        Agent::Codex => ["resume".into(), session],
    }
}

pub(super) fn spawn(
    options: &ConnectOptions,
    agent: Agent,
    cwd: Option<PathBuf>,
    argv: Vec<String>,
    request_id: String,
) -> Result<RunResult, Error> {
    spawn_run(options, run::Run::for_agent(cwd, agent, argv), request_id)
}

fn spawn_run(
    options: &ConnectOptions,
    run: run::Run,
    request_id: String,
) -> Result<RunResult, Error> {
    let params = run::prepare(options, run, Some(request_id))?;
    let result = match call_launch(options, &params) {
        Err(ClientError::Io(_) | ClientError::Timeout | ClientError::DaemonExited) => {
            call_launch(options, &params)
        }
        result => result,
    };
    result.map_err(|error| match error {
        ClientError::Rpc(ref rpc) if rpc.code == -32601 => Error {
            kind: errors::PROTOCOL_MISMATCH.into(),
            next: Some("krill daemon restart".into()),
            ..Error::failure("데몬이 요청 재시도를 지원하지 않습니다. 데몬을 재시작하세요")
        },
        error => error.into(),
    })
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
