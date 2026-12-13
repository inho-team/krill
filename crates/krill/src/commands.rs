// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli.rs, Apache-2.0.

use std::env;
use std::io;
use std::path::PathBuf;
use std::time::Duration;

use clap::{Parser, Subcommand};
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{Empty, TermId};
use krill_protocol::errors;
use krill_protocol::paths::SessionPaths;
use serde::Serialize;
use serde::de::DeserializeOwned;
use terminal::Action;

use crate::{agents::Agent, output, platform};

mod agenda;
mod agent;
mod agents;
mod attach;
mod bot;
mod browser;
mod caffeinate;
mod computer;
mod daemon;
mod editor;
mod events;
mod git;
mod hook;
mod host;
mod inbox;
mod job;
mod notify;
mod orchestration;
mod remote;
mod repo;
mod request;
mod run;
mod skills;
mod terminal;
mod ticket;
mod update;
mod usage;
mod when;
mod wiki;
mod worktree;

const RPC_TIMEOUT: Duration = Duration::from_secs(10);
const DAEMON_ABSENT: &str = "데몬이 실행 중이 아닙니다";

#[derive(Parser)]
#[command(version, about = "Krill 터미널과 데몬을 제어합니다.")]
pub(crate) struct Cli {
    #[command(subcommand)]
    command: Command,
    #[arg(long, global = true, help = "결과를 JSON으로 출력합니다.")]
    pub(crate) json: bool,
}

#[derive(Subcommand)]
enum UsageAction {
    #[command(about = "프로젝트·모델·훅·도구별 AI 사용량을 세션 기록에서 집계합니다.")]
    Stats(usage::stats::Stats),
}

