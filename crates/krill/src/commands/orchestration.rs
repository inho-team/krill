use std::fs;
use std::io::{self, Read};
use std::path::PathBuf;
use std::time::Duration;

use clap::{Args, Subcommand};
use krill_client::{Client, ClientError, ConnectOptions};
use krill_protocol::{api::Empty, orch as wire};
use serde::{Serialize, de::DeserializeOwned};
use serde_json::{Map, Value};
use uuid::Uuid;

use super::{Error, RPC_TIMEOUT, options, run, terminal};
use crate::agents::config;
use crate::output;

mod decision;
mod mail;
mod worker;

#[derive(Args)]
pub(super) struct Orchestration {
    #[arg(long, global = true)]
    terminal: Option<u32>,
    #[arg(long, global = true, conflicts_with = "retry_request")]
    request_id: Option<String>,
    #[arg(
        long,
        global = true,
        help = "기존 영수증을 재생합니다. 영수증이 없으면 실행하지 않습니다."
    )]
    retry_request: Option<String>,
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    RunCreate {
        #[arg(long)]
        objective: String,
    },
    RunCurrent,
    RunList,
    RunContract(RunContract),
    TaskCreate(TaskCreate),
    TaskTakeover {
        #[arg(long)]
        task: i64,
        #[arg(long)]
        workdir: Option<PathBuf>,
    },
    TaskList {
        #[arg(long = "run")]
        run_id: Option<i64>,
        #[arg(long)]
        ready: bool,
    },
    TaskUpdate {
        #[arg(long)]
        id: Option<i64>,
        #[arg(long, required_unless_present = "note")]
        status: Option<String>,
        #[arg(long)]
        note: Option<String>,
    },
    Slots,
    WorkerStart(Box<worker::Start>),
    WorkerShow {
        #[arg(long, alias = "id")]
        dispatch: i64,
    },
    WorkerRead {
        #[arg(long, alias = "id")]
        dispatch: i64,
        #[arg(long)]
        cursor: Option<u64>,
        #[arg(long)]
        limit: Option<u32>,
    },
    WorkerStop {
        #[arg(long, alias = "id")]
        dispatch: i64,
    },
    Send(mail::Send),
    Check(mail::Check),
    Peek(mail::Peek),
    Inbox(mail::Inbox),
    Ask {
        #[arg(long)]
        question: String,
        #[arg(long)]
        to: Option<String>,
    },
    Reply(mail::Reply),
    Decide(decision::Decide),
    DecideAnswer(decision::Answer),
    DecisionShow {
        #[arg(long)]
        id: i64,
    },
    DecisionList(decision::List),
    #[command(
        visible_alias = "request-result",
        about = "실행 대상의 요청 영수증을 조회합니다."
    )]
    RequestShow {
        #[arg(long)]
        request: String,
    },
}

#[derive(Args)]
struct TaskCreate {
    #[arg(long = "run")]
    run_id: Option<i64>,
    #[arg(long = "task-title", alias = "title")]
    title: Option<String>,
    #[arg(
        long,
        conflicts_with = "spec_file",
        required_unless_present = "spec_file"
    )]
    spec: Option<String>,
    #[arg(long)]
    spec_file: Option<PathBuf>,
    #[arg(long, value_parser = parse_deps)]
    deps: Option<Dependencies>,
    #[arg(long, value_parser = task_kind)]
    kind: Option<wire::TaskKind>,
    #[command(flatten)]
    fence: FenceArgs,
}

#[derive(Args)]
#[command(group(clap::ArgGroup::new("contract_action").args(["add", "remove", "list"]).required(true).multiple(true)))]
struct RunContract {
    #[arg(long = "run")]
    run_id: Option<i64>,
    #[arg(long, conflicts_with = "list")]
    add: Vec<String>,
    #[arg(long, conflicts_with = "list")]
    remove: Vec<String>,
    #[arg(long = "list", id = "list")]
    _list: bool,
}

#[derive(Args)]
struct FenceArgs {
    #[arg(long)]
    allow: Vec<String>,
    #[arg(long)]
    deny: Vec<String>,
    #[arg(long)]
    done_cmd: Vec<String>,
    #[arg(long)]
    verify_timeout: Option<u32>,
}

impl FenceArgs {
    fn into_wire(self) -> Option<wire::Fence> {
        let fence = wire::Fence {
            allow: self.allow,
            deny: self.deny,
            done_cmds: self.done_cmd,
            verify_timeout_secs: self.verify_timeout,
        };
        (fence != wire::Fence::default()).then_some(fence)
    }
}

