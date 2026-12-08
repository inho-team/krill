use std::env;
use std::path::PathBuf;

use clap::Subcommand;
use krill_client::Client;
use krill_protocol::api::{self, Empty};
use krill_protocol::worktree::{
    Repo, RepoAddParams, RepoListResult, RepoSelector, RepoSetBaseParams,
};

use super::{Error, call, options};
use crate::output;

#[derive(Subcommand)]
pub(super) enum Action {
    #[command(about = "Git 저장소를 등록합니다.")]
    Add { path: PathBuf },
    #[command(about = "등록한 저장소를 나열합니다.")]
    List,
    #[command(about = "저장소의 경로와 기본 브랜치를 표시합니다.")]
    Show { repo: Option<String> },
    #[command(about = "새 worktree에 사용할 기본 Git 참조를 지정합니다.")]
    SetBase {
        base: String,
        #[arg(long)]
        repo: Option<String>,
    },
}

pub(super) fn execute(action: Action, json: bool) -> Result<(), Error> {
    let client = Client::connect(&options()?)?;
    match action {
        Action::Add { path } => {
            let path = std::path::absolute(path)?;
            let repo = call(&client, api::REPO_ADD, &RepoAddParams { path })?;
            show(&repo, json)
        }
        Action::List => {
            let result: RepoListResult = call(&client, api::REPO_LIST, &Empty {})?;
            if json {
                return output::ok(&result, true);
            }
            for repo in &result.repos {
                line(repo)?;
            }
            Ok(())
        }
        Action::Show { repo } => {
            let repo = call(&client, api::REPO_SHOW, &selector(repo)?)?;
            show(&repo, json)
        }
        Action::SetBase { base, repo } => {
            let args = RepoSetBaseParams {
                repo: selector(repo)?,
                base,
            };
            let repo = call(&client, api::REPO_SET_BASE, &args)?;
            show(&repo, json)
        }
    }
}

pub(super) fn selector(selector: Option<String>) -> Result<RepoSelector, Error> {
    Ok(RepoSelector {
        selector,
        cwd: env::current_dir()?,
    })
}

fn show(repo: &Repo, json: bool) -> Result<(), Error> {
    if json {
        output::ok(repo, true)
    } else {
        line(repo)
    }
}

fn line(repo: &Repo) -> Result<(), Error> {
    output::line(format_args!(
        "id:{}\t{}\t{}\tdefault_branch={}\tbase={}",
        repo.id,
        repo.name,
        repo.path.display(),
        repo.default_branch,
        repo.base.as_deref().unwrap_or("-"),
    ))
}
