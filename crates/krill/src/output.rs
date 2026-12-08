// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/output.rs, Apache-2.0.

use std::fmt;
use std::io::{self, Write};

use krill_protocol::api::{AgentState, DaemonInfoResult, Event, LsResult, StatusResult, TermState};
use serde::Serialize;

use crate::commands::Error;

pub(crate) fn line(args: fmt::Arguments<'_>) -> Result<(), Error> {
    let mut out = io::stdout().lock();
    writeln!(out, "{args}")?;
    out.flush()?;
    Ok(())
}

pub(crate) fn json(value: &impl Serialize) -> Result<(), Error> {
    let mut out = io::stdout().lock();
    serde_json::to_writer(&mut out, value).map_err(|error| {
        if error.io_error_kind() == Some(io::ErrorKind::BrokenPipe) {
            io::Error::from(io::ErrorKind::BrokenPipe).into()
        } else {
            Error::failure(format!("JSON 출력을 쓰지 못했습니다 ({error})"))
        }
    })?;
    writeln!(out)?;
    out.flush()?;
    Ok(())
}

pub(crate) fn list(result: &LsResult, as_json: bool) -> Result<(), Error> {
    if as_json {
        return json(result);
    }
    let mut out = io::stdout().lock();
    writeln!(
        out,
        "ID\t라벨\tPID\t상태\t에이전트 상태\tHOLDER PID\tHOLDER 빌드"
    )?;
    for term in &result.terms {
        writeln!(
            out,
            "{}\t{}\t{}\t{}\t{}\t{}\t{}",
            term.id,
            term.label.as_deref().unwrap_or("-"),
            term.pid,
            terminal_state(term.state),
            agent_state(term.status),
            term.holder_pid,
            term.holder_build,
        )?;
    }
    out.flush()?;
    Ok(())
}

pub(crate) fn status(result: &StatusResult, as_json: bool) -> Result<(), Error> {
    if as_json {
        return json(result);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "ID\t에이전트 상태\t상태 번호")?;
    for &(id, state, seq) in &result.terms {
        writeln!(out, "{id}\t{}\t{seq}", agent_state(state))?;
    }
    out.flush()?;
    Ok(())
}

pub(crate) fn event(event: &Event, as_json: bool) -> Result<(), Error> {
    if as_json {
        return json(event);
    }
    match event {
        Event::Snapshot { terms } => line(format_args!("초기 상태 · 터미널 {}개", terms.len())),
        Event::Missed => line(format_args!(
            "이벤트 일부를 놓쳤습니다. 전체 상태를 다시 받습니다."
        )),
        Event::Created { id } => line(format_args!("{id} · 터미널 생성")),
        Event::Status { id, status, seq } => line(format_args!(
            "{id} · 에이전트 상태 {} ({seq})",
            agent_state(*status)
        )),
        Event::Exited {
            id,
            exit_code,
            exit_signal,
        } => line(format_args!(
            "{id} · 터미널 종료 (코드 {}, 시그널 {})",
            optional_number(*exit_code),
            optional_number(*exit_signal)
        )),
    }
}

pub(crate) fn daemon(info: &DaemonInfoResult, as_json: bool) -> Result<(), Error> {
    if as_json {
        return json(info);
    }
    let mut out = io::stdout().lock();
    writeln!(
        out,
        "데몬 PID {} · 빌드 {} · 세대 {}",
        info.pid, info.build_id, info.generation
    )?;
    for holder in &info.holders {
        let draining = if holder.draining {
            "정리 중"
        } else {
            "활성"
        };
        writeln!(
            out,
            "holder 빌드 {} · PID {} · 터미널 {}개 · {draining}",
            holder.build_id, holder.pid, holder.terms
        )?;
    }
    out.flush()?;
    Ok(())
}

fn terminal_state(state: TermState) -> &'static str {
    match state {
        TermState::Starting => "시작 중",
        TermState::Running => "실행 중",
        TermState::Exited => "종료",
        TermState::Unreachable => "연결 끊김",
    }
}

fn agent_state(state: Option<AgentState>) -> &'static str {
    match state {
        Some(AgentState::Working) => "작업 중",
        Some(AgentState::Blocked) => "입력 대기",
        Some(AgentState::Done) => "완료",
        Some(AgentState::Idle) => "유휴",
        None => "-",
    }
}

fn optional_number(value: Option<i32>) -> String {
    value.map_or_else(|| "-".into(), |number| number.to_string())
}
