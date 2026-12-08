use std::path::{Path, PathBuf};
use std::sync::PoisonError;

use krill_core::git::{self, GitError};
use krill_core::store::{Store, StoreError};
use krill_core::worktree::{self, Record, Selector, WorktreeError};
use krill_protocol::api::{self, Empty};
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use krill_protocol::worktree::{
    Repo, RepoAddParams, RepoListResult, RepoSelector, RepoSetBaseParams, Worktree,
    WorktreeListParams, WorktreeListResult, WorktreeRmParams, WorktreeRmResult, WorktreeSelector,
    WorktreeSetParams, WorktreeShowParams,
};
use serde_json::{Value, json};

use super::{Server, params, rpc_error, value};

mod create;

pub(super) fn dispatch(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        api::REPO_LIST => {
            let _: Empty = params(args)?;
            value(RepoListResult {
                repos: db(server, Store::repos)?,
            })
        }
        api::REPO_SHOW => value(resolve_repo(server, &params(args)?)?),
        api::WORKTREE_LIST => value(list(server, &params(args)?)?),
        api::WORKTREE_SHOW => {
            let WorktreeShowParams { target, containing } = params(args)?;
            value(resolve_worktree(server, &target, containing, false)?)
        }
        _ => {
            let _mutation = server
                .projects
                .lock()
                .unwrap_or_else(PoisonError::into_inner);
            mutate(server, method, args)
        }
    }
}

fn mutate(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        api::REPO_ADD => value(add_repo(server, &params(args)?)?),
        api::REPO_SET_BASE => value(set_base(server, &params(args)?)?),
        api::WORKTREE_CREATE => value(create::execute(server, params(args)?)?),
        api::WORKTREE_RM => value(remove(server, &params(args)?)?),
        api::WORKTREE_SET => {
            let patch: WorktreeSetParams = params(args)?;
            let row = resolve_worktree(server, &patch.target, false, false)?;
            value(db(server, |store| store.set_worktree(row.id, &patch))?)
        }
        _ => Err(rpc_error(-32601, "method_not_found")),
    }
}

fn add_repo(server: &Server, args: &RepoAddParams) -> Result<Repo, RpcError> {
    require_absolute(&args.path)?;
    let root = git::toplevel(&args.path).map_err(|error| git_error(&error))?;
    let root = root.canonicalize().map_err(|error| io_error(&error))?;
    if let Some(existing) = db(server, Store::repos)?
        .into_iter()
        .find(|row| row.path == root)
    {
        return Ok(existing);
    }
    let path = root
        .to_str()
        .ok_or_else(|| invalid("repository path must be UTF-8"))?;
    let name = root
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or_else(|| invalid("repository path must have a directory name"))?;
    let branch = git::default_branch(&root).map_err(|error| git_error(&error))?;
    db(server, |store| store.add_repo(path, name, &branch))
}

fn set_base(server: &Server, args: &RepoSetBaseParams) -> Result<Repo, RpcError> {
    let repo = resolve_repo(server, &args.repo)?;
    let base = worktree::resolve_base(Some(&args.base), &repo.default_branch, |reference| {
        git::ref_exists(&repo.path, reference)
    })
    .map_err(|error| git_error(&error))?;
    db(server, |store| store.set_repo_base(repo.id, &base))
}

fn resolve_repo(server: &Server, target: &RepoSelector) -> Result<Repo, RpcError> {
    require_absolute(&target.cwd)?;
    let repos = db(server, Store::repos)?;
    let Some(selector) = target.selector.as_deref() else {
        let cwd = canonical(&target.cwd);
        let repo_id = db(server, Store::worktrees)?
            .into_iter()
            .filter(|row| cwd.starts_with(&row.path))
            .max_by_key(|row| row.path.components().count())
            .map(|row| row.repo_id);
        if let Some(id) = repo_id {
            return unique_repo(repos.into_iter().filter(|row| row.id == id));
        }
        let root = git::toplevel(&cwd).ok().map(|path| canonical(&path));
        return unique_repo(
            repos
                .into_iter()
                .filter(|row| root.as_ref() == Some(&row.path)),
        );
    };
    if let Some(id) = selector.strip_prefix("id:") {
        let id = id
            .parse::<i64>()
            .ok()
            .filter(|id| *id > 0)
            .ok_or_else(|| invalid("invalid repository ID"))?;
        return unique_repo(repos.into_iter().filter(|row| row.id == id));
    }
    let path = canonical(
        &target
            .cwd
            .join(selector.strip_prefix("path:").unwrap_or(selector)),
    );
    let name = selector.strip_prefix("name:").unwrap_or(selector);
    unique_repo(repos.into_iter().filter(|row| {
        if selector.starts_with("path:") {
            row.path == path
        } else if selector.starts_with("name:") {
            row.name == name
        } else {
            row.name == name || row.path == path
        }
    }))
}

