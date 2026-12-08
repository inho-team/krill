// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/cli.rs, Apache-2.0.

use std::env;
use std::io;
use std::path::PathBuf;
use std::time::Duration;

use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use clap::{Parser, Subcommand};
use krill_client::events::Events;
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{
    self, Empty, KillParams, LsResult, RmParams, SendParams, StatusParams, StatusResult, TermId,
};
use krill_protocol::paths::SessionPaths;
use serde::Serialize;
use serde::de::DeserializeOwned;

use crate::{agents::Agent, output};

mod agents;
mod attach;
mod daemon;
mod hook;
mod run;

const RPC_TIMEOUT: Duration = Duration::from_secs(10);
const DAEMON_ABSENT: &str = "데몬이 실행 중이 아닙니다";

#[derive(Parser)]
#[command(version, about = "Krill 터미널과 데몬을 제어합니다.")]
pub(crate) struct Cli {
    #[command(subcommand)]
    command: Command,
}

#[derive(Subcommand)]
enum Command {
    #[command(about = "새 터미널에서 프로그램을 실행합니다.")]
    Run(run::Run),
    #[command(about = "에이전트 로그인과 설정을 관리합니다.")]
    Agents {
        #[command(subcommand)]
        action: agents::Action,
    },
    #[command(about = "에이전트 훅 이벤트를 보고합니다.")]
    Hook(hook::Hook),
    #[command(hide = true)]
    AgentExec {
        #[arg(value_enum)]
        agent: Agent,
        #[arg(last = true)]
        argv: Vec<String>,
    },
    #[command(about = "터미널 목록을 표시합니다.")]
    Ls {
        #[arg(long, help = "API 응답을 JSON으로 출력합니다.")]
        json: bool,
    },
    #[command(about = "터미널에 연결합니다. Ctrl-\\로 분리합니다.")]
    Attach {
        id: TermId,
        #[arg(long, hide = true)]
        no_raw: bool,
    },
    #[command(about = "터미널에 텍스트를 보냅니다.")]
    Send {
        id: TermId,
        #[arg(allow_hyphen_values = true)]
        text: String,
        #[arg(long, help = "텍스트 뒤에 Enter를 보냅니다.")]
        enter: bool,
    },
    #[command(about = "터미널 프로그램에 시그널을 보냅니다.")]
    Kill {
        id: TermId,
        #[arg(long, value_parser = parse_signal, help = "TERM, INT, HUP, KILL 또는 시그널 번호를 지정합니다.")]
        signal: Option<i32>,
    },
    #[command(about = "종료된 터미널을 목록에서 제거합니다.")]
    Rm { id: TermId },
    #[command(about = "에이전트 상태를 표시합니다.")]
    Status {
        id: Option<TermId>,
        #[arg(long, help = "API 응답을 JSON으로 출력합니다.")]
        json: bool,
    },
    #[command(about = "종료할 때까지 터미널 이벤트를 표시합니다.")]
    Events {
        #[arg(long, help = "이벤트마다 JSON 한 줄을 출력합니다.")]
        json: bool,
    },
    #[command(about = "데몬을 조회하거나 제어합니다.")]
    Daemon {
        #[command(subcommand)]
        action: daemon::Action,
    },
    #[command(about = "데몬과 holder의 상태를 점검합니다.")]
    Doctor {
        #[arg(long, help = "core와 holder의 메모리 사용량을 표시합니다.")]
        memory: bool,
        #[arg(long, help = "점검 결과를 JSON으로 출력합니다.")]
        json: bool,
    },
}

pub(crate) fn execute(cli: Cli) -> Result<(), Error> {
    let connect = || Ok::<_, Error>(Client::connect(&options()?)?);
    match cli.command {
        Command::Hook(args) => {
            hook::execute(args);
            Ok(())
        }
        Command::AgentExec { agent, argv } => agents::agent_exec(agent, argv),
        Command::Agents { action } => agents::execute(&options()?.paths, action),
        Command::Daemon { action } => daemon::execute(options()?, action),
        Command::Doctor { memory, json } => daemon::doctor(options()?, memory, json),
        Command::Run(args) => run::execute(&options()?, args),
        Command::Ls { json } => {
            let result: LsResult = call(&connect()?, api::LS, &Empty {})?;
            output::list(&result, json)
        }
        Command::Attach { id, no_raw } => attach::execute(connect()?, id, no_raw),
        Command::Send { id, text, enter } => send(&connect()?, id, text, enter),
        Command::Kill { id, signal } => empty(&connect()?, api::KILL, &KillParams { id, signal }),
        Command::Rm { id } => empty(&connect()?, api::RM, &RmParams { id }),
        Command::Status { id, json } => {
            let result: StatusResult = call(&connect()?, api::STATUS, &StatusParams { id })?;
            output::status(&result, json)
        }
        Command::Events { json } => {
            let mut events = Events::subscribe(&connect()?)?;
            loop {
                output::event(&events.next()?, json)?;
            }
        }
    }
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

fn parse_signal(value: &str) -> Result<i32, &'static str> {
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

fn send(client: &Client, id: TermId, text: String, enter: bool) -> Result<(), Error> {
    let mut bytes = text.into_bytes();
    if enter {
        bytes.push(b'\r');
    }
    empty(
        client,
        api::SEND,
        &SendParams {
            id,
            bytes_b64: STANDARD.encode(bytes),
        },
    )
}

fn empty(client: &Client, method: &str, params: &impl Serialize) -> Result<(), Error> {
    let _result: Empty = call(client, method, params)?;
    Ok(())
}

fn call<P: Serialize, R: DeserializeOwned>(
    client: &Client,
    method: &str,
    params: &P,
) -> Result<R, Error> {
    Ok(client.call_with_timeout(method, params, RPC_TIMEOUT)?)
}

pub(crate) struct Error {
    pub(crate) code: u8,
    pub(crate) message: String,
}

impl Error {
    pub(crate) fn usage(message: impl Into<String>) -> Self {
        Self {
            code: 2,
            message: message.into(),
        }
    }

    pub(crate) fn failure(message: impl Into<String>) -> Self {
        Self {
            code: 1,
            message: message.into(),
        }
    }
}

impl From<io::Error> for Error {
    fn from(error: io::Error) -> Self {
        if error.kind() == io::ErrorKind::BrokenPipe {
            return Self {
                code: 0,
                message: String::new(),
            };
        }
        Self::failure(format!("입출력 오류가 발생했습니다 ({error})"))
    }
}

impl From<ClientError> for Error {
    fn from(error: ClientError) -> Self {
        match error {
            ClientError::Rpc(ref rpc) if rpc.code == -32001 => {
                Self::usage("해당 ID의 터미널이 없습니다. krill ls로 ID를 확인하세요")
            }
            ClientError::Rpc(ref rpc) if rpc.code == -32002 => {
                Self::usage("터미널이 실행 중입니다. 종료 후 krill rm을 사용하세요")
            }
            ClientError::Rpc(ref rpc) if rpc.code == -32602 => {
                Self::usage(format!("데몬이 인자를 거부했습니다 ({})", rpc.message))
            }
            ClientError::Unavailable => {
                Self::failure("터미널에 연결할 수 없습니다. 잠시 후 다시 시도하세요")
            }
            ClientError::Timeout => Self::failure("데몬 응답 대기 시간이 초과되었습니다"),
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
