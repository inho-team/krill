use std::collections::BTreeSet;
use std::env;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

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
    let _locks = lock_roots(targets)?;
    let mut bundles = Vec::new();
    let mut conflicts = Vec::new();
    for (root, files) in targets {
        let bundle = Bundle::new(root)?;
        bundle.recover()?;
        let mut changed = false;
        for &(relative, contents) in *files {
            let path = bundle.file(relative)?;
            match file_state(&path, contents)? {
                FileState::Current => {}
                FileState::Missing => changed = true,
                FileState::Different if force => changed = true,
                FileState::Different => conflicts.push(path),
            }
        }
        if changed {
            bundles.push((bundle, files));
        }
    }
    if !conflicts.is_empty() {
        return Err(conflict(&conflicts));
    }
    for (bundle, files) in bundles {
        bundle.replace(files, force)?;
    }
    Ok(())
}

fn lock_roots(targets: &[(PathBuf, EmbeddedFiles)]) -> Result<Vec<File>, Error> {
    let roots: BTreeSet<_> = targets
        .iter()
        .filter_map(|(path, _)| path.parent())
        .collect();
    roots
        .into_iter()
        .map(|root| {
            fs::create_dir_all(root)?;
            let lock = File::options()
                .write(true)
                .create(true)
                .truncate(false)
                .open(root.join(".krill-skills.lock"))?;
            lock.lock()?;
            Ok(lock)
        })
        .collect()
}

struct Bundle<'a> {
    root: &'a Path,
    transaction: PathBuf,
}

impl<'a> Bundle<'a> {
    fn new(root: &'a Path) -> Result<Self, Error> {
        let name = root
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| Error::failure("스킬 번들 이름을 확인할 수 없습니다."))?;
        Ok(Self {
            root,
            transaction: root.with_file_name(format!(".{name}.krill-install")),
        })
    }

    fn file(&self, relative: &str) -> Result<PathBuf, Error> {
        checked_file(self.root, relative)
    }

    fn recover(&self) -> Result<(), Error> {
        if !require_directory(&self.transaction)? {
            return Ok(());
        }
        let previous = self.transaction.join("previous");
        if require_directory(&previous)? {
            if !require_directory(self.root)? {
                fs::rename(&previous, self.root)?;
            } else if self.transaction.join("staged").try_exists()? {
                return Err(Error::failure(format!(
                    "스킬 복구 중 새 번들이 발견됐습니다. 기존 번들은 {}에 보관했습니다.",
                    previous.display()
                )));
            }
        }
        fs::remove_dir_all(&self.transaction)?;
        Ok(())
    }

    fn replace(&self, files: EmbeddedFiles, force: bool) -> Result<(), Error> {
        create_staging(&self.transaction)?;
        let staged = self.transaction.join("staged");
        let previous = self.transaction.join("previous");
        let result = self.stage(&staged, files, force).and_then(|()| {
            if require_directory(self.root)? {
                fs::rename(self.root, &previous)?;
            }
            fs::rename(&staged, self.root)?;
            Ok(())
        });
        match result {
            Ok(()) => self.recover(),
            Err(error) => {
                self.recover().map_err(|rollback| {
                    Error::failure(format!(
                        "스킬 설치 실패: {}. 이전 번들 복구 실패: {}.",
                        error.message, rollback.message
                    ))
                })?;
                Err(error)
            }
        }
    }

    fn stage(&self, staged: &Path, files: EmbeddedFiles, force: bool) -> Result<(), Error> {
        fs::create_dir(staged)?;
        let existing = require_directory(self.root)?;
        if existing {
            copy_contents(self.root, staged)?;
        }
        for &(relative, contents) in files {
            let path = checked_file(staged, relative)?;
            match file_state(&path, contents)? {
                FileState::Current => continue,
                FileState::Different if !force => {
                    return Err(conflict(&[self.root.join(relative)]));
                }
                FileState::Different => fs::remove_file(&path)?,
                FileState::Missing => {}
            }
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            let mut file = File::create_new(path)?;
            file.write_all(contents.as_bytes())?;
            file.sync_all()?;
        }
        if existing {
            fs::set_permissions(staged, fs::metadata(self.root)?.permissions())?;
        }
        Ok(())
    }
}

