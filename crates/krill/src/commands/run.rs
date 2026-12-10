// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/run.rs, Apache-2.0.

use std::env;
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use clap::Args;
use krill_client::{Client, ConnectOptions};
use krill_protocol::api::{self, RunParams, RunResult};

use super::{Error, attach, call, require_text};
use crate::{
    agents::{Agent, trust},
    output, platform, shell_env,
};

#[derive(Args)]
pub(super) struct Run {
    #[arg(long, help = "터미널에 표시할 이름을 지정합니다.")]
    label: Option<String>,
    #[arg(long, help = "프로그램이 시작할 디렉터리를 지정합니다.")]
    cwd: Option<PathBuf>,
    #[arg(long, help = "생성한 터미널에 바로 연결합니다.")]
    attach: bool,
    #[arg(
        long,
        value_enum,
        help = "지정한 에이전트를 상태 훅과 함께 실행합니다."
    )]
    agent: Option<Agent>,
    #[arg(last = true, required_unless_present = "agent", value_name = "ARGV")]
    argv: Vec<String>,
}

impl Run {
    pub(super) fn for_agent(cwd: Option<PathBuf>, agent: Agent, argv: Vec<String>) -> Self {
        Self {
            label: None,
            cwd,
            attach: false,
            agent: Some(agent),
            argv,
        }
    }

    pub(super) fn labeled(self, label: Option<String>) -> Self {
        Self { label, ..self }
    }
}

pub(super) fn execute(options: &ConnectOptions, run: Run, json: bool) -> Result<(), Error> {
    let attach = run.attach;
    if attach {
        require_text(json)?;
    }
    let env = environment()?;
    if let Err(error) = shell_env::save_if_changed(&options.paths.shell_env(), &env) {
        drop(writeln!(
            io::stderr().lock(),
            "krill: 언어 서버용 셸 환경 저장 실패 ({error})"
        ));
    }
    let params = prepare_with_env(options, run, None, env)?;
    let client = Client::connect(options)?;
    let result: RunResult = call(&client, api::RUN, &params)?;
    if attach {
        return attach::execute(client, result.id, false);
    }
    show_result(result, json)
}

pub(super) fn show_result(result: RunResult, json: bool) -> Result<(), Error> {
    if json {
        output::ok(&result, true)
    } else {
        output::line(format_args!("{}", result.id))
    }
}

pub(super) fn prepare(
    options: &ConnectOptions,
    run: Run,
    request_id: Option<String>,
) -> Result<RunParams, Error> {
    prepare_with_env(options, run, request_id, environment()?)
}

fn prepare_with_env(
    options: &ConnectOptions,
    run: Run,
    request_id: Option<String>,
    mut env: Vec<(String, String)>,
) -> Result<RunParams, Error> {
    let cwd = match run.cwd {
        Some(path) if path.is_absolute() => path,
        Some(path) => env::current_dir()?.join(path),
        None => env::current_dir()?,
    };
    let cwd = if run.agent.is_some() {
        cwd.canonicalize()?
    } else {
        cwd
    };
    let argv = match run.agent {
        Some(agent) => {
            let mut argv = agent.prepare(&options.paths, &mut env)?;
            trust_folder(agent, &cwd, &env)?;
            argv.extend(run.argv);
            argv
        }
        None => run.argv,
    };
    let (cols, rows) = platform::size();
    Ok(RunParams {
        request_id,
        argv,
        cwd,
        env,
        label: run.label,
        agent: run.agent.map(Agent::kind),
        cols,
        rows,
    })
}

fn trust_folder(agent: Agent, cwd: &Path, env: &[(String, String)]) -> Result<(), Error> {
    match agent {
        Agent::Claude => {
            let _ = trust::claude(cwd)?;
        }
        Agent::Codex => {
            let home = env
                .iter()
                .find_map(|(key, value)| (key == "CODEX_HOME").then_some(value))
                .ok_or_else(|| Error::failure("Krill의 CODEX_HOME을 확인할 수 없습니다"))?;
            let _ = trust::codex(Path::new(home), cwd)?;
        }
    }
    Ok(())
}

pub(super) fn environment() -> Result<Vec<(String, String)>, Error> {
    let mut env = Vec::new();
    for (name, value) in env::vars_os() {
        match (name.into_string(), value.into_string()) {
            (Ok(name), Ok(value)) => env.push((name, value)),
            (name, _) => {
                let name = name.unwrap_or_else(|name| name.to_string_lossy().into_owned());
                writeln!(
                    io::stderr().lock(),
                    "krill: UTF-8이 아닌 환경 변수를 건너뜁니다 ({name:?})"
                )?;
            }
        }
    }
    Ok(env)
}
