use std::env;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use clap::Subcommand;
use krill_client::Client;
use krill_client::events::Events;
use krill_protocol::api::{
    self, Empty, KillParams, LsResult, RmParams, SendParams, StatusParams, StatusResult, TermId,
    TermReadParams, TermReadResult,
};
use krill_protocol::errors;

use super::{Error, attach, call, empty, options, require_text, run, terminal_not_found};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "터미널 목록을 표시합니다.")]
    List,
    #[command(about = "터미널 정보를 표시합니다.")]
    Show {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
    },
    #[command(about = "최근 터미널 출력을 읽습니다.")]
    Read {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
        #[arg(long)]
        cursor: Option<u64>,
        #[arg(long)]
        limit: Option<u32>,
    },
    #[command(about = "터미널에 텍스트를 보냅니다.")]
    Send {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
        text: String,
        #[arg(long, help = "텍스트 뒤에 Enter를 보냅니다.")]
        enter: bool,
    },
    #[command(about = "새 터미널에서 프로그램을 실행합니다.")]
    Create(run::Run),
    #[command(about = "터미널 프로그램에 시그널을 보냅니다.")]
    Close {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
        #[arg(long, value_parser = parse_signal, help = "TERM, INT, HUP, KILL 또는 시그널 번호를 지정합니다.")]
        signal: Option<i32>,
    },
    #[command(about = "종료된 터미널을 목록에서 제거합니다.")]
    Rm {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
    },
    #[command(about = "터미널에 연결합니다. Ctrl-\\로 분리합니다.")]
    Attach {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
        #[arg(long, hide = true)]
        no_raw: bool,
    },
    #[command(about = "터미널의 에이전트 상태를 표시합니다.")]
    Status {
        #[arg(long, value_name = "ID")]
        terminal: Option<TermId>,
    },
    #[command(about = "종료할 때까지 터미널 이벤트를 표시합니다.")]
    Events,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    match action {
        Action::List => output::list(&list()?, json),
        Action::Show { terminal } => show(resolve(terminal)?, json),
        Action::Read {
            terminal,
            cursor,
            limit,
        } => read(
            TermReadParams {
                id: resolve(terminal)?,
                cursor,
                limit,
            },
            json,
        ),
        Action::Send {
            terminal,
            text,
            enter,
        } => send(resolve(terminal)?, text, enter, json),
        Action::Create(args) => run::execute(&options()?, args, json),
        Action::Close { terminal, signal } => {
            let id = resolve(terminal)?;
            empty(&connect()?, api::KILL, &KillParams { id, signal }, json)
        }
        Action::Rm { terminal } => {
            let id = resolve(terminal)?;
            empty(&connect()?, api::RM, &RmParams { id }, json)
        }
        Action::Attach { terminal, no_raw } => {
            let id = resolve(terminal)?;
            require_text(json)?;
            attach::execute(connect()?, id, no_raw)
        }
        Action::Status { terminal } => status(Some(resolve(terminal)?), json),
        Action::Events => events(json),
    }
}

pub(super) fn resolve(terminal: Option<TermId>) -> Result<TermId, Error> {
    terminal
        .or_else(|| env::var("KRILL_TERMINAL_ID").ok()?.parse().ok())
        .ok_or_else(|| Error {
            kind: errors::TERMINAL_REQUIRED.into(),
            next: Some("krill terminal list".into()),
            ..Error::failure("--terminal로 터미널 ID를 지정하거나 KRILL_TERMINAL_ID를 설정하세요")
        })
}

fn connect() -> Result<Client, Error> {
    Ok(Client::connect(&options()?)?)
}

fn list() -> Result<LsResult, Error> {
    call(&connect()?, api::LS, &Empty {})
}

fn show(id: TermId, json: bool) -> Result<(), Error> {
    let result = list()?;
    let term = result
        .terms
        .iter()
        .find(|term| term.id == id)
        .ok_or_else(terminal_not_found)?;
    output::show(term, json)
}

fn read(params: TermReadParams, json: bool) -> Result<(), Error> {
    let result: TermReadResult = call(&connect()?, api::TERM_READ, &params)?;
    if json {
        return output::ok(&result, true);
    }
    for line in &result.lines {
        output::line(format_args!("{line}"))?;
    }
    Ok(())
}

pub(super) fn status(id: Option<TermId>, json: bool) -> Result<(), Error> {
    let result: StatusResult = call(&connect()?, api::STATUS, &StatusParams { id })?;
    output::status(&result, json)
}

fn events(json: bool) -> Result<(), Error> {
    let mut events = Events::subscribe(&connect()?)?;
    loop {
        output::event(&events.next()?, json)?;
    }
}

pub(super) fn parse_signal(value: &str) -> Result<i32, &'static str> {
    let uppercase = value.to_ascii_uppercase();
    match uppercase.strip_prefix("SIG").unwrap_or(&uppercase) {
        "HUP" => Ok(1),
        "INT" => Ok(2),
        "KILL" => Ok(9),
        "TERM" => Ok(15),
        number => number
            .parse::<i32>()
            .ok()
            .filter(|signal| (1..=64).contains(signal))
            .ok_or("TERM, INT, HUP, KILL 또는 1~64의 시그널 번호를 지정하세요"),
    }
}

fn send(id: TermId, text: String, enter: bool, json: bool) -> Result<(), Error> {
    let mut bytes = text.into_bytes();
    if enter {
        bytes.push(b'\r');
    }
    empty(
        &connect()?,
        api::SEND,
        &SendParams {
            id,
            bytes_b64: STANDARD.encode(bytes),
        },
        json,
    )
}
