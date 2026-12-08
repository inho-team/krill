use std::env;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{self, Path, PathBuf};
use std::process;

use clap::ValueEnum;
use krill_protocol::api::AgentKind;
use krill_protocol::paths::SessionPaths;
use serde_json::{Value, json};

use crate::commands::Error;

mod claude;
pub(crate) mod codex;
#[cfg_attr(
    not(test),
    expect(dead_code, reason = "Task 7 wires the trust helpers into agent launch")
)]
pub(crate) mod trust;

#[derive(Clone, Copy, ValueEnum)]
pub(crate) enum Agent {
    Claude,
    Codex,
}

impl Agent {
    pub(crate) fn kind(self) -> AgentKind {
        match self {
            Self::Claude => AgentKind::Claude,
            Self::Codex => AgentKind::Codex,
        }
    }

    pub(crate) fn executable(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }

    pub(crate) fn app(self) -> &'static str {
        match self {
            Self::Claude => "claude-code",
            Self::Codex => "codex",
        }
    }

    pub(crate) fn prepare(
        self,
        paths: &SessionPaths,
        env: &mut Vec<(String, String)>,
    ) -> Result<Vec<String>, Error> {
        let dir = directory(paths)?;
        let home = dir
            .parent()
            .ok_or_else(|| Error::failure("KRILL_HOME을 확인할 수 없습니다"))?;
        let executable = env::current_exe()?;
        let mut argv = vec![
            utf8(&executable)?,
            "agent-exec".into(),
            self.executable().into(),
            "--".into(),
        ];
        set_env(env, "KRILL_HOME", utf8(home)?);
        match self {
            Self::Claude => {
                let settings = dir.join("claude-settings.json");
                write_json(&settings, &claude::settings_json(&executable))?;
                argv.extend(["--settings".into(), utf8(&settings)?]);
            }
            Self::Codex => {
                let home = codex::prepare_home(&dir)?;
                write_json(&home.join("hooks.json"), &codex::hooks_json(&executable))?;
                set_env(env, "CODEX_HOME", utf8(&home)?);
                argv.extend(["-c".into(), "cli_auth_credentials_store=\"file\"".into()]);
            }
        }
        Ok(argv)
    }
}

pub(crate) fn directory(paths: &SessionPaths) -> Result<PathBuf, Error> {
    let home = paths
        .root
        .parent()
        .and_then(Path::parent)
        .unwrap_or_else(|| Path::new("."));
    Ok(path::absolute(home.join("agents"))?)
}

fn utf8(path: &Path) -> Result<String, Error> {
    path.to_str()
        .map(str::to_owned)
        .ok_or_else(|| Error::usage("에이전트 실행 경로는 UTF-8이어야 합니다"))
}

fn set_env(env: &mut Vec<(String, String)>, key: &str, value: String) {
    env.retain(|(name, _)| name != key);
    env.push((key.into(), value));
}

fn command_hook(executable: &Path, args: &str) -> Value {
    let quoted = executable.to_string_lossy().replace('\'', "'\\''");
    json!({"type": "command", "command": format!("'{quoted}' hook {args}"), "timeout": 2})
}

fn write_json(path: &Path, contents: &Value) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension(format!("{}.tmp", process::id()));
    let mut file = File::create_new(&temp)?;
    let result = serde_json::to_writer_pretty(&mut file, contents)
        .map_err(io::Error::other)
        .and_then(|()| file.write_all(b"\n"));
    drop(file);
    let result = result.and_then(|()| fs::rename(&temp, path));
    if result.is_err() {
        drop(fs::remove_file(temp));
    }
    result
}
