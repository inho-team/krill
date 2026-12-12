//! `krill agent update`: checks and runs agent CLI self-updaters through the daemon.

use std::collections::BTreeSet;
use std::env;
use std::time::Duration;

use clap::{Args, ValueEnum};
use krill_client::Client;
use krill_client::events::Events;
use krill_protocol::agent_update::{
    AgentCli, CHECK, CheckParams, CheckResult, RUN, RunParams, UpdateAgent, UpdatePlan,
};
use krill_protocol::api::Event;
use serde::Serialize;

use crate::commands::{Error, options};
use crate::output;

/// Version probes and release lookups run in parallel but may each take seconds.
const CHECK_TIMEOUT: Duration = Duration::from_mins(1);
const RUN_TIMEOUT: Duration = Duration::from_secs(30);
/// Lines of updater output shown when an update fails.
const FAILURE_LINES: usize = 20;

#[derive(Args)]
pub(in crate::commands) struct Update {
    #[arg(long, help = "업데이트하지 않고 설치 버전과 최신 버전만 확인합니다.")]
    check: bool,
    #[arg(
        value_enum,
        help = "업데이트할 에이전트입니다. 생략하면 업데이트가 있는 에이전트 전부입니다."
    )]
    agents: Vec<Target>,
}

#[derive(Clone, Copy, ValueEnum)]
enum Target {
    Claude,
    Codex,
    Antigravity,
}

impl From<Target> for UpdateAgent {
    fn from(target: Target) -> Self {
        match target {
            Target::Claude => Self::Claude,
            Target::Codex => Self::Codex,
            Target::Antigravity => Self::Antigravity,
        }
    }
}

#[derive(Serialize)]
struct Report {
    agents: Vec<AgentCli>,
}

pub(in crate::commands) fn execute(args: Update, json: bool) -> Result<(), Error> {
    let options = options()?;
    let client = Client::connect(&options)?;
    let path = env::var("PATH").ok();
    let checked = check(&client, path.clone())?;
    if args.check {
        return show(&checked.agents, json);
    }
    let named: BTreeSet<UpdateAgent> = args.agents.into_iter().map(UpdateAgent::from).collect();
    let chosen: Vec<&AgentCli> = checked
        .agents
        .iter()
        .filter(|cli| {
            if named.is_empty() {
                cli.update_available
            } else {
                named.contains(&cli.agent)
            }
        })
        .collect();
    let mut events = Events::subscribe(&Client::connect(&options)?)?;
    let mut ran = false;
    for cli in chosen {
        match &cli.plan {
            Some(UpdatePlan::Run { .. }) => {
                let params = RunParams {
                    agent: cli.agent,
                    path: path.clone(),
                };
                let _started: AgentCli = client.call_with_timeout(RUN, &params, RUN_TIMEOUT)?;
                ran = true;
                if !json {
                    output::line(format_args!(
                        "{} 업데이트를 시작했습니다…",
                        cli.agent.command()
                    ))?;
                }
                wait(&mut events, &client, path.as_deref(), cli.agent)?;
            }
            Some(UpdatePlan::Manual { command }) if !json => {
                output::line(format_args!(
                    "{}은 패키지 관리자가 설치했습니다. 직접 실행하세요: {command}",
                    cli.agent.command()
                ))?;
            }
            None if !json && cli.binary.is_none() => {
                output::line(format_args!("{}이 PATH에 없습니다.", cli.agent.command()))?;
            }
            None if !json => {
                output::line(format_args!(
                    "{}의 설치 버전을 확인할 수 없습니다.",
                    cli.agent.command()
                ))?;
            }
            Some(UpdatePlan::Manual { .. }) | None => {}
        }
    }
    if !ran {
        if !json && named.is_empty() {
            output::line(format_args!("업데이트할 에이전트가 없습니다."))?;
        }
        return if json {
            show(&checked.agents, true)
        } else {
            Ok(())
        };
    }
    let finished = check(&client, path)?;
    if json {
        return show(&finished.agents, true);
    }
    for cli in finished.agents.iter().filter(|cli| cli.last_run.is_some()) {
        report_run(cli, &checked)?;
    }
    Ok(())
}