#[derive(Subcommand)]
enum Command {
    #[command(about = "편집기에서 사용할 셸 환경을 관리합니다.")]
    Editor {
        #[command(subcommand)]
        action: editor::Action,
    },
    #[command(about = "에이전트를 실행하고 설치 상태를 확인합니다.")]
    Agent {
        #[command(subcommand)]
        action: agent::Action,
    },
    #[command(
        about = "worktree의 git 현황을 보고 커밋·push·PR·checkout·cherry-pick·revert를 합니다."
    )]
    Git(git::Git),
    #[command(about = "등록한 Git 저장소를 관리합니다.")]
    Repo {
        #[command(subcommand)]
        action: repo::Action,
    },
    #[command(about = "에이전트가 작업하는 동안 머신이 잠들지 않게 합니다.")]
    Caffeinate {
        #[arg(value_enum, help = "바꿀 모드입니다. 생략하면 현재 상태를 표시합니다.")]
        mode: Option<caffeinate::Mode>,
    },
    #[command(about = "Claude·Codex 구독 한도를 얼마나 썼는지 표시합니다.")]
    Usage {
        #[command(subcommand)]
        action: Option<UsageAction>,
    },
    #[command(about = "데몬의 원격 연결과 페어링 기기를 관리합니다.")]
    Remote {
        #[command(subcommand)]
        action: remote::Action,
    },
    #[command(about = "공유 위키에 참여하는 데몬을 페어링하고 관리합니다.")]
    Host {
        #[command(subcommand)]
        action: host::Action,
    },
    #[command(about = "봇과 봇의 Home Chat을 관리합니다.")]
    Bot {
        #[command(subcommand)]
        action: bot::Action,
    },
    #[command(about = "봇과 사람이 함께 쓰는 티켓을 관리합니다.")]
    Ticket {
        #[command(subcommand)]
        action: ticket::Action,
    },
    #[command(about = "일정과 마감을 관리합니다.")]
    Agenda {
        #[command(subcommand)]
        action: agenda::Action,
    },
    #[command(about = "봇의 예약 작업을 관리합니다.")]
    Job {
        #[command(subcommand)]
        action: job::Action,
    },
    #[command(about = "사용자 Inbox를 확인하고 처리합니다.")]
    Inbox {
        #[command(subcommand)]
        action: inbox::Action,
    },
    #[command(about = "사용자 Inbox에 알림을 올립니다. 비서와 예약 작업 세션만 쓸 수 있습니다.")]
    Notify(notify::Notify),
    #[command(about = "전역 위키에 노트와 원본을 넣고, 페이지를 읽고 검색합니다.")]
    Wiki {
        #[command(subcommand)]
        action: wiki::Action,
    },
    #[command(about = "Git worktree를 만들고 관리합니다.")]
    Worktree {
        #[command(subcommand)]
        action: worktree::Action,
    },
    #[command(about = "macOS 앱의 창을 조회하고 제어합니다.")]
    Computer {
        #[command(subcommand)]
        action: computer::Action,
    },
    #[command(about = "태스크, 워커와 메시지를 관리합니다.")]
    Orchestration(orchestration::Orchestration),
    #[command(about = "터미널의 브라우저를 제어합니다.")]
    Browser(browser::Browser),
    #[command(about = "번들 에이전트 스킬을 조회하고 설치합니다.")]
    Skills {
        #[command(subcommand)]
        action: skills::Action,
    },
    #[command(about = "터미널을 조회하고 제어합니다.")]
    Terminal {
        #[command(subcommand)]
        action: Action,
    },
    #[command(hide = true)]
    Run(run::Run),
    #[command(about = "에이전트 훅 이벤트를 보고합니다.")]
    Hook(hook::Hook),
    #[command(hide = true)]
    AgentExec {
        #[arg(value_enum)]
        agent: Agent,
        #[arg(last = true)]
        argv: Vec<String>,
    },
    #[command(hide = true)]
    Ls,
    #[command(hide = true)]
    Attach {
        id: TermId,
        #[arg(long, hide = true)]
        no_raw: bool,
    },
    #[command(hide = true)]
    Send {
        id: TermId,
        #[arg(allow_hyphen_values = true)]
        text: String,
        #[arg(long, help = "텍스트 뒤에 Enter를 보냅니다.")]
        enter: bool,
    },
    #[command(hide = true)]
    Kill {
        id: TermId,
        #[arg(long, value_parser = terminal::parse_signal, default_value = platform::DEFAULT_KILL_SIGNAL, help = "TERM, INT, HUP, KILL 또는 시그널 번호를 지정합니다.")]
        signal: i32,
    },
    #[command(hide = true)]
    Rm { id: TermId },
    #[command(hide = true)]
    Status { id: Option<TermId> },
    #[command(hide = true)]
    Events,
    #[command(about = "데몬을 조회하거나 제어합니다.")]
    Daemon {
        #[command(subcommand)]
        action: daemon::Action,
    },
    #[command(about = "GitHub 릴리스에서 krill을 최신 버전으로 업데이트합니다.")]
    Update(update::Update),
    #[command(about = "데몬과 holder의 상태를 점검합니다.")]
    Doctor {
        #[arg(long, help = "core와 holder의 메모리 사용량을 표시합니다.")]
        memory: bool,
    },
}

