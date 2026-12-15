use std::io::{self, Write};
use std::path::PathBuf;

use clap::{Args, Subcommand, ValueEnum};
use krill_protocol::bots::{
    self as wire, PARTY_ME, Patch, TicketListResult, TicketResult, WirePriority, WireTicket,
    WireTicketEvent, WireTicketStatus,
};
use krill_protocol::evidence::Evidence;

use super::request::{key, mutate, name, next, optional, read, read_file};
use super::{Error, when};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "티켓을 만듭니다.")]
    Create(Create),
    #[command(about = "티켓 목록을 표시합니다. 기본은 닫히지 않은 티켓입니다.")]
    List(List),
    #[command(about = "티켓과 이력을 표시합니다.")]
    Show { id: i64 },
    #[command(about = "티켓의 상태, 제목, 마감 등을 바꿉니다.")]
    Update(Update),
    #[command(about = "담당자를 정합니다. 봇 이름 또는 me를 씁니다.")]
    Assign { id: i64, who: String },
    #[command(about = "참조자를 더합니다. 생략하면 호출한 쪽입니다.")]
    Watch { id: i64, who: Option<String> },
    #[command(about = "참조자를 뺍니다. 생략하면 호출한 쪽입니다.")]
    Unwatch { id: i64, who: Option<String> },
    #[command(about = "댓글을 답니다.")]
    Comment {
        id: i64,
        #[arg(allow_hyphen_values = true)]
        text: String,
    },
    #[command(about = "orchestration run을 티켓에 연결합니다.")]
    LinkRun { id: i64, run: i64 },
    #[command(about = "봇이 끝낸 티켓을 직접 확인합니다.")]
    Confirm { id: i64 },
}

#[derive(Args)]
pub(super) struct Create {
    #[arg(long, help = "제목입니다.")]
    title: String,
    #[arg(long, conflicts_with = "body_file", help = "본문입니다.")]
    body: Option<String>,
    #[arg(long, help = "본문으로 쓸 파일입니다.")]
    body_file: Option<PathBuf>,
    #[arg(long, help = "담당자입니다. 봇 이름 또는 me를 씁니다.")]
    assignee: Option<String>,
    #[arg(long, value_delimiter = ',', help = "참조자를 쉼표로 나눠 씁니다.")]
    watch: Vec<String>,
    #[arg(long, help = "마감 시각입니다 (예: tomorrow 18:00).")]
    due: Option<String>,
    #[arg(long, value_enum, help = "우선순위입니다. 기본값은 normal입니다.")]
    priority: Option<Priority>,
}

#[derive(Args)]
pub(super) struct List {
    #[arg(long, value_enum, help = "이 상태의 티켓만 표시합니다.")]
    status: Option<Status>,
    #[arg(long, conflicts_with = "mine", help = "이 담당자의 티켓만 표시합니다.")]
    assignee: Option<String>,
    #[arg(long, help = "이 참조자의 티켓만 표시합니다.")]
    watching: Option<String>,
    #[arg(long, help = "사용자(me)가 담당한 티켓만 표시합니다.")]
    mine: bool,
    #[arg(long, help = "끝났거나 취소한 티켓도 표시합니다.")]
    all: bool,
}

#[derive(Args)]
pub(super) struct Update {
    id: i64,
    #[arg(long, value_enum, help = "새 상태입니다.")]
    status: Option<Status>,
    #[arg(long, help = "막힌 이유입니다. blocked에는 필요합니다.")]
    blocked_reason: Option<String>,
    #[arg(long, help = "새 제목입니다.")]
    title: Option<String>,
    #[arg(long, help = "새 본문입니다.")]
    body: Option<String>,
    #[arg(long, conflicts_with = "no_due", help = "새 마감 시각입니다.")]
    due: Option<String>,
    #[arg(long, help = "마감을 지웁니다.")]
    no_due: bool,
    #[arg(long, value_enum, help = "새 우선순위입니다.")]
    priority: Option<Priority>,
}

#[derive(Clone, Copy, ValueEnum)]
enum Status {
    Open,
    InProgress,
    Blocked,
    Done,
    Cancelled,
}

#[derive(Clone, Copy, ValueEnum)]
enum Priority {
    Low,
    Normal,
    High,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    // Requests are built before connecting so that argument errors never start a daemon.
    match action {
        Action::Create(args) => {
            let request = create_request(args)?;
            show_ticket(&mutate(wire::TICKET_CREATE, &request)?, json)
        }
        Action::List(args) => show_list(&read(wire::TICKET_LIST, &list_request(args))?, json),
        Action::Show { id } => show_ticket(&read(wire::TICKET_SHOW, &wire::TicketId { id })?, json),
        Action::Update(args) => {
            let request = update_request(args)?;
            show_ticket(&mutate(wire::TICKET_UPDATE, &request)?, json)
        }
        Action::Assign { id, who } => {
            let request = wire::TicketAssign {
                key: key(),
                id,
                assignee: Some(who),
            };
            show_ticket(&mutate(wire::TICKET_ASSIGN, &request)?, json)
        }
        Action::Watch { id, who } => watch(wire::TICKET_WATCH, id, who, json),
        Action::Unwatch { id, who } => watch(wire::TICKET_UNWATCH, id, who, json),
        Action::Comment { id, text } => {
            let request = wire::TicketComment {
                key: key(),
                id,
                body: text,
            };
            show_ticket(&mutate(wire::TICKET_COMMENT, &request)?, json)
        }
        Action::LinkRun { id, run } => {
            let request = wire::TicketLinkRun {
                key: key(),
                id,
                run_id: run,
            };
            show_ticket(&mutate(wire::TICKET_LINK_RUN, &request)?, json)
        }
        Action::Confirm { id } => {
            let request = wire::TicketConfirm { key: key(), id };
            show_ticket(&mutate(wire::TICKET_CONFIRM, &request)?, json)
        }
    }
}

