use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Deserialize;
use serde_json::{Map, Value, json};

use super::command_hook;
use crate::commands::Error;

#[derive(Deserialize)]
struct AuthConfig {
    cli_auth_credentials_store: Option<String>,
}

pub(crate) fn home(agents: &Path) -> PathBuf {
    agents.join("codex-home")
}

pub(super) fn require_login(home: &Path) -> Result<(), Error> {
    if home.join("auth.json").is_file() || uses_keyring(home)? {
        return Ok(());
    }
    Err(Error::usage(
        "Codex 로그인이 필요합니다. krill agents login codex를 실행하세요",
    ))
}

fn uses_keyring(home: &Path) -> Result<bool, Error> {
    let config = match fs::read_to_string(home.join("config.toml")) {
        Ok(config) => config,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error.into()),
    };
    let parsed: AuthConfig = toml::from_str(&config)
        .map_err(|_| Error::failure("Codex 홈의 config.toml을 읽을 수 없습니다"))?;
    Ok(matches!(
        parsed.cli_auth_credentials_store.as_deref(),
        Some("keyring" | "auto")
    ))
}

pub(super) fn hooks_json(krill_exe: &Path) -> Value {
    let hooks: Map<_, _> = [
        "UserPromptSubmit",
        "PreToolUse",
        "PostToolUse",
        "SubagentStart",
        "PermissionRequest",
        "Stop",
        "Interrupt",
        "SessionStart",
    ]
    .into_iter()
    .map(|event| {
        let command = command_hook(krill_exe, &format!("{event} --agent codex"));
        (event.into(), json!([{"hooks": [command]}]))
    })
    .collect();
    json!({"hooks": hooks})
}
