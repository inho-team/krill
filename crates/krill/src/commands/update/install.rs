//! Downloads, verifies, and installs a release archive.

use std::env;
use std::fmt::Write as _;
use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process;

use sha2::{Digest, Sha256};

use super::fetch::Fetcher;
use super::release::{self, Release};
use crate::commands::Error;

const BINARIES: [&str; 2] = ["krill", "krill-daemon"];
const HELPER_APP: &str = "Krill Computer Use.app";
const HELPER_HASH: &str = ".computer-use.hash";

/// What an update changed besides the command-line binaries.
pub(super) struct Applied {
    pub(super) helper_replaced: bool,
}

/// Removes the staging directory however the update ends.
struct Stage(PathBuf);

impl Drop for Stage {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

/// Installs `release` for `target` into `dir`, leaving `dir` untouched on any
/// download or verification failure.
pub(super) fn apply(
    fetcher: &Fetcher,
    release: &Release,
    target: &str,
    dir: &Path,
) -> Result<Applied, Error> {
    let name = release::archive_name(&release.tag, target);
    let archive_url = release.asset(&name)?;
    let sums_url = release.asset(release::SUMS)?;

    let stage = Stage(dir.join(format!(".update.{}", process::id())));
    drop(fs::remove_dir_all(&stage.0));
    fs::create_dir_all(&stage.0)?;
    let sums = String::from_utf8_lossy(&fetcher.get(sums_url)?).into_owned();
    let expected = release::expected_sum(&sums, &name)
        .ok_or_else(|| Error::failure(format!("{}에 {name}의 체크섬이 없습니다", release::SUMS)))?;
    let archive = stage.0.join(&name);
    fetcher.download(archive_url, &archive)?;
    let actual = sha256(&archive)?;
    if actual != expected {
        return Err(Error::failure(format!(
            "{name}의 체크섬이 맞지 않습니다(기대 {expected}, 실제 {actual}). 설치하지 않았습니다"
        )));
    }
    let unpacked = stage.0.join("unpacked");
    fs::create_dir(&unpacked)?;
    extract(&archive, &unpacked)?;
    let binaries = BINARIES.map(|binary| format!("{binary}{}", env::consts::EXE_SUFFIX));
    for binary in &binaries {
        if !unpacked.join(binary).is_file() {
            return Err(Error::failure(format!("{name}에 {binary}가 없습니다")));
        }
    }

    for binary in &binaries {
        replace(&unpacked.join(binary), &dir.join(binary))?;
    }
    let helper_replaced = if cfg!(target_os = "macos") {
        install_helper(&unpacked, &stage.0)?
    } else {
        false
    };
    Ok(Applied { helper_replaced })
}

/// Deletes binaries a previous Windows update had to move aside while they ran.
pub(super) fn remove_leftovers(dir: &Path) {
    for binary in BINARIES {
        let old = dir.join(format!("{binary}{}.old", env::consts::EXE_SUFFIX));
        drop(fs::remove_file(old));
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

fn replace(source: &Path, dest: &Path) -> Result<(), Error> {
    // Windows refuses to overwrite a running executable but allows renaming it.
    if cfg!(windows) && dest.exists() {
        let mut old = dest.as_os_str().to_owned();
        old.push(".old");
        drop(fs::remove_file(&old));
        fs::rename(dest, &old)?;
    }
    fs::rename(source, dest)?;
    Ok(())
}

fn helper_location() -> Option<PathBuf> {
    match env::var_os("KRILL_COMPUTER_APP") {
        Some(app) => Some(PathBuf::from(app)),
        None => env::home_dir().map(|home| home.join(".krill/apps").join(HELPER_APP)),
    }
}

/// Replaces the computer use app only when its source fingerprint changed,
/// because an ad-hoc signed replacement loses its macOS permissions.
fn install_helper(unpacked: &Path, stage: &Path) -> Result<bool, Error> {
    let new_app = unpacked.join(HELPER_APP);
    let Some(installed) = helper_location() else {
        return Ok(false);
    };
    if !new_app.is_dir() {
        return Ok(false);
    }
    let apps = installed.parent().unwrap_or(stage);
    let hash_file = apps.join(HELPER_HASH);
    let new_hash = fs::read_to_string(unpacked.join(HELPER_HASH)).ok();
    if new_hash.is_some() && new_hash == fs::read_to_string(&hash_file).ok() && installed.is_dir() {
        return Ok(false);
    }
    fs::create_dir_all(apps)?;
    drop(fs::remove_file(&hash_file));
    let previous = stage.join("previous.app");
    if installed.exists() {
        fs::rename(&installed, &previous)?;
    }
    if let Err(error) = fs::rename(&new_app, &installed) {
        if previous.exists() {
            drop(fs::rename(&previous, &installed));
        }
        return Err(error.into());
    }
    if let Some(hash) = new_hash {
        fs::write(&hash_file, hash)?;
    }
    Ok(true)
}
