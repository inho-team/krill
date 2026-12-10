//! `krill git`: status, history, commits, pushes, branches, and pull requests through the daemon.

use std::path::{Component, Path, PathBuf};
use std::time::Duration;

use clap::{Args, Subcommand};
use krill_client::events::Events;
use krill_client::{Client, ClientError};
use krill_protocol::api::Event;
use krill_protocol::git::{
    CheckoutParams, CheckoutResult, CommitParams, FilesParams, GIT_BRANCHES, GIT_CHECKOUT,
    GIT_CHERRY_PICK, GIT_COMMIT, GIT_JOB, GIT_LOG, GIT_PR, GIT_PR_CREATE, GIT_PUSH, GIT_REVERT,
    GIT_SEQUENCE, GIT_SHOW_COMMIT, GIT_STAGE, GIT_STATUS, GIT_UNSTAGE, GitBranches, GitJob,
    GitShow, GitStatus, GitStatusParams, JobOutcome, JobParams, JobStarted, LogParams, LogResult,
    PickOutcome, PickParams, PrCreateParams, PrResult, PushParams, SequenceAction, SequenceParams,
    ShowParams,
};
use serde::Serialize;
use serde::de::DeserializeOwned;
use serde_json::Value;

use super::{Error, options};
use crate::output;

mod show;

/// Git itself stops after 30 seconds; this leaves room for the reply.
const RPC_TIMEOUT: Duration = Duration::from_secs(45);

#[derive(Args)]
pub(super) struct Git {
    #[arg(
        long,
        global = true,
        help = "대상 worktree 안의 경로입니다. 기본은 현재 디렉터리입니다."
    )]
    path: Option<PathBuf>,
    #[command(subcommand)]
    action: Action,
}

#[derive(Subcommand)]
enum Action {
    #[command(about = "브랜치와 변경 파일, 진행 중인 작업을 표시합니다.")]
    Status,
    #[command(about = "커밋 기록을 최신순으로 표시합니다.")]
    Log {
        #[arg(help = "시작 리비전입니다. 기본은 HEAD입니다.")]
        rev: Option<String>,
        #[arg(short = 'n', long, help = "표시할 커밋 수입니다(기본 50, 최대 200).")]
        limit: Option<u32>,
        #[arg(long, help = "앞에서 건너뛸 커밋 수입니다.")]
        skip: Option<u32>,
    },
    #[command(about = "커밋 하나의 메시지와 변경 내용을 표시합니다.")]
    Show { commit: String },
    #[command(about = "로컬 브랜치와 origin 브랜치를 표시합니다.")]
    Branches,
    #[command(about = "파일을 stage합니다(삭제 포함).")]
    Stage {
        #[arg(required = true)]
        files: Vec<PathBuf>,
    },
    #[command(about = "파일을 unstage합니다. 작업 사본은 그대로 둡니다.")]
    Unstage {
        #[arg(required = true)]
        files: Vec<PathBuf>,
    },
    #[command(about = "stage한 변경을 커밋합니다.")]
    Commit {
        #[arg(short, long, help = "커밋 메시지입니다.")]
        message: String,
    },
    #[command(
        about = "현재 브랜치를 push합니다. upstream이 없으면 origin에 같은 이름으로 올립니다."
    )]
    Push,
    #[command(about = "브랜치로 전환하거나 새 브랜치를 만듭니다.")]
    Checkout {
        branch: String,
        #[arg(short = 'b', help = "새 브랜치를 만듭니다.")]
        create: bool,
        #[arg(long, requires = "create", help = "새 브랜치의 시작 커밋입니다.")]
        from: Option<String>,
    },
    #[command(about = "커밋을 현재 브랜치에 적용합니다.")]
    CherryPick {
        #[arg(required = true)]
        commits: Vec<String>,
    },
    #[command(about = "커밋을 되돌리는 새 커밋을 만듭니다.")]
    Revert {
        #[arg(required = true)]
        commits: Vec<String>,
    },
    #[command(about = "충돌을 해결하고 stage한 뒤 cherry-pick·revert를 이어 갑니다.")]
    Continue,
    #[command(about = "멈춘 커밋을 건너뛰고 cherry-pick·revert를 이어 갑니다.")]
    Skip,
    #[command(about = "cherry-pick·revert를 중단하고 시작 전으로 돌아갑니다.")]
    Abort,
    #[command(about = "현재 브랜치의 GitHub PR을 표시하거나 만듭니다.")]
    Pr {
        #[command(subcommand)]
        action: Option<PrAction>,
    },
}

