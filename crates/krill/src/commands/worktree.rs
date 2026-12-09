use std::env;
use std::io::{self, Write};
use std::time::Duration;

use clap::{Args, Subcommand, ValueEnum};
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::api::{self, TermId};
use krill_protocol::worktree::{
    SetupMode, Worktree, WorktreeCreateParams, WorktreeCreateResult, WorktreeListParams,
    WorktreeListResult, WorktreeRmParams, WorktreeRmResult, WorktreeSelector, WorktreeSetParams,
    WorktreeShowParams,
};
use serde::Serialize;
use uuid::Uuid;

use super::{Error, agent, call, options, repo};
use crate::{agents::Agent, output};

const GIT_TIMEOUT: Duration = Duration::from_mins(3);

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "등록한 저장소에서 새 worktree를 만듭니다.")]
    Create(Create),
    #[command(about = "관리 중인 worktree를 나열합니다.")]
    List {
        #[arg(long)]
        repo: Option<String>,
    },
    #[command(about = "선택한 worktree의 정보를 표시합니다.")]
    Show { selector: String },
    #[command(about = "현재 디렉터리를 포함하는 worktree를 표시합니다.")]
    Current,
    #[command(about = "명시적으로 선택한 worktree를 삭제합니다.")]
    Rm {
        selector: String,
        #[arg(long)]
        force: bool,
        #[arg(long)]
        delete_branch: bool,
    },
    #[command(about = "worktree의 설명, 상태 또는 표시 이름을 바꿉니다.")]
    Set {
        selector: String,
        #[arg(long)]
        comment: Option<String>,
        #[arg(long)]
        status: Option<String>,
        #[arg(long)]
        display_name: Option<String>,
    },
}

#[derive(Clone, Copy, ValueEnum)]
enum Setup {
    Run,
    Skip,
}

#[derive(Args)]
pub(super) struct Create {
    name: String,
    #[arg(long)]
    repo: Option<String>,
    #[arg(long)]
    base: Option<String>,
    #[arg(long)]
    parent: Option<String>,
    #[arg(long, value_enum, default_value = "run")]
    setup: Setup,
    #[arg(long, help = "같은 생성 요청을 재시도할 때 사용할 ID를 지정합니다.")]
    request_id: Option<String>,
    #[arg(long, value_enum)]
    agent: Option<Agent>,
    #[command(flatten)]
    agent_options: agent::AgentOptions,
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    let opts = options()?;
    let client = Client::connect(&opts)?;
    match action {
        Action::Create(args) => create(&client, &opts, args, json),
        Action::List { repo } => list(&client, repo, json),
        Action::Show { selector } => show(&lookup(&client, &selector)?, json),
        Action::Current => show(&lookup(&client, "current")?, json),
        Action::Rm {
            selector,
            force,
            delete_branch,
        } => remove(
            &client,
            &WorktreeRmParams {
                target: target(selector)?,
                force,
                delete_branch,
            },
            json,
        ),
        Action::Set {
            selector,
            comment,
            status,
            display_name,
        } => {
            let args = WorktreeSetParams {
                target: target(selector)?,
                comment,
                status,
                display_name,
            };
            show(&call(&client, api::WORKTREE_SET, &args)?, json)
        }
    }
}

pub(super) fn lookup(client: &Client, selector: &str) -> Result<Worktree, Error> {
    let mut target = target(selector.into())?;
    let containing = selector == "current";
    if containing {
        let cwd = target
            .cwd
            .to_str()
            .ok_or_else(|| Error::failure("현재 디렉터리 경로는 UTF-8이어야 합니다"))?;
        target.selector = format!("path:{cwd}");
    }
    call(
        client,
        api::WORKTREE_SHOW,
        &WorktreeShowParams { target, containing },
    )
}

fn target(selector: String) -> Result<WorktreeSelector, Error> {
    Ok(WorktreeSelector {
        selector,
        cwd: env::current_dir()?,
    })
}