fn unique_repo(mut repos: impl Iterator<Item = Repo>) -> Result<Repo, RpcError> {
    let first = repos
        .next()
        .ok_or_else(|| rpc_error(-32003, errors::NOT_FOUND))?;
    if repos.next().is_some() {
        return Err(rpc_error(-32003, errors::SELECTOR_AMBIGUOUS));
    }
    Ok(first)
}

fn list(server: &Server, args: &WorktreeListParams) -> Result<WorktreeListResult, RpcError> {
    let repo_id = args
        .repo
        .as_ref()
        .map(|repo| resolve_repo(server, repo))
        .transpose()?
        .map(|row| row.id);
    let mut worktrees = db(server, Store::worktrees)?;
    worktrees.retain(|row| repo_id.is_none_or(|id| row.repo_id == id));
    Ok(WorktreeListResult { worktrees })
}

fn resolve_worktree(
    server: &Server,
    target: &WorktreeSelector,
    containing: bool,
    explicit: bool,
) -> Result<Worktree, RpcError> {
    require_absolute(&target.cwd)?;
    let mut selector = Selector::parse(&target.selector).map_err(selector_error)?;
    if explicit {
        selector.require_explicit().map_err(selector_error)?;
    }
    let mut cwd = canonical(&target.cwd);
    if let Selector::Path(path) = &mut selector {
        *path = canonical(&cwd.join(&*path));
        if containing {
            cwd.clone_from(path);
            selector = Selector::Current;
        }
    } else if containing {
        return Err(invalid("containing lookup requires a path selector"));
    }
    let rows = db(server, Store::worktrees)?;
    let records: Vec<_> = rows
        .iter()
        .filter_map(|row| {
            Some(Record {
                id: u64::try_from(row.id).ok()?,
                name: row.name.clone(),
                branch: row.branch.clone(),
                path: row.path.clone(),
            })
        })
        .collect();
    let record = worktree::select(&records, &selector, &cwd).map_err(selector_error)?;
    rows.into_iter()
        .find(|row| u64::try_from(row.id) == Ok(record.id))
        .ok_or_else(|| rpc_error(-32003, errors::NOT_FOUND))
}

fn remove(server: &Server, args: &WorktreeRmParams) -> Result<WorktreeRmResult, RpcError> {
    let row = resolve_worktree(server, &args.target, false, true)?;
    let repo = db(server, Store::repos)?
        .into_iter()
        .find(|repo| repo.id == row.repo_id)
        .ok_or_else(|| rpc_error(-32003, errors::NOT_FOUND))?;
    git::worktree_remove(&repo.path, &row.path, args.force).map_err(|error| git_error(&error))?;
    db(server, |store| store.remove_worktree(row.id))?;
    let mut result = WorktreeRmResult {
        id: row.id,
        branch_deleted: false,
        warnings: Vec::new(),
    };
    if args.delete_branch {
        match git::branch_delete(&repo.path, &row.branch) {
            Ok(()) => result.branch_deleted = true,
            Err(error) => result.warnings.push(format!("git branch -D: {error}")),
        }
    }
    Ok(result)
}

fn canonical(path: &Path) -> PathBuf {
    path.canonicalize().unwrap_or_else(|_| path.into())
}

fn require_absolute(path: &Path) -> Result<(), RpcError> {
    if path.is_absolute() {
        Ok(())
    } else {
        Err(invalid("expected an absolute path"))
    }
}

fn db<T>(
    server: &Server,
    callback: impl FnOnce(&mut Store) -> Result<T, StoreError>,
) -> Result<T, RpcError> {
    server
        .store
        .with(callback)
        .map_err(|error| rpc_error(-32003, error.to_string()))
}

fn selector_error(error: WorktreeError) -> RpcError {
    let code = if error.code() == errors::INVALID_PARAMS {
        -32602
    } else {
        -32003
    };
    RpcError {
        code,
        message: error.code().into(),
        data: Some(json!({"detail": error.to_string()})),
    }
}

fn invalid(detail: &str) -> RpcError {
    RpcError {
        code: -32602,
        message: errors::INVALID_PARAMS.into(),
        data: Some(json!({"detail": detail})),
    }
}

fn git_error(error: &GitError) -> RpcError {
    RpcError {
        code: -32003,
        message: error.code().into(),
        data: Some(json!({"detail": error.to_string()})),
    }
}

fn io_error(error: &std::io::Error) -> RpcError {
    rpc_error(-32003, error.to_string())
}
