use std::env;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process;

use clap::Subcommand;
use serde_json::json;

use super::{Error, options};
use crate::{agents, output};

const NAME: &str = "krill-cli";
const FILES: &[(&str, &str)] = &[
    (
        "SKILL.md",
        include_str!("../../../../skills/krill-cli/SKILL.md"),
    ),
    (
        "references/browser.md",
        include_str!("../../../../skills/krill-cli/references/browser.md"),
    ),
    (
        "references/computer.md",
        include_str!("../../../../skills/krill-cli/references/computer.md"),
    ),
    (
        "references/json.md",
        include_str!("../../../../skills/krill-cli/references/json.md"),
    ),
    (
        "references/terminal.md",
        include_str!("../../../../skills/krill-cli/references/terminal.md"),
    ),
    (
        "references/worktree.md",
        include_str!("../../../../skills/krill-cli/references/worktree.md"),
    ),
];

#[derive(Clone, Copy, Subcommand)]
pub(super) enum Action {
    #[command(about = "번들 스킬 목록을 표시합니다.")]
    List,
    #[command(about = "Claude와 Krill의 Codex 홈에 번들 스킬을 설치합니다.")]
    Install {
        #[arg(long, help = "내용이 다른 번들 스킬 파일을 덮어씁니다.")]
        force: bool,
    },
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    match action {
        Action::List if json => output::ok(&json!({"skills": [NAME]}), true),
        Action::List => output::line(format_args!("{NAME}")),
        Action::Install { force } => {
            let targets = targets()?;
            install(&targets, force)?;
            if json {
                return output::ok(&json!({"skills": [NAME], "paths": targets}), true);
            }
            for path in targets {
                output::line(format_args!("{}", path.display()))?;
            }
            Ok(())
        }
    }
}

fn targets() -> Result<Vec<PathBuf>, Error> {
    let home = env::home_dir().ok_or_else(|| Error::failure("사용자 홈을 확인할 수 없습니다"))?;
    let dir = agents::directory(&options()?.paths)?;
    let mut codex = vec![dir.join(agents::codex::HOME_NAME)];
    match fs::read_dir(&dir) {
        Ok(entries) => {
            for entry in entries {
                let entry = entry?;
                if entry
                    .file_name()
                    .to_str()
                    .is_some_and(agents::codex::is_home_name)
                    && entry.file_name() != agents::codex::HOME_NAME
                    && entry.file_type()?.is_dir()
                {
                    codex.push(entry.path());
                }
            }
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error.into()),
    }
    codex.sort();
    codex.insert(0, home.join(".claude"));
    Ok(codex
        .into_iter()
        .map(|home| home.join("skills").join(NAME))
        .collect())
}

fn install(targets: &[PathBuf], force: bool) -> Result<(), Error> {
    let mut writes = Vec::new();
    let mut conflicts = Vec::new();
    for root in targets {
        for &(relative, contents) in FILES {
            let path = root.join(relative);
            match file_state(&path, contents)? {
                FileState::Current => {}
                FileState::Missing => writes.push((path, contents)),
                FileState::Different if force => writes.push((path, contents)),
                FileState::Different => conflicts.push(path),
            }
        }
    }
    if !conflicts.is_empty() {
        return Err(conflict(&conflicts));
    }
    for (path, contents) in writes {
        publish(&path, contents, force)?;
    }
    Ok(())
}

enum FileState {
    Current,
    Missing,
    Different,
}

fn file_state(path: &Path, contents: &str) -> Result<FileState, Error> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {
            if fs::read(path)? == contents.as_bytes() {
                Ok(FileState::Current)
            } else {
                Ok(FileState::Different)
            }
        }
        Ok(metadata) if metadata.is_symlink() => Ok(FileState::Different),
        Ok(_) => Err(Error::failure(format!(
            "스킬 경로를 파일로 쓸 수 없습니다: {}",
            path.display()
        ))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(FileState::Missing),
        Err(error) => Err(error.into()),
    }
}

fn conflict(paths: &[PathBuf]) -> Error {
    let paths = paths
        .iter()
        .map(|path| path.display().to_string())
        .collect::<Vec<_>>()
        .join(", ");
    Error {
        next: Some("krill skills install --force".into()),
        ..Error::failure(format!(
            "내용이 다른 스킬 파일을 덮어쓰려면 --force를 지정하세요: {paths}"
        ))
    }
}

fn publish(path: &Path, contents: &str, force: bool) -> Result<(), Error> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let staged = path.with_extension(format!("{}.tmp", process::id()));
    let mut file = File::create_new(&staged)?;
    let written = file.write_all(contents.as_bytes());
    drop(file);
    let result = written.and_then(|()| {
        if force {
            fs::rename(&staged, path)
        } else {
            // Publish only if the destination is still free.
            fs::hard_link(&staged, path)
        }
    });
    if !force || result.is_err() {
        drop(fs::remove_file(&staged));
    }
    match result {
        Err(error) if !force && error.kind() == io::ErrorKind::AlreadyExists => {
            if matches!(file_state(path, contents)?, FileState::Current) {
                Ok(())
            } else {
                Err(conflict(&[path.to_owned()]))
            }
        }
        result => Ok(result?),
    }
}
