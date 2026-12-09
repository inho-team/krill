use std::io::{self, Write};

use clap::{Args, Subcommand, ValueEnum};
use krill_protocol::bots::{
    self as wire, Empty, JobListResult, JobPauseAllResult, JobResult, JobRunResult, JobRunsResult,
    WireNotify,
};

use super::request::{key, mutate, name, next, optional, read};
use super::{Error, when};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "봇의 예약 작업을 만듭니다.")]
    Create(Create),
    #[command(about = "예약 작업 목록을 표시합니다.")]
    List {
        #[arg(long, help = "이 봇의 작업만 표시합니다.")]
        bot: Option<String>,
    },
    #[command(about = "예약 작업 하나를 표시합니다.")]
    Show { id: i64 },
    #[command(about = "예약 작업을 멈춥니다.")]
    Pause { id: i64 },
    #[command(about = "멈춘 예약 작업을 다시 켭니다. 멈춘 동안의 회차는 건너뜁니다.")]
    Resume { id: i64 },
    #[command(about = "예약 작업을 지금 한 번 실행합니다.")]
    Run { id: i64 },
    #[command(about = "예약 작업을 지웁니다.")]
    Rm { id: i64 },
    #[command(about = "예약 작업의 실행 기록을 최근 것부터 표시합니다.")]
    Runs {
        id: i64,
        #[arg(long, help = "표시할 기록 수입니다. 기본값은 20입니다.")]
        limit: Option<u32>,
    },
    #[command(about = "모든 예약 작업을 멈춥니다.")]
    PauseAll,
}

#[derive(Args)]
pub(super) struct Create {
    #[arg(
        long,
        help = "작업을 실행할 봇입니다. 봇 세션에서는 생략하면 그 봇입니다."
    )]
    bot: Option<String>,
    #[arg(long, help = "작업 이름입니다.")]
    name: String,
    #[arg(long, help = "일정입니다 (every 30m, 5필드 cron, ISO 시각, in 30m).")]
    schedule: String,
    #[arg(long, help = "봇에게 보낼 프롬프트입니다.")]
    prompt: String,
    #[arg(
        long,
        help = "작업 디렉터리 또는 worktree 선택자입니다. 기본은 봇 홈입니다."
    )]
    cwd: Option<String>,
    #[arg(long, value_enum, help = "알림 정책입니다. 기본값은 on-failure입니다.")]
    notify: Option<Notify>,
    #[arg(long, help = "놓친 회차를 실행하지 않습니다.")]
    no_catch_up: bool,
}

#[derive(Clone, Copy, ValueEnum)]
enum Notify {
    Always,
    OnFailure,
    Never,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    match action {
        Action::Create(args) => {
            let request = wire::JobCreate {
                key: key(),
                bot: args.bot,
                name: args.name,
                schedule: args.schedule,
                prompt: args.prompt,
                cwd: args.cwd,
                catch_up: !args.no_catch_up,
                notify: args.notify.map(wire_notify),
            };
            show_job(&mutate(wire::JOB_CREATE, &request)?, json)
        }
        Action::List { bot } => show_list(&read(wire::JOB_LIST, &wire::JobList { bot })?, json),
        Action::Show { id } => show_job(&read(wire::JOB_SHOW, &job_id(id))?, json),
        Action::Pause { id } => show_job(&mutate(wire::JOB_PAUSE, &job_id(id))?, json),
        Action::Resume { id } => show_job(&mutate(wire::JOB_RESUME, &job_id(id))?, json),
        Action::Run { id } => {
            let result: JobRunResult = mutate(wire::JOB_RUN, &job_id(id))?;
            show_fields(
                &result,
                &[("run_id", result.run_id)],
                result.next.as_deref(),
                json,
            )
        }
        Action::Rm { id } => {
            let result: Empty = mutate(wire::JOB_RM, &job_id(id))?;
            show_fields(&result, &[], result.next.as_deref(), json)
        }
        Action::Runs { id, limit } => {
            show_runs(&read(wire::JOB_RUNS, &wire::JobRuns { id, limit })?, json)
        }
        Action::PauseAll => {
            let request = wire::JobPauseAll { key: key() };
            let result: JobPauseAllResult = mutate(wire::JOB_PAUSE_ALL, &request)?;
            let paused = i64::from(result.paused);
            show_fields(&result, &[("paused", paused)], result.next.as_deref(), json)
        }
    }
}

fn job_id(id: i64) -> wire::JobId {
    wire::JobId { key: key(), id }
}

const fn wire_notify(notify: Notify) -> WireNotify {
    match notify {
        Notify::Always => WireNotify::Always,
        Notify::OnFailure => WireNotify::OnFailure,
        Notify::Never => WireNotify::Never,
    }
}

fn show_fields(
    result: &impl serde::Serialize,
    fields: &[(&str, i64)],
    hint: Option<&str>,
    json: bool,
) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    for (field, value) in fields {
        writeln!(out, "{field}={value}")?;
    }
    next(&mut out, hint)?;
    Ok(())
}

fn show_job(result: &JobResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let job = &result.job;
    let mut out = io::stdout().lock();
    writeln!(out, "id={}", job.id)?;
    writeln!(out, "bot={}", job.bot)?;
    writeln!(out, "name={}", job.name)?;
    writeln!(out, "schedule={}", job.schedule_text)?;
    writeln!(out, "enabled={}", job.enabled)?;
    writeln!(out, "next_run_at={}", when::show_optional(job.next_run_at))?;
    writeln!(out, "last_run_at={}", when::show_optional(job.last_run_at))?;
    writeln!(
        out,
        "last_status={}",
        optional(job.last_status.as_ref().map(name))
    )?;
    writeln!(out, "failure_streak={}", job.failure_streak)?;
    writeln!(out, "catch_up={}", job.catch_up)?;
    writeln!(out, "notify={}", name(&job.notify))?;
    writeln!(out, "cwd={}", optional(job.cwd.as_deref()))?;
    writeln!(out, "created_by={}", job.created_by)?;
    writeln!(out, "prompt={}", job.prompt)?;
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_list(result: &JobListResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "번호\t봇\t이름\t일정\t켜짐\t다음 실행\t마지막 결과")?;
    for job in &result.jobs {
        writeln!(
            out,
            "{}\t{}\t{}\t{}\t{}\t{}\t{}",
            job.id,
            job.bot,
            job.name,
            job.schedule_text,
            job.enabled,
            when::show_optional(job.next_run_at),
            optional(job.last_status.as_ref().map(name)),
        )?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_runs(result: &JobRunsResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "번호\t상태\t시작\t끝\t터미널\t요약")?;
    for run in &result.runs {
        writeln!(
            out,
            "{}\t{}\t{}\t{}\t{}\t{}",
            run.id,
            name(&run.status),
            when::show(run.started_at),
            when::show_optional(run.ended_at),
            optional(run.terminal),
            optional(run.summary.as_deref().map(one_line)),
        )?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

/// Keeps a multi-line summary on one table row.
fn one_line(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}
