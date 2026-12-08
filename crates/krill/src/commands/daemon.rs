// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/server.rs, Apache-2.0.

use std::io;
use std::thread;
use std::time::{Duration, Instant};

use clap::Subcommand;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, DaemonInfoResult, Empty};

use super::{DAEMON_ABSENT, Error, call, empty};
use crate::{output, platform};

const STOP_TIMEOUT: Duration = Duration::from_secs(10);
const POLL: Duration = Duration::from_millis(25);

#[derive(Clone, Copy, Subcommand)]
pub(super) enum Action {
    #[command(about = "실행 중인 데몬을 조회합니다.")]
    Info,
    #[command(about = "실행 중인 데몬을 종료합니다.")]
    Stop,
    #[command(about = "터미널을 유지한 채 데몬을 다시 시작합니다.")]
    Restart,
}

pub(super) fn execute(mut options: ConnectOptions, action: Action) -> Result<(), Error> {
    options.autostart = matches!(action, Action::Restart);
    let client = Client::connect(&options).map_err(connection_error)?;
    match action {
        Action::Info => output::daemon(&info(&client)?, false),
        Action::Stop => {
            stop(&client)?;
            output::line(format_args!("데몬 종료를 요청했습니다"))
        }
        Action::Restart => {
            let pid = info(&client)?.pid;
            stop(&client)?;
            drop(client);
            wait_for_exit(pid)?;
            output::daemon(&info(&Client::connect(&options)?)?, false)
        }
    }
}

pub(super) fn doctor(mut options: ConnectOptions, as_json: bool) -> Result<(), Error> {
    options.autostart = false;
    let info = match Client::connect(&options).and_then(|client| {
        client.call_with_timeout(api::DAEMON_INFO, &Empty {}, options.connect_timeout)
    }) {
        Ok(info) => info,
        Err(error @ ClientError::Unsupported) => return Err(error.into()),
        Err(error) => {
            if platform::core_locked(&options.paths.core_lock)? {
                return Err(Error::failure(
                    "응답 없는 데몬이 core.lock을 잡고 있습니다. 데몬 로그와 프로세스를 확인한 뒤 데몬을 재시작하세요",
                ));
            }
            return Err(connection_error(error));
        }
    };
    output::daemon(&info, as_json)?;
    let mut issues = Vec::new();
    for holder in &info.holders {
        if holder.terms == 0 {
            issues.push(format!(
                "PID {} holder에 터미널이 없습니다. 잠시 기다려도 남아 있으면 holder 로그를 확인하세요",
                holder.pid
            ));
        }
        if holder.build_id != info.build_id && !holder.draining {
            issues.push(format!(
                "이전 빌드 {}의 holder PID {}가 정리 중 상태가 아닙니다. 데몬과 holder 로그를 확인한 뒤 데몬을 재시작하세요",
                holder.build_id, holder.pid
            ));
        }
    }
    if issues.is_empty() {
        Ok(())
    } else {
        Err(Error::failure(issues.join("\nkrill: ")))
    }
}

fn info(client: &Client) -> Result<DaemonInfoResult, Error> {
    call(client, api::DAEMON_INFO, &Empty {})
}

fn stop(client: &Client) -> Result<(), Error> {
    empty(client, api::DAEMON_STOP, &Empty {})
}

fn connection_error(error: ClientError) -> Error {
    match error {
        ClientError::Io(ref io_error)
            if matches!(
                io_error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
            ) =>
        {
            Error::failure(DAEMON_ABSENT)
        }
        _ => error.into(),
    }
}

fn wait_for_exit(pid: u32) -> Result<(), Error> {
    let deadline = Instant::now() + STOP_TIMEOUT;
    while platform::process_exists(pid)? {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            return Err(Error::failure(format!(
                "데몬 PID {pid}가 10초 안에 종료되지 않았습니다. 데몬 로그를 확인하세요"
            )));
        }
        thread::sleep(remaining.min(POLL));
    }
    Ok(())
}
