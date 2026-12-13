// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli/output.rs, Apache-2.0.

use std::fmt;
use std::io::{self, Write};

use krill_protocol::api::{
    AgentState, DaemonInfoResult, DaemonMemoryResult, Event, LsResult, ProcessMemory, StatusResult,
    TermInfo, TermState,
};
use krill_protocol::size::SizeMode;
use serde::Serialize;
use std::process::ExitCode;

use crate::commands::Error;

const MEMORY_LIMIT_BYTES: u128 = 150_000_000;

pub(crate) fn line(args: fmt::Arguments<'_>) -> Result<(), Error> {
    let mut out = io::stdout().lock();
    writeln!(out, "{args}")?;
    out.flush()?;
    Ok(())
}

pub(crate) fn ok(result: &impl Serialize, as_json: bool) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Success<'a, T> {
        ok: bool,
        result: &'a T,
    }

    if as_json {
        json(&Success { ok: true, result })?;
    }
    Ok(())
}

pub(crate) fn fail(error: &Error, as_json: bool) -> ExitCode {
    if error.code == 0 {
        return ExitCode::SUCCESS;
    }
    if as_json && !error.usage {
        drop(json(&serde_json::json!({
            "ok": false,
            "error": {"code": error.kind, "message": error.message, "next": error.next},
        })));
        return ExitCode::FAILURE;
    }
    drop(writeln!(io::stderr().lock(), "krill: {}", error.message));
    ExitCode::from(error.code)
}

fn json(value: &impl Serialize) -> Result<(), Error> {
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
        return ok(result, true);
    }
    terms(&result.terms)
}

pub(crate) fn show(term: &TermInfo, as_json: bool) -> Result<(), Error> {
    if as_json {
        return ok(term, true);
    }
    terms(std::slice::from_ref(term))
}

fn terms(terms: &[TermInfo]) -> Result<(), Error> {
    let mut out = io::stdout().lock();
    writeln!(
        out,
        "ID\t라벨\tPID\t상태\t에이전트 상태\tHOLDER PID\tHOLDER 빌드"
    )?;
    for term in terms {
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
        return ok(result, true);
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
        return ok(event, true);
    }
    match event {
        Event::Doc { .. } | Event::SearchHits { .. } | Event::Lsp { .. } => Ok(()),
        Event::Snapshot { terms } => line(format_args!("초기 상태 · 터미널 {}개", terms.len())),
        Event::Missed => line(format_args!(
            "이벤트 일부를 놓쳤습니다. 전체 상태를 다시 받습니다."
        )),
        Event::Created { id } => line(format_args!("{id} · 터미널 생성")),
        Event::Layout { rev } => line(format_args!("공유 레이아웃 변경 ({rev})")),
        Event::Agent { id } => line(format_args!("{id} · 에이전트 정보 변경")),
        Event::Status { id, status, seq } => line(format_args!(
            "{id} · 에이전트 상태 {} ({seq})",
            agent_state(*status)
        )),
        Event::Size {
            id,
            size,
            cols,
            rows,
        } => line(format_args!(
            "{id} · 크기 {cols}x{rows} ({})",
            size_mode(size.mode)
        )),
        Event::UsageIndexed => line(format_args!("사용 기록 색인 완료")),
        Event::Usage { provider } => line(format_args!("{provider:?} 사용 한도 갱신")),
        Event::AgentUpdate { agent, running } => line(format_args!(
            "{} 업데이트 {}",
            agent.command(),
            if *running { "시작" } else { "끝남" }
        )),
        Event::Power { mode, active } => line(format_args!(
            "절전 방지 {} · {}",
            power_mode(*mode),
            if *active { "켜짐" } else { "꺼짐" }
        )),
        Event::Ticket { id } => line(format_args!("티켓 {id} 변경")),
        Event::Inbox { id } => line(format_args!("Inbox {id} 변경")),
        Event::FsChanged { root, .. } => line(format_args!("파일 변경 · {root}")),
        Event::GitWatchIncomplete { root } => line(format_args!("Git 감시 일부 실패 · {root}")),
        Event::GitChanged { root } => line(format_args!("git 변경 · {root}")),
        Event::GitJob { job, root } => line(format_args!("git 작업 {job} 끝남 · {root}")),
        Event::Job { id, run, status } => line(format_args!("작업 {id} · 실행 {run} · {status}")),
        Event::Bot { name } => line(format_args!("봇 {name} 변경")),
        Event::Exited {
            id,
            exit_code,
            exit_signal,
        } => line(format_args!(
            "{id} · 터미널 종료 (코드 {}, 시그널 {})",
            optional_number(*exit_code),
            optional_number(*exit_signal)
        )),
        Event::Wiki { kind, batch } => match batch {
            Some(batch) => line(format_args!("위키 {kind} (묶음 {batch})")),
            None => line(format_args!("위키 {kind}")),
        },
        Event::HostsChanged => line(format_args!("호스트 정보가 변경되었습니다.")),
        Event::WikiSynced { refs } => {
            line(format_args!("위키 참조 {}개를 동기화했습니다.", refs.len()))
        }
    }
}

