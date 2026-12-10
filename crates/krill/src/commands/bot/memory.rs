use std::io::{self, Write};
use std::time::Duration;

use clap::{ArgGroup, Args, Subcommand, ValueEnum};
use jiff::Timestamp;
use krill_protocol::bots::{
    self as wire, MemoryLogResult, MemoryProposeResult, MemoryShowResult, RecallResult, WireOp,
    WireProposal, WireSection,
};

use super::{call, key};
use crate::commands::Error;
use crate::commands::request::{mutate, read};
use crate::output;

const RECALL_TIMEOUT: Duration = Duration::from_secs(70);

#[derive(Subcommand)]
pub(in crate::commands) enum MemoryAction {
    #[command(about = "봇 메모리와 대기 중인 제안을 표시합니다.")]
    Show {
        #[arg(long, help = "조회할 봇의 이름입니다.")]
        bot: Option<String>,
    },
    #[command(about = "봇의 작업 기록에 한 줄을 더합니다.")]
    Log {
        #[arg(value_name = "TEXT")]
        text: String,
        #[arg(long, help = "기록할 봇의 이름입니다.")]
        bot: Option<String>,
    },
    #[command(about = "봇의 업무 선호도나 프로세스 변경을 제안합니다.")]
    Propose(Propose),
}

#[derive(Args)]
#[command(group(ArgGroup::new("operation").required(true).args(["add", "replace", "remove"])))]
pub(in crate::commands) struct Propose {
    #[arg(long, value_enum, help = "변경할 절을 지정합니다.")]
    section: Section,
    #[arg(long, value_name = "TEXT", help = "추가할 항목입니다.")]
    add: Option<String>,
    #[arg(long, value_names = ["N", "TEXT"], num_args = 2, help = "항목 번호와 새 내용입니다.")]
    replace: Option<Vec<String>>,
    #[arg(long, value_name = "N", help = "삭제할 항목의 번호입니다.")]
    remove: Option<u32>,
    #[arg(long, help = "변경을 제안할 봇의 이름입니다.")]
    bot: Option<String>,
}

#[derive(Clone, Copy, ValueEnum)]
enum Section {
    Pref,
    Process,
}

#[derive(Args)]
pub(in crate::commands) struct RecallArgs {
    #[arg(
        value_name = "QUERY",
        required_unless_present = "around",
        help = "검색어입니다."
    )]
    query: Option<String>,
    #[arg(long, help = "표시할 결과 수입니다. 기본 10개, 최대 50개입니다.")]
    limit: Option<u32>,
    #[arg(
        long,
        value_name = "기간",
        help = "이 기간 안의 기록을 검색합니다. 예: 30d, 12h."
    )]
    since: Option<String>,
    #[arg(
        long,
        value_name = "ID",
        requires = "around",
        help = "앞뒤 대화를 조회할 세션입니다."
    )]
    session: Option<String>,
    #[arg(
        long,
        requires = "session",
        allow_negative_numbers = true,
        help = "RFC3339 시각 또는 Unix 밀리초입니다."
    )]
    around: Option<String>,
    #[arg(long, help = "검색할 봇의 이름입니다.")]
    bot: Option<String>,
}

pub(super) fn execute(action: MemoryAction, json: bool) -> Result<(), Error> {
    match action {
        MemoryAction::Show { bot } => show(
            &read(wire::BOT_MEMORY_SHOW, &wire::MemoryShow { key: key(), bot })?,
            json,
        ),
        MemoryAction::Log { text, bot } => {
            let result: MemoryLogResult = mutate(
                wire::BOT_MEMORY_LOG,
                &wire::MemoryLog {
                    key: key(),
                    bot,
                    text,
                },
            )?;
            if json {
                output::ok(&result, true)
            } else {
                output::line(format_args!("{}", result.line))
            }
        }
        MemoryAction::Propose(args) => {
            let request = args.request()?;
            let result: MemoryProposeResult = mutate(wire::BOT_MEMORY_PROPOSE, &request)?;
            if json {
                output::ok(&result, true)
            } else if let Some(proposal) = result.proposal {
                output::line(format_args!(
                    "사용자 승인 대기 중인 제안은 #{}입니다.",
                    proposal.id
                ))
            } else {
                output::line(format_args!("봇 메모리를 변경했습니다."))
            }
        }
    }
}

