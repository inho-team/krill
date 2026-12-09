use std::io::{self, Write};

use clap::{Args, Subcommand, ValueEnum};
use jiff::ZonedDateTime;
use krill_protocol::bots::{
    self as wire, AgendaListResult, AgendaResult, Empty, Patch, WireAgendaItem, WireAgendaKind,
};

use super::request::{key, mutate, name, next, optional, read};
use super::{Error, when};
use crate::output;

/// Days `krill agenda list` covers when no range is given.
const DEFAULT_DAYS: i64 = 7;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "일정을 더합니다.")]
    Add(Add),
    #[command(about = "일정과 티켓 마감을 시간순으로 표시합니다. 기본은 오늘부터 7일입니다.")]
    List(List),
    #[command(about = "일정 하나를 표시합니다.")]
    Show { id: i64 },
    #[command(about = "일정을 바꿉니다.")]
    Update(Update),
    #[command(about = "일정을 지웁니다.")]
    Rm { id: i64 },
}

#[derive(Args)]
pub(super) struct Add {
    #[arg(long, help = "제목입니다.")]
    title: String,
    #[arg(long, help = "시작 시각입니다 (예: today 15:00, 2026-12-10T15:00).")]
    at: String,
    #[arg(long, help = "끝 시각입니다.")]
    end: Option<String>,
    #[arg(long, value_enum, help = "종류입니다. 기본값은 event입니다.")]
    kind: Option<Kind>,
    #[arg(
        long,
        allow_hyphen_values = true,
        help = "알림 시각입니다. -15m처럼 시작 기준으로도 씁니다. 여러 번 줄 수 있습니다."
    )]
    remind: Vec<String>,
    #[arg(long, help = "연결할 티켓 번호입니다.")]
    ticket: Option<i64>,
    #[arg(long, help = "메모입니다.")]
    note: Option<String>,
    #[arg(long, help = "하루 종일 일정입니다.")]
    all_day: bool,
}

#[derive(Args)]
pub(super) struct List {
    #[arg(long, conflicts_with = "today", help = "이 시각부터 표시합니다.")]
    from: Option<String>,
    #[arg(long, conflicts_with = "today", help = "이 시각 전까지 표시합니다.")]
    to: Option<String>,
    #[arg(long, help = "오늘 일정만 표시합니다.")]
    today: bool,
}

#[derive(Args)]
pub(super) struct Update {
    id: i64,
    #[arg(long, help = "새 제목입니다.")]
    title: Option<String>,
    #[arg(long, help = "새 시작 시각입니다.")]
    at: Option<String>,
    #[arg(long, conflicts_with = "no_end", help = "새 끝 시각입니다.")]
    end: Option<String>,
    #[arg(long, help = "끝 시각을 지웁니다.")]
    no_end: bool,
    #[arg(long, value_enum, help = "새 종류입니다.")]
    kind: Option<Kind>,
    #[arg(
        long,
        allow_hyphen_values = true,
        help = "알림 시각을 이 목록으로 바꿉니다. -15m처럼 시작 기준으로도 씁니다."
    )]
    remind: Vec<String>,
    #[arg(long, help = "알림을 모두 지웁니다.", conflicts_with = "remind")]
    no_remind: bool,
    #[arg(long, help = "새 메모입니다.")]
    note: Option<String>,
    #[arg(long, help = "하루 종일 일정인지 정합니다 (true 또는 false).")]
    all_day: Option<bool>,
}

#[derive(Clone, Copy, ValueEnum)]
enum Kind {
    Event,
    Deadline,
    Reminder,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    // Requests are built before connecting so that argument errors never start a daemon.
    match action {
        Action::Add(args) => {
            let request = add_request(args, &when::now())?;
            show_item(&mutate(wire::AGENDA_ADD, &request)?, json)
        }
        Action::List(args) => {
            let request = list_request(&args, &when::now())?;
            show_list(&read(wire::AGENDA_LIST, &request)?, json)
        }
        Action::Show { id } => show_item(&read(wire::AGENDA_SHOW, &wire::AgendaId { id })?, json),
        Action::Update(args) => {
            let request = update_request(args, &when::now())?;
            show_item(&mutate(wire::AGENDA_UPDATE, &request)?, json)
        }
        Action::Rm { id } => {
            let request = wire::AgendaRm { key: key(), id };
            let result: Empty = mutate(wire::AGENDA_RM, &request)?;
            if json {
                return output::ok(&result, true);
            }
            next(&mut io::stdout().lock(), result.next.as_deref())?;
            Ok(())
        }
    }
}

fn parse(text: &str, now: &ZonedDateTime) -> Result<i64, Error> {
    when::parse_when(text, now)
}

