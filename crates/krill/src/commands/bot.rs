use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::Duration;

use clap::{Args, Subcommand, ValueEnum};
use krill_client::Client;
use krill_protocol::api::TermId;
use krill_protocol::bots::{
    self as wire, BotListResult, BotResult, BotSendResult, WireBot, WireBotAgent, WireBotRole,
};
use krill_protocol::orch::{Caller, RequestKey};
use serde::Serialize;
use serde::de::DeserializeOwned;
use uuid::Uuid;

use super::{Error, RPC_TIMEOUT, options, run};
use crate::{agents::Agent, output};

mod memory;
use memory::{MemoryAction, RecallArgs};

/// Opening or messaging a bot may start its Home Chat agent, which takes longer than a plain RPC.
///
/// The daemon's worst case is a failed resume launch (30 s launcher timeout), the 3 s resume
/// grace and a fresh launch (another 30 s), so the client waits a little longer than 63 s.
const LAUNCH_TIMEOUT: Duration = Duration::from_secs(70);
const SECRETARY_NEXT: &str = "krill bot create secretary --role secretary";

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "봇을 만들고 지금 셸의 환경을 함께 저장합니다.")]
    Create(Create),
    #[command(about = "봇 목록을 표시합니다.")]
    List {
        #[arg(long, help = "보관한 봇도 표시합니다.")]
        all: bool,
    },
    #[command(about = "봇 하나의 정보를 표시합니다.")]
    Show { name: String },
    #[command(about = "봇 설정을 바꿉니다.")]
    Set(Set),
    #[command(about = "봇을 보관합니다. 홈 폴더는 지우지 않습니다.")]
    Archive { name: String },
    #[command(about = "봇의 Home Chat을 띄우고 터미널 ID를 출력합니다.")]
    Open { name: String },
    #[command(subcommand, about = "봇의 메모리를 읽거나 작업을 기록합니다.")]
    Memory(MemoryAction),
    #[command(about = "봇의 지난 대화와 작업 기록을 검색합니다.")]
    Recall(RecallArgs),
    #[command(about = "봇의 Home Chat에 메시지를 보냅니다.")]
    Send {
        name: String,
        #[arg(allow_hyphen_values = true)]
        text: String,
    },
}

#[derive(Args)]
pub(super) struct Create {
    name: String,
    #[arg(
        long,
        value_enum,
        default_value = "claude",
        help = "봇이 쓸 에이전트입니다."
    )]
    agent: Agent,
    #[arg(long, value_enum, help = "봇의 역할입니다. 기본값은 member입니다.")]
    role: Option<Role>,
    #[arg(long, help = "화면에 표시할 이름입니다.")]
    display_name: Option<String>,
    #[arg(long, help = "에이전트에 넘길 모델입니다.")]
    model: Option<String>,
    #[arg(long, help = "SOUL.md로 쓸 파일입니다.")]
    soul_file: Option<PathBuf>,
}

#[derive(Args)]
pub(super) struct Set {
    name: String,
    #[arg(long, help = "화면에 표시할 이름입니다.")]
    display_name: Option<String>,
    #[arg(long, value_enum, help = "봇이 쓸 에이전트입니다.")]
    agent: Option<Agent>,
    #[arg(long, help = "에이전트에 넘길 모델입니다.")]
    model: Option<String>,
    #[arg(long, help = "SOUL.md를 이 파일의 내용으로 바꿉니다.")]
    soul_file: Option<PathBuf>,
    #[arg(long, help = "저장한 환경을 지금 셸의 환경으로 바꿉니다.")]
    refresh_env: bool,
}

#[derive(Clone, Copy, ValueEnum)]
enum Role {
    Member,
    Secretary,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    // Requests are built before connecting so that argument errors never start a daemon.
    match action {
        Action::Create(args) => {
            let request = create_request(args)?;
            show_bot(&call(wire::BOT_CREATE, &request, RPC_TIMEOUT)?, json)
        }
        Action::List { all } => {
            let request = wire::BotList {
                include_archived: all,
            };
            show_list(call(wire::BOT_LIST, &request, RPC_TIMEOUT)?, json)
        }
        Action::Show { name } => {
            let request = wire::BotName { name };
            show_bot(&call(wire::BOT_SHOW, &request, RPC_TIMEOUT)?, json)
        }
        Action::Set(args) => {
            let request = set_request(args)?;
            show_bot(&call(wire::BOT_SET, &request, RPC_TIMEOUT)?, json)
        }
        Action::Archive { name } => {
            let request = wire::BotArchive { key: key(), name };
            show_bot(&call(wire::BOT_ARCHIVE, &request, RPC_TIMEOUT)?, json)
        }
        Action::Open { name } => open(name, json),
        Action::Memory(action) => memory::execute(action, json),
        Action::Recall(args) => memory::recall(args, json),
        Action::Send { name, text } => {
            let request = wire::BotSend {
                key: key(),
                to: name,
                body: text,
            };
            show_sent(&call(wire::BOT_SEND, &request, LAUNCH_TIMEOUT)?, json)
        }
    }
}

fn call<P: Serialize, R: DeserializeOwned>(
    method: &str,
    params: &P,
    timeout: Duration,
) -> Result<R, Error> {
    let client = Client::connect(&options()?)?;
    Ok(client.call_with_timeout(method, params, timeout)?)
}

/// Builds a mutation key; inside a Krill terminal the caller is that terminal, otherwise the user.
fn key() -> RequestKey {
    let terminal = env::var("KRILL_TERMINAL_ID")
        .ok()
        .and_then(|id| id.parse::<TermId>().ok())
        .unwrap_or(0);
    RequestKey {
        caller: Caller { terminal },
        request_id: Uuid::new_v4().to_string(),
        replay_only: false,
    }
}

