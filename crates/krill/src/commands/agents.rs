use std::process::Command;

use super::Error;
use crate::agents::Agent;
use crate::platform;

pub(super) fn agent_exec(agent: Agent, argv: Vec<String>) -> Result<(), Error> {
    let mut command = Command::new(agent.executable());
    let _command = command.args(argv);
    let status = platform::exec_agent(&mut command)?;
    if status.success() {
        return Ok(());
    }
    Err(Error {
        code: status
            .code()
            .and_then(|code| u8::try_from(code).ok())
            .unwrap_or(1),
        ..Error::failure(format!(
            "{} 실행이 실패했습니다 ({status})",
            agent.executable()
        ))
    })
}