fn reminders(texts: &[String], start: i64, now: &ZonedDateTime) -> Result<Vec<i64>, Error> {
    texts
        .iter()
        .map(|text| when::parse_remind(text, start, now))
        .collect()
}

fn add_request(args: Add, now: &ZonedDateTime) -> Result<wire::AgendaAdd, Error> {
    let starts_at = parse(&args.at, now)?;
    Ok(wire::AgendaAdd {
        key: key(),
        title: args.title,
        kind: args.kind.map(wire_kind),
        starts_at,
        ends_at: args.end.map(|end| parse(&end, now)).transpose()?,
        all_day: args.all_day,
        reminders: reminders(&args.remind, starts_at, now)?,
        ticket_id: args.ticket,
        note: args.note,
    })
}

fn list_request(args: &List, now: &ZonedDateTime) -> Result<wire::AgendaList, Error> {
    if args.today {
        return Ok(wire::AgendaList {
            from: when::day_start(now, 0)?,
            to: when::day_start(now, 1)?,
        });
    }
    let from = match &args.from {
        Some(from) => parse(from, now)?,
        None => when::day_start(now, 0)?,
    };
    let to = match &args.to {
        Some(to) => parse(to, now)?,
        None => from.saturating_add(DEFAULT_DAYS * 24 * 60 * 60 * 1000),
    };
    Ok(wire::AgendaList { from, to })
}

fn update_request(args: Update, now: &ZonedDateTime) -> Result<wire::AgendaUpdate, Error> {
    let starts_at = args.at.as_deref().map(|at| parse(at, now)).transpose()?;
    let reminders = if args.no_remind {
        Some(Vec::new())
    } else if args.remind.is_empty() {
        None
    } else {
        Some(reminders(&args.remind, start_of(args.id, starts_at)?, now)?)
    };
    let ends_at = match (args.end, args.no_end) {
        (Some(end), _) => Patch::Set(parse(&end, now)?),
        (None, true) => Patch::Clear,
        (None, false) => Patch::Keep,
    };
    let request = wire::AgendaUpdate {
        key: key(),
        id: args.id,
        title: args.title,
        kind: args.kind.map(wire_kind),
        starts_at,
        ends_at,
        all_day: args.all_day,
        note: args.note,
        reminders,
    };
    if request.title.is_none()
        && request.kind.is_none()
        && request.starts_at.is_none()
        && request.ends_at.is_keep()
        && request.all_day.is_none()
        && request.note.is_none()
        && request.reminders.is_none()
    {
        return Err(Error::usage(
            "바꿀 항목을 하나 이상 지정하세요 (--title, --at, --end, --no-end, --kind, --remind, --no-remind, --note, --all-day)",
        ));
    }
    Ok(request)
}

/// Returns the start that relative reminders count back from: the new start, or the saved one.
fn start_of(id: i64, starts_at: Option<i64>) -> Result<i64, Error> {
    if let Some(at) = starts_at {
        return Ok(at);
    }
    let current: AgendaResult = read(wire::AGENDA_SHOW, &wire::AgendaId { id })?;
    Ok(current.item.starts_at)
}

const fn wire_kind(kind: Kind) -> WireAgendaKind {
    match kind {
        Kind::Event => WireAgendaKind::Event,
        Kind::Deadline => WireAgendaKind::Deadline,
        Kind::Reminder => WireAgendaKind::Reminder,
    }
}

/// Names an entry for people: its id, or the ticket a deadline comes from.
fn label(item: &WireAgendaItem) -> String {
    match (item.id, item.ticket_id) {
        (Some(id), _) => id.to_string(),
        (None, Some(ticket)) => format!("ticket#{ticket}"),
        (None, None) => "-".into(),
    }
}

fn show_item(result: &AgendaResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let item = &result.item;
    let reminders: Vec<_> = item.reminders.iter().map(|at| when::show(*at)).collect();
    let mut out = io::stdout().lock();
    writeln!(out, "id={}", label(item))?;
    writeln!(out, "title={}", item.title)?;
    writeln!(out, "kind={}", name(&item.kind))?;
    writeln!(out, "starts_at={}", when::show(item.starts_at))?;
    writeln!(out, "ends_at={}", when::show_optional(item.ends_at))?;
    writeln!(out, "all_day={}", item.all_day)?;
    writeln!(out, "reminders={}", reminders.join(","))?;
    writeln!(out, "ticket={}", optional(item.ticket_id))?;
    writeln!(out, "note={}", optional(item.note.as_deref()))?;
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_list(result: &AgendaListResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "번호\t시작\t끝\t종류\t제목")?;
    for item in &result.items {
        writeln!(
            out,
            "{}\t{}\t{}\t{}\t{}",
            label(item),
            when::show(item.starts_at),
            when::show_optional(item.ends_at),
            name(&item.kind),
            item.title,
        )?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}