fn check(client: &Client, path: Option<String>) -> Result<CheckResult, Error> {
    Ok(client.call_with_timeout(CHECK, &CheckParams { path }, CHECK_TIMEOUT)?)
}

fn wait(
    events: &mut Events,
    client: &Client,
    path: Option<&str>,
    target: UpdateAgent,
) -> Result<(), Error> {
    loop {
        match events.next()? {
            Event::AgentUpdate {
                agent,
                running: false,
            } if agent == target => return Ok(()),
            // Events were dropped, so ask the daemon whether this run is still going.
            Event::Missed => {
                let current = check(client, path.map(str::to_owned))?;
                if !current
                    .agents
                    .iter()
                    .any(|cli| cli.agent == target && cli.running)
                {
                    return Ok(());
                }
            }
            _ => {}
        }
    }
}

fn report_run(cli: &AgentCli, before: &CheckResult) -> Result<(), Error> {
    let Some(run) = &cli.last_run else {
        return Ok(());
    };
    let started = before
        .agents
        .iter()
        .find(|previous| previous.agent == cli.agent)
        .and_then(|previous| previous.last_run.as_ref());
    if started.is_some_and(|previous| previous.finished_ms == run.finished_ms) {
        return Ok(());
    }
    let name = cli.agent.command();
    let version = |value: &Option<String>| value.clone().unwrap_or_else(|| "?".into());
    if run.updated {
        return output::line(format_args!(
            "{name}: {} → {} 업데이트했습니다.",
            version(&run.before),
            version(&run.after)
        ));
    }
    if run.exit_code == Some(0) && !run.timed_out && run.verification_error.is_none() {
        return output::line(format_args!(
            "{name}: 이미 최신입니다({}).",
            version(&run.after)
        ));
    }
    let reason = if run.timed_out {
        "시간 제한으로 중단했습니다".to_owned()
    } else if run.exit_code == Some(0) {
        run.verification_error.clone().unwrap_or_default()
    } else {
        format!(
            "종료 코드 {}",
            run.exit_code
                .map_or_else(|| "없음".into(), |code| code.to_string())
        )
    };
    output::line(format_args!("{name}: 업데이트하지 못했습니다({reason})."))?;
    let lines: Vec<&str> = run.output.lines().collect();
    for line in lines.iter().skip(lines.len().saturating_sub(FAILURE_LINES)) {
        output::line(format_args!("  {line}"))?;
    }
    Ok(())
}

fn show(agents: &[AgentCli], json: bool) -> Result<(), Error> {
    if json {
        return output::ok(
            &Report {
                agents: agents.to_vec(),
            },
            true,
        );
    }
    for cli in agents {
        let installed = cli.installed.as_deref().unwrap_or("-");
        let latest = cli.latest.as_deref().unwrap_or("-");
        let state = match (&cli.binary, cli.running, cli.update_available) {
            (None, _, _) => "설치 안 됨",
            (_, true, _) => "업데이트 중",
            (_, false, true) => "업데이트 있음",
            (_, false, false) if cli.latest.is_none() || cli.installed.is_none() => "알 수 없음",
            (_, false, false) => "최신",
        };
        output::line(format_args!(
            "{}\t설치 {installed}\t최신 {latest}\t{state}",
            cli.agent.command()
        ))?;
        if let (true, Some(UpdatePlan::Manual { command })) = (cli.update_available, &cli.plan) {
            output::line(format_args!("\t직접 실행: {command}"))?;
        }
        if let Some(error) = &cli.error {
            output::line(format_args!("\t확인 실패: {error}"))?;
        }
    }
    Ok(())
}
