use std::io::{self, Write};

use clap::Subcommand;
use krill_protocol::bots::{self as wire, InboxListResult, InboxResult};

use super::request::{key, mutate, name, next, optional, read};
use super::{Error, when};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "사용자 Inbox를 최근 것부터 표시합니다. 기본은 처리하지 않은 항목입니다.")]
    List {
        #[arg(long, help = "처리한 항목도 표시합니다.")]
        all: bool,
    },
    #[command(about = "Inbox 항목 하나를 표시합니다.")]
    Show { id: i64 },
    #[command(about = "Inbox 항목을 처리한 것으로 표시합니다.")]
    Done { id: i64 },
    #[command(about = "홉 제한으로 멈춘 메시지를 홉 0부터 다시 보냅니다.")]
    Resend { id: i64 },
}

pub(super) fn execute(action: &Action, json: bool) -> Result<(), Error> {
    match *action {
        Action::List { all } => {
            let request = wire::InboxList { include_done: all };
            show_list(&read(wire::INBOX_LIST, &request)?, json)
        }
        Action::Show { id } => show_item(&read(wire::INBOX_SHOW, &item_id(id))?, json),
        Action::Done { id } => show_item(&mutate(wire::INBOX_DONE, &item_id(id))?, json),
        Action::Resend { id } => show_item(&mutate(wire::INBOX_RESEND, &item_id(id))?, json),
    }
}

fn item_id(id: i64) -> wire::InboxId {
    wire::InboxId { key: key(), id }
}

/// Prints one Inbox item; `krill notify` shows its result the same way.
pub(super) fn show_item(result: &InboxResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let item = &result.item;
    let mut out = io::stdout().lock();
    writeln!(out, "id={}", item.id)?;
    writeln!(out, "kind={}", name(&item.kind))?;
    writeln!(out, "title={}", item.title)?;
    writeln!(out, "bot={}", optional(item.bot.as_deref()))?;
    writeln!(out, "ticket={}", optional(item.ticket_id))?;
    writeln!(out, "job={}", optional(item.job_id))?;
    writeln!(out, "agenda={}", optional(item.agenda_id))?;
    writeln!(out, "created_at={}", when::show(item.created_at))?;
    writeln!(out, "done_at={}", when::show_optional(item.done_at))?;
    if !item.body.is_empty() {
        writeln!(out, "\n{}\n", item.body)?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}

fn show_list(result: &InboxListResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "번호\t종류\t시각\t처리\t제목")?;
    for item in &result.items {
        let done = if item.done_at.is_some() { "예" } else { "-" };
        writeln!(
            out,
            "{}\t{}\t{}\t{done}\t{}",
            item.id,
            name(&item.kind),
            when::show(item.created_at),
            item.title,
        )?;
    }
    next(&mut out, result.next.as_deref())?;
    Ok(())
}