struct Session {
    options: ConnectOptions,
    terminal: Option<u32>,
    request_id: Option<String>,
    replay_only: bool,
}

impl Session {
    fn caller(&self) -> Result<wire::Caller, Error> {
        Ok(wire::Caller {
            terminal: terminal::resolve(self.terminal)?,
        })
    }

    fn key(&self) -> Result<wire::RequestKey, Error> {
        Ok(wire::RequestKey {
            caller: self.caller()?,
            request_id: self
                .request_id
                .clone()
                .unwrap_or_else(|| Uuid::new_v4().to_string()),
            replay_only: false,
        })
    }

    fn read<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        request: &P,
        timeout: Duration,
    ) -> Result<R, Error> {
        Ok(Client::connect(&self.options)?.call_with_timeout(method, request, timeout)?)
    }

    fn retry<P: Serialize, R: DeserializeOwned>(
        &self,
        method: &str,
        request: &P,
        timeout: Duration,
    ) -> Result<R, Error> {
        if self.replay_only {
            return self.read(
                wire::REQUEST_REPLAY,
                &wire::RequestReplay {
                    method: method.into(),
                    request: serde_json::to_value(request)
                        .map_err(|error| Error::failure(error.to_string()))?,
                },
                RPC_TIMEOUT,
            );
        }
        let call = || Client::connect(&self.options)?.call_with_timeout(method, request, timeout);
        match call() {
            Err(ClientError::Io(_) | ClientError::Timeout | ClientError::DaemonExited) => call(),
            result => result,
        }
        .map_err(Error::from)
    }

    fn mutation(
        &self,
        method: &str,
        request: &impl Serialize,
        key: &wire::RequestKey,
    ) -> Result<Value, Error> {
        self.mutation_with_timeout(method, request, key, RPC_TIMEOUT)
    }

    fn mutation_with_timeout(
        &self,
        method: &str,
        request: &impl Serialize,
        key: &wire::RequestKey,
        timeout: Duration,
    ) -> Result<Value, Error> {
        let mut result: Value = self.retry(method, request, timeout).map_err(|mut error| {
            if error.next.is_none() {
                error.next = Some(format!(
                    "krill orchestration request-show --request {} --terminal {}",
                    key.request_id, key.caller.terminal
                ));
            }
            error
        })?;
        if let Some(object) = result.as_object_mut() {
            let _old = object.insert("request_id".into(), Value::String(key.request_id.clone()));
        }
        Ok(result)
    }
}

pub(super) fn execute(args: Orchestration, json: bool) -> Result<(), Error> {
    let session = Session {
        options: options()?,
        terminal: args.terminal,
        replay_only: args.retry_request.is_some(),
        request_id: args.retry_request.or(args.request_id),
    };
    let result = match args.action {
        action @ (Action::RunCreate { .. }
        | Action::RunCurrent
        | Action::RunList
        | Action::RunContract(_)
        | Action::TaskTakeover { .. }
        | Action::Slots
        | Action::TaskCreate(_)
        | Action::TaskList { .. }
        | Action::TaskUpdate { .. }) => run_task(&session, action),
        Action::WorkerStart(args) => worker::start(&session, *args),
        Action::WorkerShow { dispatch } => session.read(
            wire::WORKER_SHOW,
            &wire::WorkerId { id: dispatch },
            RPC_TIMEOUT,
        ),
        Action::WorkerRead {
            dispatch,
            cursor,
            limit,
        } => session.read(
            wire::WORKER_READ,
            &wire::WorkerRead {
                id: dispatch,
                cursor,
                limit,
            },
            RPC_TIMEOUT,
        ),
        Action::WorkerStop { dispatch } => {
            let key = session.key()?;
            session.mutation(
                wire::WORKER_STOP,
                &wire::WorkerStop {
                    key: key.clone(),
                    id: dispatch,
                },
                &key,
            )
        }
        Action::Send(args) => mail::send(&session, args),
        Action::Check(args) => mail::check(&session, args),
        Action::Peek(args) => mail::peek(&session, args),
        Action::Inbox(args) => mail::inbox(&session, args),
        Action::Ask { question, to } => {
            let key = session.key()?;
            session.mutation(
                wire::ASK,
                &wire::Ask {
                    key: key.clone(),
                    question,
                    to,
                },
                &key,
            )
        }
        Action::Reply(args) => mail::reply(&session, args),
        Action::Decide(args) => decision::decide(&session, args),
        Action::DecideAnswer(args) => decision::answer(&session, args),
        Action::DecisionShow { id } => decision::show(&session, id),
        Action::DecisionList(args) => decision::list(&session, &args),
        Action::RequestShow { request } => session.read(
            wire::REQUEST_SHOW,
            &wire::RequestKey {
                caller: session.caller()?,
                request_id: request,
                replay_only: false,
            },
            RPC_TIMEOUT,
        ),
    }?;
    show(result, json)
}

