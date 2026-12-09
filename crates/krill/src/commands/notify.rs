use std::path::PathBuf;

use clap::Args;
use krill_protocol::bots as wire;

use super::request::{key, mutate, read_file};
use super::{Error, inbox};

/// `krill notify`: posts to the user's Inbox; only the secretary and job sessions may.
#[derive(Args)]
pub(super) struct Notify {
    #[arg(long, help = "제목입니다.")]
    title: String,
    #[arg(long, conflicts_with = "body_file", help = "본문입니다.")]
    body: Option<String>,
    #[arg(long, help = "본문으로 쓸 파일입니다.")]
    body_file: Option<PathBuf>,
    #[arg(long, help = "관련 티켓 번호입니다.")]
    ticket: Option<i64>,
}

pub(super) fn execute(args: Notify, json: bool) -> Result<(), Error> {
    let body = match args.body_file {
        Some(path) => Some(read_file(&path)?),
        None => args.body,
    };
    let request = wire::Notify {
        key: key(),
        title: args.title,
        body,
        ticket_id: args.ticket,
    };
    inbox::show_item(&mutate(wire::NOTIFY, &request)?, json)
}
