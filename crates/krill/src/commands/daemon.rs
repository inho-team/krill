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
const PROBE_TIMEOUT: Duration = Duration::from_millis(250);
const HOLDER_GRACE: Duration = Duration::from_secs(2);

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
        Action::Restart => restart(&options, client),
    }
}

fn restart(options: &ConnectOptions, client: Client) -> Result<(), Error> {
    let old = info(&client)?;
    stop(&client)?;
    drop(client);

    let restarted = match wait_for_replacement(options, &old)? {
        Some(info) => info,
        None => info(&Client::connect(options).map_err(connection_error)?)?,
    };
    output::daemon(&restarted, false)?;
    if identity(&old) == identity(&restarted) {
        return Err(Error::failure(format!(
            "데몬 PID {}의 기존 세대 {}가 계속 실행 중입니다. 데몬 로그를 확인하세요",
            old.pid, old.generation
        )));
    }
    Ok(())
}

pub(super) fn doctor(mut options: ConnectOptions, as_json: bool) -> Result<(), Error> {
    options.autostart = false;
    let client = Client::connect(&options).map_err(|error| doctor_error(error, &options))?;
    let check = || {
        client
            .call_with_timeout(api::DAEMON_INFO, &Empty {}, options.connect_timeout)
            .map_err(|error| doctor_error(error, &options))
    };
    let first: DaemonInfoResult = check()?;
    if first.holders.iter().any(|holder| holder.terms == 0) {
        thread::sleep(HOLDER_GRACE);
        diagnose(&check()?, &first, as_json)
    } else {
        diagnose(&first, &first, as_json)
    }
}

fn diagnose(
    current: &DaemonInfoResult,
    first: &DaemonInfoResult,
    as_json: bool,
) -> Result<(), Error> {
    output::daemon(current, as_json)?;
    let mut issues = Vec::new();
    for holder in &current.holders {
        if holder.terms == 0
            && first.holders.iter().any(|old| {
                old.pid == holder.pid && old.build_id == holder.build_id && old.terms == 0
            })
        {
            issues.push(format!(
                "PID {} holder에 터미널이 없습니다. holder 로그를 확인하세요",
                holder.pid
            ));
        }
        if holder.build_id != current.build_id && !holder.draining {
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

fn doctor_error(error: ClientError, options: &ConnectOptions) -> Error {
    if unresponsive(&error) {
        match platform::core_locked(&options.paths.core_lock) {
            Ok(true) => {
                return Error::failure(
                    "응답 없는 데몬이 core.lock을 잡고 있습니다. 데몬 로그와 프로세스를 확인한 뒤 데몬을 재시작하세요",
                );
            }
            Ok(false) => {}
            Err(lock_error) => {
                return Error::failure(format!(
                    "core.lock 상태를 확인하지 못했습니다 ({lock_error})"
                ));
            }
        }
    }
    connection_error(error)
}

fn unresponsive(error: &ClientError) -> bool {
    match error {
        ClientError::Timeout | ClientError::DaemonExited => true,
        ClientError::Io(error) => matches!(
            error.kind(),
            io::ErrorKind::NotFound
                | io::ErrorKind::ConnectionRefused
                | io::ErrorKind::ConnectionReset
                | io::ErrorKind::ConnectionAborted
                | io::ErrorKind::TimedOut
                | io::ErrorKind::BrokenPipe
        ),
        _ => false,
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
        ClientError::Io(ref error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::ConnectionRefused
            ) =>
        {
            Error::failure(DAEMON_ABSENT)
        }
        ClientError::Mismatch { client, server } => {
            let server = server.map_or_else(|| "알 수 없음".into(), |version| version.to_string());
            Error::failure(format!(
                "데몬 버전이 CLI와 다릅니다 (데몬 프로토콜 {server}, CLI {client}). CLI와 같은 버전의 데몬으로 서비스를 재시작하거나 데몬 프로세스 종료 후 다시 실행하세요"
            ))
        }
        _ => error.into(),
    }
}

fn identity(info: &DaemonInfoResult) -> (u32, u64) {
    (info.pid, info.generation)
}

fn wait_for_replacement(
    options: &ConnectOptions,
    old: &DaemonInfoResult,
) -> Result<Option<DaemonInfoResult>, Error> {
    let mut probe = options.clone();
    probe.autostart = false;
    let deadline = Instant::now() + STOP_TIMEOUT;
    while platform::process_exists(old.pid)? {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        probe.connect_timeout = remaining.min(PROBE_TIMEOUT);
        if let Ok(client) = Client::connect(&probe) {
            let budget = deadline
                .saturating_duration_since(Instant::now())
                .min(PROBE_TIMEOUT);
            if let Ok(found) = client.call_with_timeout(api::DAEMON_INFO, &Empty {}, budget)
                && identity(&found) != identity(old)
            {
                return Ok(Some(found));
            }
        }
        thread::sleep(deadline.saturating_duration_since(Instant::now()).min(POLL));
    }
    Ok(None)
}
