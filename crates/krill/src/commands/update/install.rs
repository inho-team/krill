//! Downloads, verifies, and installs a release archive.

use std::env;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process;

use serde::{Deserialize, Serialize};

use sha2::{Digest, Sha256};

use super::fetch::Fetcher;
use super::release::{self, Release};
use crate::commands::Error;

const BINARIES: [&str; 2] = ["krill", "krill-daemon"];
const HELPER_APP: &str = "Krill Computer Use.app";
const HELPER_HASH: &str = ".computer-use.hash";

use super::transaction::{copy_synced, remove_file, sync_dir};

pub(super) fn binary_names() -> [String; 2] {
    BINARIES.map(|binary| format!("{binary}{}", env::consts::EXE_SUFFIX))
}

/// Downloads and verifies everything before the first live file is changed.
pub(super) fn prepare(
    fetcher: &Fetcher,
    release: &Release,
    target: &str,
    stage: &Path,
) -> Result<PathBuf, Error> {
    let name = release::archive_name(&release.tag, target);
    let archive_url = release.asset(&name)?;
    let sums_url = release.asset(release::SUMS)?;

    let sums = String::from_utf8_lossy(&fetcher.get(sums_url)?).into_owned();
    let expected = release::expected_sum(&sums, &name)
        .ok_or_else(|| Error::failure(format!("{}에 {name}의 체크섬이 없습니다", release::SUMS)))?;
    let archive = stage.join(&name);
    fetcher.download(archive_url, &archive)?;
    let actual = sha256(&archive)?;
    if actual != expected {
        return Err(Error::failure(format!(
            "{name}의 체크섬이 맞지 않습니다(기대 {expected}, 실제 {actual}). 설치하지 않았습니다"
        )));
    }
    let unpacked = stage.join("unpacked");
    fs::create_dir(&unpacked)?;
    extract(&archive, &unpacked)?;
    for binary in binary_names() {
        if !unpacked.join(&binary).is_file() {
            return Err(Error::failure(format!("{name}에 {binary}가 없습니다")));
        }
    }

    Ok(unpacked)
}

/// Deletes Windows binaries left behind while an old updater was still exiting.
pub(super) fn remove_leftovers(dir: &Path) {
    if !cfg!(windows) {
        return;
    }
    let Ok(entries) = dir.read_dir() else {
        return;
    };
    let prefixes = binary_names().map(|name| format!("{name}.old"));
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if prefixes.iter().any(|prefix| {
            name.strip_prefix(prefix).is_some_and(|suffix| {
                suffix.is_empty()
                    || suffix
                        .strip_prefix('.')
                        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
            })
        }) {
            drop(fs::remove_file(entry.path()));
        }
    }
}

fn sha256(path: &Path) -> Result<String, Error> {
    let mut file = File::open(path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        let Some(chunk) = buffer.get(..read).filter(|chunk| !chunk.is_empty()) else {
            break;
        };
        hasher.update(chunk);
    }
    let mut hex = String::with_capacity(64);
    for byte in hasher.finalize() {
        let _ = write!(hex, "{byte:02x}");
    }
    Ok(hex)
}

fn extract(archive: &Path, into: &Path) -> Result<(), Error> {
    let output = process::Command::new("tar")
        .arg("-xf")
        .arg(archive)
        .arg("-C")
        .arg(into)
        .stdin(process::Stdio::null())
        .output()
        .map_err(|error| tool_error("tar", &error))?;
    if output.status.success() {
        return Ok(());
    }
    Err(Error::failure(format!(
        "압축을 풀지 못했습니다 ({})",
        String::from_utf8_lossy(&output.stderr).trim()
    )))
}

pub(super) fn tool_error(tool: &str, error: &io::Error) -> Error {
    if error.kind() == io::ErrorKind::NotFound {
        return Error::failure(format!("{tool}를 찾을 수 없습니다. PATH를 확인하세요"));
    }
    Error::failure(format!("{tool}를 실행하지 못했습니다 ({error})"))
}

