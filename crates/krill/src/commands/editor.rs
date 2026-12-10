use std::env;

use clap::Subcommand;
use serde_json::json;

use crate::{output, shell_env};

use super::{Error, options, run};

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "현재 셸에서 언어 서버에 전달할 환경을 저장합니다.")]
    Env,
}

pub(super) fn execute(action: &Action, json: bool) -> Result<(), Error> {
    match action {
        Action::Env => save_environment(json),
    }
}

fn save_environment(json: bool) -> Result<(), Error> {
    let path = options()?.paths.shell_env();
    let env = run::environment()?;
    let _changed = shell_env::save_if_changed(&path, &env)?;
    let selected = shell_env::select(&env);
    let keys: Vec<_> = selected.iter().map(|&(key, _)| key).collect();
    if json {
        output::ok(&json!({"path": path, "keys": keys}), true)
    } else {
        let path_count = selected
            .iter()
            .find(|(key, _)| *key == "PATH")
            .map_or(0, |(_, path)| {
                env::split_paths(path)
                    .filter(|dir| !dir.as_os_str().is_empty())
                    .count()
            });
        output::line(format_args!(
            "저장한 환경 변수 {} · PATH 항목 {path_count}개",
            keys.join(", ")
        ))
    }
}
