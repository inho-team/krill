//! `krill update`: installs the latest GitHub release over this installation.

use std::env;
use std::path::PathBuf;
use std::process::{Command, Stdio};

use clap::Args;
use krill_client::Client;
use serde::Serialize;

use super::{Error, options};
use crate::output;

mod fetch;
mod install;
mod release;

use fetch::Fetcher;
use release::Version;

const LATEST: &str = "https://api.github.com/repos/inho-team/krill/releases/latest";

#[derive(Args)]
pub(super) struct Update {
    #[arg(long, help = "설치하지 않고 새 버전이 있는지만 확인합니다.")]
    check: bool,
}

#[derive(Serialize)]
struct Checked {
    current: String,
    latest: String,
    update_available: bool,
}

#[derive(Serialize)]
struct Updated {
    from: String,
    to: String,
    helper_replaced: bool,
    daemon_restarted: bool,
}

pub(super) fn execute(args: &Update, json: bool) -> Result<(), Error> {
    let current = Version::parse(env!("CARGO_PKG_VERSION"))
        .ok_or_else(|| Error::failure("이 빌드의 버전을 해석할 수 없습니다"))?;
    let source = env::var("KRILL_UPDATE_API")
        .ok()
        .filter(|url| !url.is_empty());
    let fetcher = Fetcher::new(source.is_some());
    let body = fetcher
        .get_optional(source.as_deref().unwrap_or(LATEST))?
        .ok_or_else(|| Error::failure("아직 공개된 krill 릴리스가 없습니다"))?;
    let release = release::parse(&body)?;
    let update_available = release.version > current;
    if args.check || !update_available {
        return checked(
            &Checked {
                current: current.to_string(),
                latest: release.version.to_string(),
                update_available,
            },
            json,
        );
    }

    let target = release::target().ok_or_else(|| {
        Error::failure("이 플랫폼용 릴리스가 없습니다. scripts/install.sh로 직접 설치하세요")
    })?;
    let dir = install_dir()?;
    install::remove_leftovers(&dir);
    let daemon_running = daemon_running();
    let applied = install::apply(&fetcher, &release, target, &dir)?;
    if daemon_running {
        restart_daemon(&dir)?;
    }
    let updated = Updated {
        from: current.to_string(),
        to: release.version.to_string(),
        helper_replaced: applied.helper_replaced,
        daemon_restarted: daemon_running,
    };
    if json {
        return output::ok(&updated, true);
    }
    output::line(format_args!(
        "krill을 {} 버전으로 업데이트했습니다(이전 {})",
        updated.to, updated.from
    ))?;
    if updated.helper_replaced {
        output::line(format_args!(
            "Krill Computer Use가 바뀌었습니다. 시스템 설정에서 권한을 다시 확인하세요"
        ))?;
    }
    Ok(())
}

fn checked(result: &Checked, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    if result.update_available {
        output::line(format_args!(
            "새 버전 {}이 있습니다(현재 {}). krill update로 설치하세요",
            result.latest, result.current
        ))
    } else {
        output::line(format_args!(
            "최신 버전입니다(현재 {}, 최신 릴리스 {})",
            result.current, result.latest
        ))
    }
}

fn install_dir() -> Result<PathBuf, Error> {
    if let Some(dir) = env::var_os("KRILL_UPDATE_DIR").filter(|dir| !dir.is_empty()) {
        return Ok(PathBuf::from(dir));
    }
    let exe = env::current_exe()?;
    let exe = exe.canonicalize().unwrap_or(exe);
    exe.parent()
        .map(PathBuf::from)
        .ok_or_else(|| Error::failure("krill 실행 파일의 위치를 확인할 수 없습니다"))
}

fn daemon_running() -> bool {
    let Ok(mut options) = options() else {
        return false;
    };
    options.autostart = false;
    Client::connect_unversioned(&options).is_ok()
}

/// Restarts through the new CLI so the replacement speaks the new protocol.
fn restart_daemon(dir: &std::path::Path) -> Result<(), Error> {
    let cli = dir.join(format!("krill{}", env::consts::EXE_SUFFIX));
    let status = Command::new(&cli)
        .args(["daemon", "restart"])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .status()?;
    if status.success() {
        return Ok(());
    }
    Err(Error {
        next: Some("krill daemon restart".into()),
        ..Error::failure("새 바이너리는 설치했지만 데몬을 다시 시작하지 못했습니다")
    })
}