#[derive(Subcommand)]
enum PrAction {
    #[command(about = "현재 브랜치로 PR을 만듭니다. 브랜치를 먼저 push해야 합니다.")]
    Create {
        #[arg(long)]
        title: String,
        #[arg(long, default_value = "")]
        body: String,
        #[arg(long, help = "대상 브랜치입니다. 기본은 저장소 기본 브랜치입니다.")]
        base: Option<String>,
        #[arg(long)]
        draft: bool,
    },
}

pub(super) fn execute(args: Git, json: bool) -> Result<(), Error> {
    let cwd = std::env::current_dir()?;
    let dir = match args.path {
        Some(path) => std::path::absolute(path)?,
        None => cwd.clone(),
    };
    let path = dir.to_string_lossy().into_owned();
    let client = Client::connect(&options()?)?;
    match args.action {
        action @ (Action::Status
        | Action::Log { .. }
        | Action::Show { .. }
        | Action::Branches
        | Action::Pr { action: None }) => query(&client, action, path, json),
        action @ (Action::Stage { .. } | Action::Unstage { .. }) => {
            files(&client, action, &cwd, path, json)
        }
        Action::Commit { message } => {
            let params = CommitParams {
                path: path.clone(),
                message,
                request_id: None,
            };
            run_job(&client, GIT_COMMIT, &params, &path, json)
        }
        Action::Push => {
            let params = PushParams {
                path: path.clone(),
                request_id: None,
            };
            run_job(&client, GIT_PUSH, &params, &path, json)
        }
        Action::Checkout {
            branch,
            create,
            from,
        } => {
            let params = CheckoutParams {
                path,
                branch,
                create,
                start: from,
                request_id: None,
            };
            let result: CheckoutResult = call(&client, GIT_CHECKOUT, &params)?;
            show::checkout(&result, json)
        }
        Action::CherryPick { commits } => pick(&client, GIT_CHERRY_PICK, path, commits, json),
        Action::Revert { commits } => pick(&client, GIT_REVERT, path, commits, json),
        Action::Continue => sequence(&client, path, SequenceAction::Continue, json),
        Action::Skip => sequence(&client, path, SequenceAction::Skip, json),
        Action::Abort => sequence(&client, path, SequenceAction::Abort, json),
        Action::Pr {
            action:
                Some(PrAction::Create {
                    title,
                    body,
                    base,
                    draft,
                }),
        } => {
            let params = PrCreateParams {
                path: path.clone(),
                title,
                body,
                base,
                draft,
                request_id: None,
            };
            run_job(&client, GIT_PR_CREATE, &params, &path, json)
        }
    }
}

fn query(client: &Client, action: Action, path: String, json: bool) -> Result<(), Error> {
    match action {
        Action::Status => {
            let status: GitStatus = call(client, GIT_STATUS, &GitStatusParams { path })?;
            show::status(&status, json)
        }
        Action::Log { rev, limit, skip } => {
            let params = LogParams {
                path,
                rev,
                limit,
                skip,
            };
            let log: LogResult = call(client, GIT_LOG, &params)?;
            show::log(&log, json)
        }
        Action::Show { commit } => {
            let shown: GitShow = call(client, GIT_SHOW_COMMIT, &ShowParams { path, commit })?;
            show::commit(&shown, json)
        }
        Action::Branches => {
            let branches: GitBranches = call(client, GIT_BRANCHES, &GitStatusParams { path })?;
            show::branches(&branches, json)
        }
        _ => {
            let result: PrResult = call(client, GIT_PR, &GitStatusParams { path })?;
            show::pr(result.pr.as_ref(), json)
        }
    }
}

fn files(
    client: &Client,
    action: Action,
    cwd: &Path,
    path: String,
    json: bool,
) -> Result<(), Error> {
    let (method, files, verb) = match action {
        Action::Stage { files } => (GIT_STAGE, files, "stage"),
        Action::Unstage { files } => (GIT_UNSTAGE, files, "unstage"),
        _ => return Err(Error::usage("stage나 unstage만 파일을 받습니다")),
    };
    let status: GitStatus = call(client, GIT_STATUS, &GitStatusParams { path: path.clone() })?;
    let root = PathBuf::from(&status.root);
    let files = files
        .iter()
        .map(|file| relative_to_root(&root, cwd, file))
        .collect::<Result<Vec<_>, _>>()?;
    let count = files.len();
    let params = FilesParams {
        path,
        files,
        request_id: None,
    };
    let result: Value = call(client, method, &params)?;
    if json {
        return output::ok(&result, true);
    }
    output::line(format_args!("파일 {count}개를 {verb}했습니다"))
}