fn watch(method: &str, id: i64, who: Option<String>, json: bool) -> Result<(), Error> {
    let request = wire::TicketWatch {
        key: key(),
        id,
        party: who,
    };
    show_ticket(&mutate(method, &request)?, json)
}

fn create_request(args: Create) -> Result<wire::TicketCreate, Error> {
    let body = match args.body_file {
        Some(path) => Some(read_file(&path)?),
        None => args.body,
    };
    Ok(wire::TicketCreate {
        key: key(),
        title: args.title,
        body,
        assignee: args.assignee,
        due_at: args
            .due
            .map(|due| when::parse_when(&due, &when::now()))
            .transpose()?,
        priority: args.priority.map(wire_priority),
        watchers: args.watch,
    })
}

fn list_request(args: List) -> wire::TicketList {
    wire::TicketList {
        status: args.status.map(wire_status),
        assignee: if args.mine {
            Some(PARTY_ME.into())
        } else {
            args.assignee
        },
        watcher: args.watching,
        include_closed: args.all,
    }
}

fn update_request(args: Update) -> Result<wire::TicketUpdate, Error> {
    if args.status.is_none()
        && args.blocked_reason.is_none()
        && args.title.is_none()
        && args.body.is_none()
        && args.due.is_none()
        && !args.no_due
        && args.priority.is_none()
    {
        return Err(Error::usage(
            "바꿀 항목을 하나 이상 지정하세요 (--status, --blocked-reason, --title, --body, --due, --no-due, --priority)",
        ));
    }
    let due_at = match (args.due, args.no_due) {
        (Some(due), _) => Patch::Set(when::parse_when(&due, &when::now())?),
        (None, true) => Patch::Clear,
        (None, false) => Patch::Keep,
    };
    Ok(wire::TicketUpdate {
        key: key(),
        id: args.id,
        title: args.title,
        body: args.body,
        status: args.status.map(wire_status),
        blocked_reason: args.blocked_reason,
        due_at,
        priority: args.priority.map(wire_priority),
    })
}

const fn wire_status(status: Status) -> WireTicketStatus {
    match status {
        Status::Open => WireTicketStatus::Open,
        Status::InProgress => WireTicketStatus::InProgress,
        Status::Blocked => WireTicketStatus::Blocked,
        Status::Done => WireTicketStatus::Done,
        Status::Cancelled => WireTicketStatus::Cancelled,
    }
}

const fn wire_priority(priority: Priority) -> WirePriority {
    match priority {
        Priority::Low => WirePriority::Low,
        Priority::Normal => WirePriority::Normal,
        Priority::High => WirePriority::High,
    }
}

fn show_ticket(result: &TicketResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let ticket = &result.ticket;
    let mut out = io::stdout().lock();
    writeln!(out, "id={}", ticket.id)?;
    writeln!(out, "title={}", ticket.title)?;
    writeln!(out, "status={}", name(&ticket.status))?;
    writeln!(out, "evidence={}", evidence(ticket))?;
    writeln!(out, "assignee={}", optional(ticket.assignee.as_deref()))?;
    writeln!(out, "priority={}", name(&ticket.priority))?;
    writeln!(out, "due={}", when::show_optional(ticket.due_at))?;
    writeln!(out, "watchers={}", ticket.watchers.join(","))?;
    writeln!(
        out,
        "blocked_reason={}",
        optional(ticket.blocked_reason.as_deref())
    )?;
    writeln!(out, "created_by={}", ticket.created_by)?;
    if !ticket.body.is_empty() {
        writeln!(out, "\n{}\n", ticket.body)?;
    }
    if !result.events.is_empty() {
        writeln!(out, "시각\t누가\t종류\t내용")?;
        for event in &result.events {
            writeln!(out, "{}", event_row(event))?;
        }
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

/// Returns the stored evidence name, or `-` when the ticket has none.
fn evidence(ticket: &WireTicket) -> &'static str {
    ticket.evidence.map_or("-", Evidence::as_str)
}

fn event_row(event: &WireTicketEvent) -> String {
    let detail = match (&event.body, &event.from, &event.to) {
        (Some(body), _, _) => body.clone(),
        (None, from, to) => format!(
            "{} -> {}",
            optional(from.as_deref()),
            optional(to.as_deref())
        ),
    };
    format!(
        "{}\t{}\t{}\t{detail}",
        when::show(event.at),
        event.actor,
        name(&event.kind)
    )
}

fn show_list(result: &TicketListResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "번호\t상태\t근거\t우선순위\t담당\t마감\t제목")?;
    for ticket in &result.tickets {
        writeln!(
            out,
            "{}\t{}\t{}\t{}\t{}\t{}\t{}",
            ticket.id,
            name(&ticket.status),
            evidence(ticket),
            name(&ticket.priority),
            optional(ticket.assignee.as_deref()),
            when::show_optional(ticket.due_at),
            ticket.title,
        )?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}
