// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/run.rs, Apache-2.0.

use std::env;
use std::io::{self, Write};
use std::path::PathBuf;

use clap::Args;
use krill_client::{Client, ConnectOptions};
use krill_protocol::api::{self, RunParams, RunResult};

use super::{Error, attach, call, require_text};
use crate::{agents::Agent, output, platform};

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

pub(super) fn execute(options: &ConnectOptions, run: Run, json: bool) -> Result<(), Error> {
    if run.attach {
        require_text(json)?;
    }
    let cwd = match run.cwd {
        Some(path) if path.is_absolute() => path,
        Some(path) => env::current_dir()?.join(path),
        None => env::current_dir()?,
    };
    let mut env = environment()?;
    let argv = match run.agent {
        Some(agent) => {
            let mut argv = agent.prepare(&options.paths, &mut env)?;
            argv.extend(run.argv);
            argv
        }
        None => run.argv,
    };
    let client = Client::connect(options)?;
    let (cols, rows) = platform::size();
    let result: RunResult = call(
        &client,
        api::RUN,
        &RunParams {
            argv,
            cwd,
            env,
            label: run.label,
            cols,
            rows,
        },
    )?;
    if run.attach {
        attach::execute(client, result.id, false)
    } else if json {
        output::ok(&result, true)
    } else {
        output::line(format_args!("{}", result.id))
    }
}

fn environment() -> Result<Vec<(String, String)>, Error> {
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