pub(crate) fn reconnected(as_json: bool) -> Result<(), Error> {
    if as_json {
        ok(&serde_json::json!({ "type": "reconnected" }), true)
    } else {
        line(format_args!("데몬에 다시 연결했습니다"))
    }
}

pub(crate) fn daemon(info: &DaemonInfoResult, as_json: bool) -> Result<(), Error> {
    if as_json {
        return ok(info, true);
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

pub(crate) fn memory(snapshot: &DaemonMemoryResult, as_json: bool) -> Result<(), Error> {
    if as_json {
        return ok(snapshot, true);
    }
    let footprint = snapshot.total_footprint_kib.is_some()
        || snapshot.core.sample.footprint_kib.is_some()
        || snapshot
            .holders
            .iter()
            .any(|holder| holder.process.sample.footprint_kib.is_some());
    let (metric, total) = if footprint {
        ("Footprint", snapshot.total_footprint_kib)
    } else {
        ("PSS", snapshot.total_pss_kib)
    };

    let mut out = io::stdout().lock();
    writeln!(
        out,
        "프로세스 {:>8} {:>12} {:>16}",
        "PID",
        "RSS (KiB)",
        format!("{metric} (KiB)")
    )?;
    let row = |out: &mut io::StdoutLock<'_>, name, process: ProcessMemory| {
        let sample = process.sample;
        let measurement = if footprint {
            sample.footprint_kib
        } else {
            sample.pss_kib
        };
        writeln!(
            out,
            "{name:<8} {:>8} {:>12} {:>16}",
            process.pid,
            sample.rss_kib,
            memory_counter(measurement)
        )
    };
    row(&mut out, "core", snapshot.core)?;
    let mut rss = u128::from(snapshot.core.sample.rss_kib);
    for holder in &snapshot.holders {
        row(&mut out, "holder", holder.process)?;
        rss += u128::from(holder.process.sample.rss_kib);
    }
    writeln!(
        out,
        "합계     {:>8} {rss:>12} {:>16}",
        "-",
        memory_counter(total)
    )?;
    if let Some(total) = total {
        let bytes = u128::from(total) * 1024;
        let verdict = if bytes <= MEMORY_LIMIT_BYTES {
            "기준 이내"
        } else {
            "기준 초과"
        };
        writeln!(
            out,
            "{metric} 합계 {}.{:02} MB / 150 MB · {verdict}",
            bytes / 1_000_000,
            (bytes / 10_000) % 100
        )?;
    } else {
        writeln!(
            out,
            "{metric} 합계를 구할 수 없어 150 MB 기준과 비교할 수 없습니다."
        )?;
    }
    out.flush()?;
    Ok(())
}

fn memory_counter(value: Option<u64>) -> String {
    value.map_or_else(|| "-".into(), |number| number.to_string())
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

fn size_mode(mode: SizeMode) -> &'static str {
    match mode {
        SizeMode::Desktop => "데스크톱",
        SizeMode::PhoneDriving => "폰 조작 중",
        SizeMode::PhoneSized => "폰 크기",
    }
}

pub(crate) fn power_mode(mode: krill_protocol::power::PowerMode) -> &'static str {
    use krill_protocol::power::PowerMode;
    match mode {
        PowerMode::On => "항상(on)",
        PowerMode::Agent => "에이전트 작업 중(agent)",
        PowerMode::Off => "끔(off)",
    }
}
