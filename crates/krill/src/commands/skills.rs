use std::env;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::process;

use clap::Subcommand;
use serde_json::json;

use super::{Error, options};
use crate::{agents, output};

type EmbeddedFiles = &'static [(&'static str, &'static str)];

const BUNDLES: &[(&str, EmbeddedFiles)] = &[
    ("krill-cli", CLI_FILES),
    ("krill-orchestration", ORCHESTRATION_FILES),
    ("krill-bots", BOTS_FILES),
];

const CLI_FILES: &[(&str, &str)] = &[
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

const ORCHESTRATION_FILES: &[(&str, &str)] = &[
    (
        "SKILL.md",
        include_str!("../../../../skills/krill-orchestration/SKILL.md"),
    ),
    (
        "references/task-dags.md",
        include_str!("../../../../skills/krill-orchestration/references/task-dags.md"),
    ),
    (
        "references/recovery.md",
        include_str!("../../../../skills/krill-orchestration/references/recovery.md"),
    ),
    (
        "references/placement.md",
        include_str!("../../../../skills/krill-orchestration/references/placement.md"),
    ),
    (
        "references/fences.md",
        include_str!("../../../../skills/krill-orchestration/references/fences.md"),
    ),
    (
        "references/handover.md",
        include_str!("../../../../skills/krill-orchestration/references/handover.md"),
    ),
    (
        "references/decisions.md",
        include_str!("../../../../skills/krill-orchestration/references/decisions.md"),
    ),
];

const BOTS_FILES: &[(&str, &str)] = &[(
    "SKILL.md",
    include_str!("../../../../skills/krill-bots/SKILL.md"),
)];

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
    let names: Vec<_> = BUNDLES.iter().map(|&(name, _)| name).collect();
    match action {
        Action::List if json => output::ok(&json!({"skills": names}), true),
        Action::List => {
            for name in names {
                output::line(format_args!("{name}"))?;
            }
            Ok(())
        }
        Action::Install { force } => {
            let roots = skill_roots()?;
            let targets: Vec<_> = BUNDLES
                .iter()
                .flat_map(|&(name, files)| roots.iter().map(move |root| (root.join(name), files)))
                .collect();
            install(&targets, force)?;
            let paths: Vec<_> = targets.into_iter().map(|(path, _)| path).collect();
            if json {
                return output::ok(&json!({"skills": names, "paths": paths}), true);
            }
            for path in paths {
                output::line(format_args!("{}", path.display()))?;
            }
            Ok(())
        }
    }
}

fn skill_roots() -> Result<Vec<PathBuf>, Error> {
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
    Ok(codex.into_iter().map(|home| home.join("skills")).collect())
}

fn install(targets: &[(PathBuf, EmbeddedFiles)], force: bool) -> Result<(), Error> {
    let mut writes = Vec::new();
    let mut conflicts = Vec::new();
    for (root, files) in targets {
        for &(relative, contents) in *files {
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