/// Turns a path typed relative to `cwd` into one relative to the worktree root.
fn relative_to_root(root: &Path, cwd: &Path, file: &Path) -> Result<String, Error> {
    let base = cwd.canonicalize().unwrap_or_else(|_| cwd.to_path_buf());
    let mut joined = PathBuf::new();
    for component in base.join(file).components() {
        match component {
            Component::ParentDir => {
                let _parent = joined.pop();
            }
            Component::CurDir => {}
            other => joined.push(other),
        }
    }
    let root = root.canonicalize().unwrap_or_else(|_| root.to_path_buf());
    joined
        .strip_prefix(&root)
        .map(|relative| relative.to_string_lossy().replace('\\', "/"))
        .map_err(|_| Error::usage(format!("worktree 밖의 경로입니다: {}", file.display())))
}

fn pick(
    client: &Client,
    method: &str,
    path: String,
    commits: Vec<String>,
    json: bool,
) -> Result<(), Error> {
    let params = PickParams {
        path,
        commits,
        request_id: None,
    };
    let outcome: PickOutcome = call(client, method, &params)?;
    show::pick(&outcome, json)
}

fn sequence(
    client: &Client,
    path: String,
    action: SequenceAction,
    json: bool,
) -> Result<(), Error> {
    let params = SequenceParams {
        path,
        action,
        request_id: None,
    };
    let outcome: PickOutcome = call(client, GIT_SEQUENCE, &params)?;
    show::pick(&outcome, json)
}

/// Starts a job, waits for its `git_job` event, and prints its outcome.
fn run_job(
    client: &Client,
    method: &str,
    params: &impl Serialize,
    path: &str,
    json: bool,
) -> Result<(), Error> {
    let mut events = Events::subscribe(&Client::connect(&options()?)?)?;
    let started: JobStarted = call(client, method, params)?;
    let finished = |client: &Client| -> Result<Option<GitJob>, Error> {
        let job: GitJob = call(
            client,
            GIT_JOB,
            &JobParams {
                path: path.to_owned(),
                job: started.job,
            },
        )?;
        Ok((!job.running).then_some(job))
    };
    // The job may already have finished before the subscription saw its event.
    let mut done = finished(client)?;
    while done.is_none() {
        if let Event::GitJob { job, .. } = events.next()?
            && job == started.job
        {
            done = finished(client)?;
        }
    }
    let Some(job) = done else {
        return Err(Error::failure("git 작업 결과를 읽지 못했습니다"));
    };
    match job.outcome {
        Some(JobOutcome::Failed { code, message }) => Err(failure(&code, &message)),
        Some(outcome) => show::job(&outcome, json),
        None => Err(Error::failure("git 작업 결과가 없습니다")),
    }
}

fn call<P: Serialize, R: DeserializeOwned>(
    client: &Client,
    method: &str,
    params: &P,
) -> Result<R, Error> {
    client
        .call_with_timeout(method, params, RPC_TIMEOUT)
        .map_err(|error| match error {
            ClientError::Rpc(ref rpc) if known(&rpc.message) => failure(&rpc.message, &rpc.message),
            other => Error::from(other),
        })
}

fn known(code: &str) -> bool {
    hint(code).is_some()
}

fn hint(code: &str) -> Option<&'static str> {
    Some(match code {
        "git_busy" => "같은 저장소에서 다른 git 작업이 진행 중입니다. 잠시 후 다시 시도하세요",
        "nothing_to_commit" => "stage한 변경이 없습니다. krill git stage로 먼저 추가하세요",
        "branch_not_pushed" => "브랜치를 먼저 push하세요 (krill git push)",
        "operation_in_progress" => {
            "진행 중인 cherry-pick·revert·merge·rebase가 있습니다. krill git status로 확인하세요"
        }
        "gh_unavailable" => "gh를 찾지 못했습니다. GitHub CLI를 설치하세요",
        "gh_auth" => "gh가 github.com에 로그인돼 있지 않습니다. gh auth login을 실행하세요",
        "unsupported_forge" => "upstream이 github.com 저장소가 아닙니다",
        "not_a_repository" => "git 저장소 안이 아닙니다",
        _ => return None,
    })
}

fn failure(code: &str, message: &str) -> Error {
    let text = hint(code).map_or_else(|| message.to_owned(), str::to_owned);
    Error {
        kind: if hint(code).is_some() {
            code.to_owned()
        } else {
            "git_failed".to_owned()
        },
        ..Error::failure(text)
    }
}
