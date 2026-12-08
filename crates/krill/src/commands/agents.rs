use std::fs;
use std::process::{Command, ExitStatus};

use clap::Subcommand;
use krill_protocol::paths::SessionPaths;

use super::Error;
use crate::agents::{self, Agent, codex};
use crate::platform;

#[derive(Clone, Copy, Subcommand)]
pub(super) enum Action {
    #[command(about = "Krill 전용 Codex 홈에 로그인합니다.")]
    Login { agent: LoginAgent },
}

#[derive(Clone, Copy, clap::ValueEnum)]
pub(super) enum LoginAgent {
    Codex,
}

pub(super) fn execute(paths: &SessionPaths, action: Action) -> Result<(), Error> {
    let Action::Login {
        agent: LoginAgent::Codex,
    } = action;
    let home = codex::home(&agents::directory(paths)?);
    fs::create_dir_all(&home)?;
    let status = Command::new("codex")
        .arg("login")
        .env("CODEX_HOME", home)
        .status()?;
    check_exit(status, "Codex 로그인")
}

pub(super) fn agent_exec(agent: Agent, argv: Vec<String>) -> Result<(), Error> {
    let mut command = Command::new(agent.executable());
    let _command = command.args(argv);
    let status = platform::exec_agent(&mut command)?;
    check_exit(status, agent.executable())
}

fn check_exit(status: ExitStatus, action: &str) -> Result<(), Error> {
    if status.success() {
        return Ok(());
    }
    Err(Error {
        code: status
            .code()
            .and_then(|code| u8::try_from(code).ok())
            .unwrap_or(1),
        message: format!("{action} 실행이 실패했습니다 ({status})"),
    })
}