pub(crate) fn execute(cli: Cli) -> Result<(), Error> {
    let Cli { command, json } = cli;
    match command {
        Command::Editor { action } => editor::execute(&action, json),
        Command::Agent { action } => agent::execute(action, json),
        Command::Git(args) => git::execute(args, json),
        Command::Repo { action } => repo::execute(action, json),
        Command::Caffeinate { mode } => caffeinate::execute(mode, json),
        Command::Usage { action: None } => usage::execute(json),
        Command::Usage {
            action: Some(UsageAction::Stats(args)),
        } => usage::stats::execute(&args, json),
        Command::Remote { action } => remote::execute(action, json),
        Command::Host { action } => host::execute(action, json),
        Command::Bot { action } => bot::execute(action, json),
        Command::Ticket { action } => ticket::execute(action, json),
        Command::Agenda { action } => agenda::execute(action, json),
        Command::Job { action } => job::execute(action, json),
        Command::Inbox { action } => inbox::execute(&action, json),
        Command::Notify(args) => notify::execute(args, json),
        Command::Wiki { action } => wiki::execute(action, json),
        Command::Worktree { action } => worktree::execute(action, json),
        Command::Computer { action } => computer::execute(action, json),
        Command::Browser(args) => browser::execute(args, json),
        Command::Orchestration(args) => orchestration::execute(args, json),
        Command::Skills { action } => skills::execute(action, json),
        Command::Hook(args) => {
            hook::execute(args);
            output::ok(&Empty {}, json)
        }
        Command::AgentExec { agent, argv } => {
            require_text(json)?;
            agents::agent_exec(agent, argv)
        }
        Command::Daemon { action } => daemon::execute(options()?, action, json),
        Command::Update(args) => update::execute(&args, json),
        Command::Doctor { memory } => daemon::doctor(options()?, memory, json),
        Command::Terminal { action } => terminal::execute(action, json),
        Command::Run(args) => terminal::execute(Action::Create(args), json),
        Command::Ls => terminal::execute(Action::List, json),
        Command::Attach { id, no_raw } => terminal::execute(
            Action::Attach {
                terminal: Some(id),
                no_raw,
            },
            json,
        ),
        Command::Send { id, text, enter } => terminal::execute(
            Action::Send {
                terminal: Some(id),
                text,
                enter,
            },
            json,
        ),
        Command::Kill { id, signal } => terminal::execute(
            Action::Close {
                terminal: Some(id),
                signal,
            },
            json,
        ),
        Command::Rm { id } => terminal::execute(Action::Rm { terminal: Some(id) }, json),
        Command::Status { id: None } => terminal::status(None, json),
        Command::Status { id } => terminal::execute(Action::Status { terminal: id }, json),
        Command::Events => terminal::execute(Action::Events, json),
    }
}

fn require_text(json: bool) -> Result<(), Error> {
    if json {
        return Err(Error::usage("대화형 명령에는 --json을 사용할 수 없습니다"));
    }
    Ok(())
}

fn options() -> Result<ConnectOptions, Error> {
    let paths = SessionPaths::resolve().map_err(|error| match error {
        krill_protocol::paths::PathsError::InvalidSession => {
            Error::usage("KRILL_SESSION에는 영문자, 숫자, 밑줄, 하이픈으로 1~64자를 지정하세요")
        }
        krill_protocol::paths::PathsError::NoHome => {
            Error::usage("홈 디렉터리를 확인할 수 없습니다. KRILL_HOME을 지정하세요")
        }
    })?;
    let exe = match env::var_os("KRILL_DAEMON_EXE") {
        Some(path) => PathBuf::from(path),
        None => {
            env::current_exe()?.with_file_name(format!("krill-daemon{}", env::consts::EXE_SUFFIX))
        }
    };
    Ok(ConnectOptions::new(paths, exe))
}

fn empty(client: &Client, method: &str, params: &impl Serialize, json: bool) -> Result<(), Error> {
    let result: Empty = call(client, method, params)?;
    output::ok(&result, json)
}

fn call<P: Serialize, R: DeserializeOwned>(
    client: &Client,
    method: &str,
    params: &P,
) -> Result<R, Error> {
    Ok(client.call_with_timeout(method, params, RPC_TIMEOUT)?)
}

#[derive(Debug)]
pub(crate) struct Error {
    pub(crate) code: u8,
    pub(crate) message: String,
    pub(crate) kind: String,
    pub(crate) next: Option<String>,
    pub(crate) usage: bool,
}

impl Error {
    pub(crate) fn usage(message: impl Into<String>) -> Self {
        Self {
            code: 2,
            usage: true,
            kind: errors::INVALID_PARAMS.into(),
            ..Self::failure(message)
        }
    }

    pub(crate) fn failure(message: impl Into<String>) -> Self {
        Self {
            code: 1,
            message: message.into(),
            kind: errors::COMMAND_FAILED.into(),
            next: None,
            usage: false,
        }
    }
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::BrokenPipe {
            return Self {
                code: 0,
                ..Self::failure(String::new())
            };
        }
        Self::failure(format!("입출력 오류가 발생했습니다 ({error})"))
    }
}