fn list(client: &Client, filter: Option<String>, json: bool) -> Result<(), Error> {
    let repo = filter
        .map(|filter| repo::selector(Some(filter)))
        .transpose()?;
    let result: WorktreeListResult =
        call(client, api::WORKTREE_LIST, &WorktreeListParams { repo })?;
    if json {
        return output::ok(&result, true);
    }
    for worktree in &result.worktrees {
        line(worktree)?;
    }
    Ok(())
}

fn remove(client: &Client, params: &WorktreeRmParams, json: bool) -> Result<(), Error> {
    let result: WorktreeRmResult =
        client.call_with_timeout(api::WORKTREE_RM, params, GIT_TIMEOUT)?;
    if json {
        return output::ok(&result, true);
    }
    warnings(&result.warnings)?;
    output::line(format_args!(
        "id:{}\tbranch_deleted={}",
        result.id, result.branch_deleted
    ))
}

fn create(client: &Client, opts: &ConnectOptions, args: Create, json: bool) -> Result<(), Error> {
    let agent_argv = args.agent_options.argv(opts, args.agent)?;
    let request_id = args
        .request_id
        .unwrap_or_else(|| Uuid::new_v4().to_string());
    let params = WorktreeCreateParams {
        repo: repo::selector(args.repo)?,
        name: args.name,
        base: args.base,
        parent: args.parent,
        setup: match args.setup {
            Setup::Run => SetupMode::Run,
            Setup::Skip => SetupMode::Skip,
        },
        caller: env::var("KRILL_TERMINAL_ID")
            .ok()
            .and_then(|id| id.parse().ok()),
        request_id: Some(request_id.clone()),
    };
    let created: WorktreeCreateResult =
        match client.call_with_timeout(api::WORKTREE_CREATE, &params, GIT_TIMEOUT) {
            Err(ClientError::Io(_) | ClientError::Timeout | ClientError::DaemonExited) => {
                Client::connect(opts)?.call_with_timeout(api::WORKTREE_CREATE, &params, GIT_TIMEOUT)
            }
            result => result,
        }?;
    let agent_terminal = args
        .agent
        .map(|agent| {
            agent::spawn(
                opts,
                agent,
                Some(created.worktree.path.clone()),
                agent_argv,
                true,
                format!("worktree-agent:{request_id}"),
            )
            .map(|run| run.id)
            .map_err(|mut error| {
                error.next = Some(format!("krill worktree show id:{}", created.worktree.id));
                error
            })
        })
        .transpose()?;
    show_created(&created, agent_terminal, json)
}

fn show_created(
    created: &WorktreeCreateResult,
    agent_terminal: Option<TermId>,
    json: bool,
) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Created<'a> {
        #[serde(flatten)]
        result: &'a WorktreeCreateResult,
        agent_terminal: Option<TermId>,
    }
    if json {
        return output::ok(
            &Created {
                result: created,
                agent_terminal,
            },
            true,
        );
    }
    warnings(&created.warnings)?;
    line(&created.worktree)?;
    if let Some(id) = created.setup_terminal {
        output::line(format_args!("setup_terminal={id}"))?;
    }
    if let Some(id) = agent_terminal {
        output::line(format_args!("agent_terminal={id}"))?;
    }
    Ok(())
}

fn warnings(warnings: &[String]) -> Result<(), Error> {
    let mut stderr = io::stderr().lock();
    for warning in warnings {
        writeln!(stderr, "krill: {warning}")?;
    }
    Ok(())
}

fn show(worktree: &Worktree, json: bool) -> Result<(), Error> {
    if json {
        output::ok(worktree, true)
    } else {
        line(worktree)
    }
}

fn line(worktree: &Worktree) -> Result<(), Error> {
    output::line(format_args!(
        "id:{}\t{}\t{}\tbranch={}\tbase={}\tdisplay_name={}\tstatus={}\tcomment={}",
        worktree.id,
        worktree.name,
        worktree.path.display(),
        worktree.branch,
        worktree.base,
        worktree.display_name.as_deref().unwrap_or("-"),
        worktree.status.as_deref().unwrap_or("-"),
        worktree.comment.as_deref().unwrap_or("-"),
    ))
}
