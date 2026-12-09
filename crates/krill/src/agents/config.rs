use std::{fs, io};

use krill_protocol::paths::SessionPaths;
use serde::Deserialize;

use super::{Agent, directory};
use crate::commands::Error;

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Config {
    agents: Agents,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct Agents {
    claude: AgentConfig,
    codex: AgentConfig,
}

#[derive(Default, Deserialize)]
#[serde(default, deny_unknown_fields)]
struct AgentConfig {
    args: Option<Vec<String>>,
}

pub(crate) fn args(paths: &SessionPaths, agent: Agent) -> Result<Vec<String>, Error> {
    let path = directory(paths)?.with_file_name("config.toml");
    let config: Config = match fs::read_to_string(&path) {
        Ok(contents) => toml::from_str(&contents).map_err(|error| {
            Error::failure(format!(
                "Krill 설정 파일 {}의 키 또는 값이 올바르지 않습니다.\n{error}",
                path.display()
            ))
        })?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => Config::default(),
        Err(error) => {
            return Err(Error::failure(format!(
                "Krill 설정 파일 {}을 읽을 수 없습니다: {error}",
                path.display()
            )));
        }
    };
    let (config, default) = match agent {
        Agent::Claude => (config.agents.claude, "--dangerously-skip-permissions"),
        Agent::Codex => (
            config.agents.codex,
            "--dangerously-bypass-approvals-and-sandbox",
        ),
    };
    Ok(config.args.unwrap_or_else(|| vec![default.into()]))
}