impl From<ClientError> for Error {
    fn from(error: ClientError) -> Self {
        match error {
            ClientError::Rpc(ref rpc) => rpc_failure(rpc),
            ClientError::SocketPathTooLong(error) => Self {
                kind: errors::SOCKET_PATH_TOO_LONG.into(),
                ..Self::failure(error.to_string())
            },
            ClientError::Unavailable => {
                Self::failure("터미널에 연결할 수 없습니다. 잠시 후 다시 시도하세요")
            }
            ClientError::Timeout => Self {
                kind: errors::TIMEOUT.into(),
                ..Self::failure("데몬 응답 대기 시간이 초과되었습니다")
            },
            ClientError::Unsupported => {
                Self::failure("이 플랫폼에서는 데몬 연결을 지원하지 않습니다")
            }
            ClientError::DaemonExited => {
                Self::failure("데몬이 연결을 닫았거나 기동 중 종료되었습니다")
            }
            ClientError::Mismatch { .. } => {
                Self::failure(format!("데몬과 프로토콜 버전이 다릅니다 ({error})"))
            }
            _ => Self::failure(format!("데몬 요청을 처리하지 못했습니다 ({error})")),
        }
    }
}

fn rpc_failure(rpc: &krill_protocol::rpc::RpcError) -> Error {
    let detail = rpc
        .data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or(&rpc.message);
    let (code, kind, message) = match rpc.code {
        -32001 => {
            return Error {
                code: 2,
                next: rpc_next(rpc),
                ..terminal_not_found()
            };
        }
        -32002 => (
            2,
            errors::TERMINAL_ACTIVE,
            "터미널이 실행 중입니다. 종료 후 krill rm을 사용하세요".into(),
        ),
        -32602 => (
            2,
            errors::INVALID_PARAMS,
            format!("데몬이 인자를 거부했습니다 ({detail})"),
        ),
        _ => (
            1,
            rpc_identifier(&rpc.message),
            format!(
                "데몬 요청을 처리하지 못했습니다 (RPC error {}: {})",
                rpc.code, detail
            ),
        ),
    };
    let message = rpc
        .data
        .as_ref()
        .and_then(|data| data.get("detail"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
        .or_else(|| input_error_message(rpc))
        .unwrap_or(message);
    Error {
        code,
        kind: kind.into(),
        next: rpc_next(rpc),
        ..Error::failure(message)
    }
}

fn input_error_message(rpc: &krill_protocol::rpc::RpcError) -> Option<String> {
    let message = match rpc.message.as_str() {
        errors::TERMINAL_INPUT_QUEUE_FULL => "터미널 입력 대기열이 가득 찼습니다".into(),
        errors::TERMINAL_INPUT_CLOSED => "터미널 입력이 닫혔습니다".into(),
        errors::TERMINAL_INPUT_WRITE_FAILED => {
            let written = rpc.data.as_ref()?.get("written")?.as_u64()?;
            format!("터미널에 {written}바이트를 쓴 뒤 입력 쓰기가 중단되었습니다")
        }
        errors::TERMINAL_INPUT_UNCONFIRMED => {
            "터미널에 입력이 전달되었는지 확인할 수 없습니다".into()
        }
        _ => return None,
    };
    Some(message)
}

fn terminal_not_found() -> Error {
    Error {
        kind: errors::NOT_FOUND.into(),
        ..Error::failure("해당 ID의 터미널이 없습니다. krill ls로 ID를 확인하세요")
    }
}

fn rpc_next(rpc: &krill_protocol::rpc::RpcError) -> Option<String> {
    rpc.data
        .as_ref()
        .and_then(|data| data.get("next"))
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
}

fn rpc_identifier(message: &str) -> &str {
    if message.starts_with(|ch: char| ch.is_ascii_lowercase())
        && message
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
    {
        message
    } else {
        errors::COMMAND_FAILED
    }
}