fn checked_file(root: &Path, relative: &str) -> Result<PathBuf, Error> {
    let _exists = require_directory(root)?;
    let path = root.join(relative);
    let mut parent = path.parent();
    while let Some(dir) = parent.filter(|dir| *dir != root) {
        let _exists = require_directory(dir)?;
        parent = dir.parent();
    }
    Ok(path)
}

#[cfg(unix)]
fn create_staging(path: &Path) -> io::Result<()> {
    use std::os::unix::fs::DirBuilderExt;
    fs::DirBuilder::new().mode(0o700).create(path)
}

#[cfg(not(unix))]
fn create_staging(path: &Path) -> io::Result<()> {
    fs::create_dir(path)
}

fn require_directory(path: &Path) -> Result<bool, Error> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => Ok(true),
        Ok(_) => Err(Error::failure(format!(
            "스킬 경로를 디렉터리로 쓸 수 없습니다: {}",
            path.display()
        ))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error.into()),
    }
}

fn copy_contents(source: &Path, destination: &Path) -> io::Result<()> {
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        let from = entry.path();
        let to = destination.join(entry.file_name());
        if kind.is_symlink() {
            copy_link(&from, &to, kind)?;
        } else if kind.is_dir() {
            fs::create_dir(&to)?;
            copy_contents(&from, &to)?;
            fs::set_permissions(&to, entry.metadata()?.permissions())?;
        } else if kind.is_file() {
            let _bytes = fs::copy(&from, &to)?;
        } else {
            return Err(io::Error::other(format!(
                "unsupported skill file: {}",
                from.display()
            )));
        }
    }
    Ok(())
}

#[cfg(unix)]
fn copy_link(from: &Path, to: &Path, _kind: fs::FileType) -> io::Result<()> {
    std::os::unix::fs::symlink(fs::read_link(from)?, to)
}

#[cfg(windows)]
fn copy_link(from: &Path, to: &Path, kind: fs::FileType) -> io::Result<()> {
    use std::os::windows::fs::{FileTypeExt, symlink_dir, symlink_file};
    let target = fs::read_link(from)?;
    if kind.is_symlink_dir() {
        symlink_dir(target, to)
    } else {
        symlink_file(target, to)
    }
}

enum FileState {
    Current,
    Missing,
    Different,
}

fn file_state(path: &Path, contents: &str) -> Result<FileState, Error> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => {
            let len = contents.len() as u64;
            if metadata.len() != len {
                return Ok(FileState::Different);
            }
            let mut existing = Vec::with_capacity(contents.len());
            let _bytes = File::open(path)?.take(len + 1).read_to_end(&mut existing)?;
            if existing == contents.as_bytes() {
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

#[cfg(test)]
mod tests {
    use super::{Bundle, fs, install};

    fn root(name: &str) -> std::path::PathBuf {
        let root = std::env::temp_dir().join(format!("krill-bundle-{name}-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        root
    }

    #[cfg(unix)]
    #[test]
    fn failed_bundle_write_preserves_previous_files() {
        const FILES: &[(&str, &str)] = &[("SKILL.md", "new"), ("references/info.md", "new info")];
        let root = root("failed");
        let bundle = root.join("sample");
        fs::create_dir(&bundle).unwrap();
        fs::write(bundle.join("SKILL.md"), "old").unwrap();
        std::os::unix::fs::symlink(root.join("missing"), bundle.join("references")).unwrap();
        let result = install(&[(bundle.clone(), FILES)], true);
        let installed = fs::read_to_string(bundle.join("SKILL.md")).unwrap();
        fs::remove_dir_all(&root).unwrap();
        assert!(result.is_err());
        assert_eq!(installed, "old");
    }

    #[test]
    fn interrupted_bundle_swap_restores_previous_before_conflict_check() {
        const FILES: &[(&str, &str)] = &[("SKILL.md", "new")];
        let root = root("interrupted");
        let target = root.join("sample");
        let bundle = Bundle::new(&target).unwrap();
        let previous = bundle.transaction.join("previous");
        fs::create_dir_all(&previous).unwrap();
        fs::write(previous.join("SKILL.md"), "old").unwrap();
        fs::create_dir(bundle.transaction.join("staged")).unwrap();
        let result = install(&[(target.clone(), FILES)], false);
        assert!(result.is_err());
        assert_eq!(fs::read_to_string(target.join("SKILL.md")).unwrap(), "old");
        assert!(!bundle.transaction.exists());
        fs::remove_dir_all(&root).unwrap();
    }
}