impl Propose {
    fn request(self) -> Result<wire::MemoryPropose, Error> {
        let (op, index, text) = match (self.add, self.replace.as_deref(), self.remove) {
            (Some(text), None, None) => (WireOp::Add, None, Some(text)),
            (None, Some([number, text]), None) => (
                WireOp::Replace,
                Some(item_number(number.parse().ok())?),
                Some(text.clone()),
            ),
            (None, None, Some(number)) => (WireOp::Remove, Some(item_number(Some(number))?), None),
            _ => {
                return Err(Error::usage(
                    "--add, --replace, --remove 중 하나를 지정하세요.",
                ));
            }
        };
        Ok(wire::MemoryPropose {
            key: key(),
            bot: self.bot,
            section: match self.section {
                Section::Pref => WireSection::Pref,
                Section::Process => WireSection::Process,
            },
            op,
            index,
            text,
        })
    }
}

fn item_number(number: Option<u32>) -> Result<u32, Error> {
    number
        .filter(|&number| number > 0)
        .ok_or_else(|| Error::usage("항목 번호는 1 이상의 정수로 지정하세요."))
}

fn show(result: &MemoryShowResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    write!(out, "{}", result.text)?;
    if !result.text.is_empty() && !result.text.ends_with('\n') {
        writeln!(out)?;
    }
    if let Some(reason) = &result.broken {
        writeln!(out, "메모리 파일을 해석할 수 없습니다. {reason}")?;
    }
    if !result.pending.is_empty() {
        writeln!(out, "대기 중인 제안")?;
        for proposal in &result.pending {
            writeln!(out, "{}", proposal_line(proposal))?;
        }
    }
    out.flush()?;
    Ok(())
}

fn proposal_line(proposal: &WireProposal) -> String {
    let section = match proposal.section {
        WireSection::Pref => "업무 선호도",
        WireSection::Process => "업무 프로세스",
    };
    let op = match proposal.op {
        WireOp::Add => "추가",
        WireOp::Replace => "교체",
        WireOp::Remove => "삭제",
    };
    let body = proposal
        .text
        .as_deref()
        .or(proposal.target_text.as_deref())
        .unwrap_or_default();
    format!("#{} {section} {op} {body}", proposal.id)
}

pub(super) fn recall(args: RecallArgs, json: bool) -> Result<(), Error> {
    let request = wire::Recall {
        key: key(),
        bot: args.bot,
        query: args.query.unwrap_or_default(),
        limit: args.limit,
        since_ms: args.since.as_deref().map(parse_since).transpose()?,
        session: args.session,
        around_ms: args.around.as_deref().map(parse_around).transpose()?,
    };
    let result: RecallResult = call(wire::BOT_RECALL, &request, RECALL_TIMEOUT)?;
    if json {
        return output::ok(&result, true);
    }
    print_recall(&result)
}

fn parse_since(value: &str) -> Result<i64, Error> {
    let duration = value
        .strip_suffix('d')
        .map(|n| (n, 86_400_000))
        .or_else(|| value.strip_suffix('h').map(|n| (n, 3_600_000)));
    duration
        .filter(|(n, _)| n.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|(n, unit)| n.parse::<i64>().ok()?.checked_mul(unit))
        .and_then(|duration| Timestamp::now().as_millisecond().checked_sub(duration))
        .ok_or_else(|| Error::usage("--since는 일수나 시간으로 지정하세요. 예: 30d, 12h."))
}

fn parse_around(value: &str) -> Result<i64, Error> {
    let parsed = value
        .parse::<i64>()
        .ok()
        .and_then(|ms| Timestamp::from_millisecond(ms).ok())
        .or_else(|| value.parse::<Timestamp>().ok());
    parsed
        .map(Timestamp::as_millisecond)
        .ok_or_else(|| Error::usage("--around는 RFC3339 시각 또는 Unix 밀리초로 지정하세요."))
}

fn print_recall(result: &RecallResult) -> Result<(), Error> {
    let mut out = io::stdout().lock();
    for hit in &result.hits {
        writeln!(
            out,
            "{} · {} · {}",
            timestamp(hit.at),
            kind(&hit.kind),
            hit.session.as_deref().unwrap_or("-")
        )?;
        writeln!(out, "{}", hit.excerpt)?;
    }
    if let Some(expired) = &result.expired {
        writeln!(
            out,
            "원문 만료(보관본만 있음): {}개 세션, 가장 최근 {}",
            expired.sessions,
            timestamp(expired.latest_at)
        )?;
    }
    if result.truncated {
        writeln!(out, "더 오래된 세션은 읽지 않음(--since로 좁히기)")?;
    }
    out.flush()?;
    Ok(())
}

fn timestamp(at: i64) -> String {
    Timestamp::from_millisecond(at).map_or_else(|_| at.to_string(), |at| at.to_string())
}

fn kind(kind: &str) -> String {
    match kind {
        "home" => "홈 채팅".into(),
        "job" => "예약 작업".into(),
        "log" => "작업 기록".into(),
        kind => kind
            .strip_prefix("job ")
            .map_or_else(|| kind.to_owned(), |job| format!("예약 작업 {job}")),
    }
}
