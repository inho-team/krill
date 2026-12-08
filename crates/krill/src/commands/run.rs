// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/run.rs, Apache-2.0.

use std::env;
use std::path::PathBuf;

use clap::Args;
use krill_client::Client;
use krill_protocol::api::{self, RunParams, RunResult};

use super::{Error, attach, call};
use crate::{output, platform};

#[derive(Args)]
pub(super) struct Run {
    #[arg(long, help = "터미널에 표시할 이름을 지정합니다.")]
    label: Option<String>,
    #[arg(long, help = "프로그램이 시작할 디렉터리를 지정합니다.")]
    cwd: Option<PathBuf>,
    #[arg(long, help = "생성한 터미널에 바로 연결합니다.")]
    attach: bool,
    #[arg(last = true, required = true, value_name = "ARGV")]
    argv: Vec<String>,
}

pub(super) fn execute(client: &Client, args: Run) -> Result<(), Error> {
    let cwd = match args.cwd {
        Some(path) if path.is_absolute() => path,
        Some(path) => env::current_dir()?.join(path),
        None => env::current_dir()?,
    };
    let env = env::vars_os()
        .map(|(name, value)| {
            name.into_string()
                .and_then(|name| value.into_string().map(|value| (name, value)))
                .map_err(|_| Error::usage("환경 변수의 이름과 값은 UTF-8이어야 합니다"))
        })
        .collect::<Result<_, _>>()?;
    let (cols, rows) = platform::size();
    let result: RunResult = call(
        client,
        api::RUN,
        &RunParams {
            argv: args.argv,
            cwd,
            env,
            label: args.label,
            cols,
            rows,
        },
    )?;
    if args.attach {
        attach::execute(client, result.id, false)
    } else {
        output::line(format_args!("{}", result.id))
    }
}
