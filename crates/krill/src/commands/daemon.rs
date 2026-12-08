// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/server.rs, Apache-2.0.

use std::io::{self, Write};
use std::thread;
use std::time::{Duration, Instant};

use clap::Subcommand;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, DaemonInfoResult, Empty};

use super::{DAEMON_ABSENT, Error, RPC_TIMEOUT, call, empty};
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

pub(super) fn execute(
    mut options: ConnectOptions,
    action: Action,
    json: bool,
) -> Result<(), Error> {
    options.autostart = matches!(action, Action::Restart);
    let client = match Client::connect(&options) {
        Ok(client) => client,
        Err(ClientError::Mismatch { client, .. }) => {
            return execute_unversioned(&options, action, client, json);
        }
        Err(error) => return Err(connection_error(error)),
    };
    match action {
        Action::Info => output::daemon(&info(&client)?, json),
        Action::Stop => {
            stop(&client)?;
            stopped(json)
        }
        Action::Restart => {
            let old = info(&client)?;
            stop(&client)?;
            drop(client);
            restart(&options, &old, json)
        }
    }
}

fn execute_unversioned(
    options: &ConnectOptions,
    action: Action,
    protocol: u32,
    json: bool,
) -> Result<(), Error> {
    let client = Client::connect_unversioned(options).map_err(connection_error)?;
    match action {
        Action::Info => {
            if json {
                return output::ok(&client.daemon_info_unversioned(RPC_TIMEOUT)?, true);
            }
            let warning = report_mismatch(&client, protocol, true, RPC_TIMEOUT)?;
            let mut err = io::stderr().lock();
            writeln!(err, "krill: {warning}")?;
            Ok(())
        }
        Action::Stop => {
            client.daemon_stop_unversioned(RPC_TIMEOUT)?;
            stopped(json)
        }
        Action::Restart => {
            let old = client.daemon_info_unversioned(RPC_TIMEOUT)?.daemon;
            client.daemon_stop_unversioned(RPC_TIMEOUT)?;
            drop(client);
            restart(options, &old, json)
        }
    }
}

fn restart(options: &ConnectOptions, old: &DaemonInfoResult, json: bool) -> Result<(), Error> {
    let restarted = match wait_for_replacement(options, old)? {
        Some(info) => info,
        None => info(&Client::connect(options).map_err(connection_error)?)?,
    };
    if !json {
        output::daemon(&restarted, false)?;
    }
    if identity(old) == identity(&restarted) {
        return Err(Error::failure(format!(
            "데몬 PID {}의 기존 세대 {}가 계속 실행 중입니다. 데몬 로그를 확인하세요",
            old.pid, old.generation
        )));
    }
    output::ok(&restarted, json)
}

fn stopped(json: bool) -> Result<(), Error> {
    if json {
        output::ok(&Empty {}, true)
    } else {
        output::line(format_args!("데몬 종료를 요청했습니다"))
    }
}

pub(super) fn doctor(
    mut options: ConnectOptions,
    memory: bool,
    as_json: bool,
) -> Result<(), Error> {
    options.autostart = false;
    let timeout = options.connect_timeout;
    let client = match Client::connect(&options) {
        Ok(client) => client,
        Err(ClientError::Mismatch { client, .. }) => {
            let unversioned = Client::connect_unversioned(&options)
                .map_err(|error| doctor_error(error, &options))?;
            return Err(Error::failure(report_mismatch(
                &unversioned,
                client,
                !as_json,
                timeout,
            )?));
        }
        Err(error) => return Err(doctor_error(error, &options)),
    };
    if memory {
        let snapshot = client
            .call_with_timeout(api::DAEMON_MEMORY, &Empty {}, timeout)
            .map_err(|error| doctor_error(error, &options))?;
        return output::memory(&snapshot, as_json);
    }
    let check = || {
        client
            .call_with_timeout(api::DAEMON_INFO, &Empty {}, timeout)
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

fn report_mismatch(
    client: &Client,
    cli_protocol: u32,
    show_info: bool,
    timeout: Duration,
) -> Result<String, Error> {
    let info = client.daemon_info_unversioned(timeout)?;
    if show_info {
        output::daemon(&info.daemon, false)?;
        output::line(format_args!("데몬 protocol {}", info.protocol))?;
    }
    Ok(mismatch_warning(cli_protocol, info.protocol))
}

fn diagnose(
    current: &DaemonInfoResult,
    first: &DaemonInfoResult,
    as_json: bool,
) -> Result<(), Error> {
    if !as_json {
        output::daemon(current, false)?;
    }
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
        output::ok(current, as_json)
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
    empty(client, api::DAEMON_STOP, &Empty {}, false)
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
        ClientError::Mismatch { client, server } => Error::failure(server.map_or_else(
            || mismatch_warning(client, "알 수 없음"),
            |server| mismatch_warning(client, server),
        )),
        _ => error.into(),
    }
}

fn mismatch_warning(cli: u32, daemon: impl std::fmt::Display) -> String {
    format!(
        "데몬 버전이 CLI와 다릅니다(데몬 protocol {daemon}, CLI {cli}). `krill daemon restart`로 교체하세요"
    )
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