pub(super) fn replace(source: &Path, dest: &Path) -> io::Result<()> {
    // Windows refuses to overwrite a running executable but allows renaming it.
    if cfg!(windows) && dest.exists() {
        let mut old = dest.as_os_str().to_owned();
        old.push(format!(".old.{}", uuid::Uuid::new_v4()));
        fs::rename(dest, &old)?;
        let result = fs::rename(source, dest);
        if result.is_ok() {
            drop(fs::remove_file(old));
        }
        result
    } else {
        fs::rename(source, dest)
    }
}

/// Rollback information for the optional macOS helper and its installation fingerprint.
#[derive(Deserialize, Serialize)]
pub(super) struct Helper {
    installed: PathBuf,
    previous: PathBuf,
    had_app: bool,
    had_hash: bool,
}

impl Helper {
    pub(super) fn prepare(unpacked: &Path, stash: &Path) -> Result<Option<Self>, Error> {
        if !cfg!(target_os = "macos") || !unpacked.join(HELPER_APP).is_dir() {
            return Ok(None);
        }
        let installed = env::var_os("KRILL_COMPUTER_APP")
            .map(PathBuf::from)
            .or_else(|| env::home_dir().map(|home| home.join(".krill/apps").join(HELPER_APP)));
        let Some(installed) = installed else {
            return Ok(None);
        };
        let installed = std::path::absolute(installed)?;
        let apps = installed
            .parent()
            .ok_or_else(|| Error::failure("도우미 설치 경로가 잘못되었습니다"))?;
        let hash_file = apps.join(HELPER_HASH);
        let new_hash = sha256(&unpacked.join(HELPER_HASH)).ok();
        let had_app = installed.try_exists()?;
        if had_app && new_hash.is_some() && new_hash == sha256(&hash_file).ok() {
            return Ok(None);
        }
        let had_hash = hash_file.try_exists()?;
        if had_hash {
            copy_synced(&hash_file, &stash.join(HELPER_HASH))?;
        }
        Ok(Some(Self {
            previous: apps.join(format!(".krill-helper-{}", uuid::Uuid::new_v4())),
            installed,
            had_app,
            had_hash,
        }))
    }

    pub(super) fn activate(&self, unpacked: &Path) -> io::Result<()> {
        let apps = self.apps()?;
        fs::create_dir_all(apps)?;
        if self.had_app {
            fs::rename(&self.installed, &self.previous)?;
            sync_dir(apps)?;
        }
        fs::rename(unpacked.join(HELPER_APP), &self.installed)?;
        remove_file(&apps.join(HELPER_HASH))?;
        let hash = unpacked.join(HELPER_HASH);
        if hash.is_file() {
            fs::rename(hash, apps.join(HELPER_HASH))?;
        }
        sync_dir(apps)
    }

    pub(super) fn rollback(&self, stash: &Path) -> io::Result<()> {
        let apps = self.apps()?;
        if self.previous.try_exists()? {
            remove_app(&self.installed)?;
            fs::rename(&self.previous, &self.installed)?;
        } else if !self.had_app {
            remove_app(&self.installed)?;
        }
        let hash = apps.join(HELPER_HASH);
        if self.had_hash {
            let tmp = self.previous.with_extension("hash");
            remove_file(&tmp)?;
            copy_synced(&stash.join(HELPER_HASH), &tmp)?;
            fs::rename(tmp, hash)?;
        } else {
            remove_file(&hash)?;
        }
        if apps.is_dir() {
            sync_dir(apps)?;
        }
        Ok(())
    }

    pub(super) fn cleanup(&self) -> io::Result<()> {
        remove_app(&self.previous)
    }

    fn apps(&self) -> io::Result<&Path> {
        self.installed
            .parent()
            .ok_or_else(|| io::ErrorKind::InvalidInput.into())
    }
}

fn remove_app(path: &Path) -> io::Result<()> {
    match fs::remove_dir_all(path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error),
    }
}