fn create_request(args: Create) -> Result<wire::BotCreate, Error> {
    Ok(wire::BotCreate {
        key: key(),
        name: args.name,
        display_name: args.display_name,
        role: args.role.map(wire_role),
        agent: wire_agent(args.agent),
        model: args.model,
        soul: read_soul(args.soul_file.as_deref())?,
        env: Some(run::environment()?),
    })
}

fn set_request(args: Set) -> Result<wire::BotSet, Error> {
    if args.display_name.is_none()
        && args.agent.is_none()
        && args.model.is_none()
        && args.soul_file.is_none()
        && !args.refresh_env
    {
        return Err(Error::usage(
            "바꿀 항목을 하나 이상 지정하세요 (--display-name, --agent, --model, --soul-file, --refresh-env)",
        ));
    }
    let env = if args.refresh_env {
        Some(run::environment()?)
    } else {
        None
    };
    Ok(wire::BotSet {
        key: key(),
        name: args.name,
        display_name: args.display_name,
        agent: args.agent.map(wire_agent),
        model: args.model,
        soul: read_soul(args.soul_file.as_deref())?,
        env,
    })
}

/// Reads the SOUL.md text locally; the daemon writes it, since the daemon may run elsewhere.
fn read_soul(path: Option<&Path>) -> Result<Option<String>, Error> {
    path.map(|path| {
        fs::read_to_string(path).map_err(|error| {
            Error::failure(format!(
                "SOUL 파일을 읽지 못했습니다 ({}: {error})",
                path.display()
            ))
        })
    })
    .transpose()
}

/// Refreshes the environment snapshot, then starts or finds the Home Chat.
///
/// The daemon ignores the snapshot when the caller is an agent session, so this always sends it.
fn open(name: String, json: bool) -> Result<(), Error> {
    let refresh = wire::BotSet {
        key: key(),
        name: name.clone(),
        display_name: None,
        agent: None,
        model: None,
        soul: None,
        env: Some(run::environment()?),
    };
    let _refreshed: BotResult = call(wire::BOT_SET, &refresh, RPC_TIMEOUT)?;
    let request = wire::BotOpen { key: key(), name };
    let result: BotResult = call(wire::BOT_OPEN, &request, LAUNCH_TIMEOUT)?;
    if json {
        return output::ok(&result, true);
    }
    let terminal = result
        .bot
        .home_terminal
        .ok_or_else(|| Error::failure("데몬이 Home Chat 터미널을 알려 주지 않았습니다"))?;
    output::line(format_args!("{terminal}"))
}

const fn wire_agent(agent: Agent) -> WireBotAgent {
    match agent {
        Agent::Claude => WireBotAgent::Claude,
        Agent::Codex => WireBotAgent::Codex,
    }
}

const fn wire_role(role: Role) -> WireBotRole {
    match role {
        Role::Member => WireBotRole::Member,
        Role::Secretary => WireBotRole::Secretary,
    }
}

const fn role_name(role: WireBotRole) -> &'static str {
    match role {
        WireBotRole::Member => "member",
        WireBotRole::Secretary => "secretary",
    }
}

const fn agent_name(agent: WireBotAgent) -> &'static str {
    match agent {
        WireBotAgent::Claude => "claude",
        WireBotAgent::Codex => "codex",
    }
}

fn show_bot(result: &BotResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let bot = &result.bot;
    let mut out = io::stdout().lock();
    writeln!(out, "name={}", bot.name)?;
    writeln!(out, "display_name={}", bot.display_name)?;
    writeln!(out, "role={}", role_name(bot.role))?;
    writeln!(out, "agent={}", agent_name(bot.agent))?;
    writeln!(out, "model={}", bot.model.as_deref().unwrap_or("-"))?;
    writeln!(out, "home={}", bot.home.display())?;
    writeln!(out, "home_terminal={}", optional(bot.home_terminal))?;
    writeln!(out, "env_names={}", bot.env_names.join(","))?;
    writeln!(out, "archived_at={}", optional(bot.archived_at))?;
    writeln!(out, "Next: {}", result.next.as_deref().unwrap_or_default())?;
    out.flush()?;
    Ok(())
}

fn show_list(mut result: BotListResult, json: bool) -> Result<(), Error> {
    if !result.bots.iter().any(is_live_secretary) {
        result.next = Some(SECRETARY_NEXT.into());
    }
    if json {
        return output::ok(&result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "이름\t표시 이름\t역할\t에이전트\t터미널")?;
    for bot in &result.bots {
        writeln!(
            out,
            "{}\t{}\t{}\t{}\t{}",
            bot.name,
            bot.display_name,
            role_name(bot.role),
            agent_name(bot.agent),
            optional(bot.home_terminal),
        )?;
    }
    writeln!(out, "Next: {}", result.next.as_deref().unwrap_or_default())?;
    out.flush()?;
    Ok(())
}

fn is_live_secretary(bot: &WireBot) -> bool {
    bot.role == WireBotRole::Secretary && bot.archived_at.is_none()
}

fn show_sent(result: &BotSendResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let mut out = io::stdout().lock();
    writeln!(out, "message_id={}", result.message_id)?;
    writeln!(out, "hop={}", result.hop)?;
    if let Some(id) = result.inbox_id {
        writeln!(out, "inbox_id={id}")?;
    }
    writeln!(out, "Next: {}", result.next.as_deref().unwrap_or_default())?;
    out.flush()?;
    Ok(())
}

fn optional(value: Option<i64>) -> String {
    value.map_or_else(|| "-".into(), |value| value.to_string())
}