fn run_task(session: &Session, action: Action) -> Result<Value, Error> {
    match action {
        Action::RunCreate { objective } => {
            let key = session.key()?;
            session.mutation(
                wire::RUN_CREATE,
                &wire::RunCreate {
                    key: key.clone(),
                    objective,
                },
                &key,
            )
        }
        Action::RunCurrent => session.read(wire::RUN_CURRENT, &session.caller()?, RPC_TIMEOUT),
        Action::RunList => session.read(wire::RUN_LIST, &Empty {}, RPC_TIMEOUT),
        Action::RunContract(args) => run_contract(session, args),
        Action::TaskCreate(args) => create_task(session, args),
        Action::TaskTakeover { task, workdir } => takeover(session, task, workdir),
        Action::Slots => config::load(&session.options.paths)?
            .orch
            .unwrap_or_default()
            .table(),
        Action::TaskList { run_id, ready } => session.read(
            wire::TASK_LIST,
            &wire::TaskList {
                caller: session.caller()?,
                run_id,
                ready,
            },
            RPC_TIMEOUT,
        ),
        Action::TaskUpdate { id, status, note } => {
            let key = session.key()?;
            session.mutation(
                wire::TASK_UPDATE,
                &wire::TaskUpdate {
                    key: key.clone(),
                    id,
                    status,
                    note,
                },
                &key,
            )
        }
        _ => Err(Error::failure("지원하지 않는 run 또는 task 명령입니다")),
    }
}

fn create_task(session: &Session, args: TaskCreate) -> Result<Value, Error> {
    let key = session.key()?;
    let spec = read_text(args.spec, args.spec_file)?
        .ok_or_else(|| Error::usage("--spec 또는 --spec-file을 지정하세요"))?;
    session.mutation(
        wire::TASK_CREATE,
        &wire::TaskCreate {
            key: key.clone(),
            run_id: args.run_id,
            title: args.title,
            spec,
            deps: args.deps.unwrap_or_default().0,
            kind: args.kind,
            fence: args.fence.into_wire(),
        },
        &key,
    )
}

fn run_contract(session: &Session, args: RunContract) -> Result<Value, Error> {
    let key = session.key()?;
    session.mutation(
        wire::RUN_CONTRACT,
        &wire::RunContract {
            key: key.clone(),
            run_id: args.run_id,
            add: args.add,
            remove: args.remove,
        },
        &key,
    )
}

fn takeover(session: &Session, task_id: i64, workdir: Option<PathBuf>) -> Result<Value, Error> {
    let key = session.key()?;
    let workdir = workdir.map(fs::canonicalize).transpose()?;
    session.mutation(
        wire::TASK_TAKEOVER,
        &wire::TaskTakeover {
            key: key.clone(),
            task_id,
            workdir,
            env: run::environment()?,
        },
        &key,
    )
}

fn task_kind(text: &str) -> Result<wire::TaskKind, String> {
    text.parse()
        .map_err(|()| format!("지원하지 않는 작업 종류입니다: {text}"))
}

#[derive(Clone, Default)]
struct Dependencies(Vec<i64>);

fn parse_deps(text: &str) -> Result<Dependencies, serde_json::Error> {
    serde_json::from_str(text).map(Dependencies)
}

fn read_text(text: Option<String>, path: Option<PathBuf>) -> Result<Option<String>, Error> {
    match path {
        Some(path) if path.as_os_str() == "-" => {
            let mut content = String::new();
            let _read = io::stdin().read_to_string(&mut content)?;
            Ok(Some(content))
        }
        Some(path) => Ok(Some(fs::read_to_string(path)?)),
        None => Ok(text),
    }
}

fn show(result: Value, json: bool) -> Result<(), Error> {
    #[derive(Serialize)]
    struct Ordered {
        #[serde(flatten)]
        fields: Map<String, Value>,
        next: Value,
    }
    let Value::Object(mut fields) = result else {
        return Err(Error::failure(
            "orchestration 응답 형식이 올바르지 않습니다",
        ));
    };
    let next = fields.remove("next").unwrap_or(Value::Null);
    if json {
        return output::ok(&Ordered { fields, next }, true);
    }
    for (name, value) in fields {
        output::line(format_args!("{name}={value}"))?;
    }
    output::line(format_args!("Next: {}", next.as_str().unwrap_or_default()))
}
