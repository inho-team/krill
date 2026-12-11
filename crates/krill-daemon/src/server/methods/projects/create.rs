use std::env;
use std::fs;
use std::path::Path;

use krill_core::git;
use krill_core::receipts::{self, Reservation};
use krill_core::store::{Store, kv};
use krill_core::worktree::{self, Allocation, Occupied, setup};
use krill_protocol::api;
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use krill_protocol::worktree::{
    Repo, SetupMode, Worktree, WorktreeCreateParams, WorktreeCreateResult, WorktreeSelector,
};

use crate::runtime::{RunRequest, Runtime};

use super::{
    Server, db, git_error, invalid, io_error, resolve_repo, resolve_worktree, rpc_error,
    selector_error, value,
};

pub(super) fn execute(
    server: &Server,
    mut args: WorktreeCreateParams,
) -> Result<WorktreeCreateResult, RpcError> {
    let Some(request_id) = args.request_id.take() else {
        return create(server, args);
    };
    if request_id.trim().is_empty() {
        return Err(invalid("request ID cannot be empty"));
    }
    let caller = args
        .caller
        .take()
        .map_or_else(|| "cli".into(), |id| id.to_string());
    let hash = receipts::payload_hash(api::WORKTREE_CREATE, &value(&args)?);
    match db(server, |store| {
        receipts::reserve(store, &caller, &request_id, &hash)
    })? {
        Reservation::Replay(result) => {
            serde_json::from_value(result).map_err(|error| rpc_error(-32003, error.to_string()))?
        }
        Reservation::Conflict => Err(rpc_error(-32003, errors::REQUEST_CONFLICT)),
        Reservation::Pending => Err(RpcError::with_next(
            -32003,
            errors::REQUEST_UNCONFIRMED,
            "krill worktree list",
        )),
        Reservation::New => {
            let result = create(server, args);
            let encoded = value(&result)?;
            db(server, |store| {
                receipts::complete(store, &caller, &request_id, &encoded)
            })?;
            result
        }
    }
}

fn create(server: &Server, args: WorktreeCreateParams) -> Result<WorktreeCreateResult, RpcError> {
    let repo = resolve_repo(server, &args.repo)?;
    let parent_id = args
        .parent
        .map(|selector| {
            resolve_worktree(
                server,
                &WorktreeSelector {
                    selector,
                    cwd: args.repo.cwd,
                },
                false,
                false,
            )
            .map(|row| row.id)
        })
        .transpose()?;
    let command = match args.setup {
        SetupMode::Run => setup::read(&repo.path).map_err(|error| io_error(&error))?,
        SetupMode::Skip => None,
    };
    let warnings = git::fetch(&repo.path, &repo.default_branch)
        .map(|warning| format!("git fetch: {warning}"))
        .into_iter()
        .collect();
    let base = worktree::resolve_base(
        args.base.as_deref().or(repo.base.as_deref()),
        &repo.default_branch,
        |reference| git::ref_exists(&repo.path, reference),
    )
    .map_err(|error| git_error(&error))?;
    let allocation = allocate(server, &repo, &args.name)?;
    let mut row = Worktree {
        id: 0,
        repo_id: repo.id,
        path: allocation.path,
        name: allocation.name,
        branch: allocation.branch,
        base,
        parent_id,
        display_name: None,
        comment: None,
        status: None,
    };
    git::worktree_add(&repo.path, &row.path, &row.branch, &row.base)
        .map_err(|error| git_error(&error))?;
    let identity = super::remove::read_identity(&repo, &row)?;
    let tip = git::branch_tip(&repo.path, &row.branch).map_err(|error| git_error(&error))?;
    let registered = db(server, |store| {
        store.add_worktree_with(&row, |tx, id| {
            kv::set(
                tx,
                &super::remove::identity_key(id),
                &serde_json::to_string(&identity)?,
            )
        })
    });
    row.id = match registered {
        Ok(id) => id,
        Err(error) => {
            rollback(&repo, &row, &identity, tip.as_deref());
            return Err(error);
        }
    };
    let mut result = WorktreeCreateResult {
        worktree: row,
        setup_terminal: None,
        warnings,
    };
    if let Some(command) = command {
        start_setup(&server.runtime, command, &mut result);
    }
    Ok(result)
}

fn allocate(server: &Server, repo: &Repo, name: &str) -> Result<Allocation, RpcError> {
    let root = worktree::root().map_err(|error| io_error(&error))?;
    fs::create_dir_all(&root).map_err(|error| io_error(&error))?;
    let root = root.canonicalize().map_err(|error| io_error(&error))?;
    let repo_name = worktree::sanitize_name(&repo.name).map_err(selector_error)?;
    let directory = root.join(&repo_name);
    fs::create_dir_all(&directory).map_err(|error| io_error(&error))?;
    if directory.canonicalize().map_err(|error| io_error(&error))? != directory {
        return Err(invalid(
            "worktree repository directory must not be a symlink",
        ));
    }
    let mut occupied = Occupied::default();
    for row in db(server, Store::worktrees)? {
        let _path = occupied.paths.insert(row.path);
        if row.repo_id == repo.id {
            let _name = occupied.names.insert(row.name);
            let _branch = occupied.branches.insert(row.branch);
        }
    }
    occupied
        .branches
        .extend(git::local_branches(&repo.path).map_err(|error| git_error(&error))?);
    occupied.paths.extend(
        git::worktree_list(&repo.path)
            .map_err(|error| git_error(&error))?
            .into_iter()
            .map(|row| row.path),
    );
    for entry in fs::read_dir(directory).map_err(|error| io_error(&error))? {
        let _path = occupied
            .paths
            .insert(entry.map_err(|error| io_error(&error))?.path());
    }
    let allocation =
        worktree::allocate(&root, &repo_name, name, &occupied).map_err(selector_error)?;
    if allocation.path.to_str().is_none() {
        return Err(invalid("worktree path must be UTF-8"));
    }
    Ok(allocation)
}

fn rollback(repo: &Repo, row: &Worktree, identity: &super::remove::Identity, tip: Option<&str>) {
    if super::remove::read_identity(repo, row).is_ok_and(|current| current == *identity)
        && git::worktree_remove(&repo.path, &row.path, false).is_ok()
        && let Some(tip) = tip
    {
        drop(git::branch_delete_at(&repo.path, &row.branch, tip));
    }
}

fn start_setup(runtime: &Runtime, command: String, result: &mut WorktreeCreateResult) {
    match runtime.spawn(setup_request(&result.worktree.path, command)) {
        Ok(id) => result.setup_terminal = Some(id.0),
        Err(error) => result.warnings.push(format!("setup: {error}")),
    }
}

fn setup_request(path: &Path, command: String) -> RunRequest {
    let env = env::vars_os()
        .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)))
        .collect();
    RunRequest {
        argv: vec!["sh".into(), "-c".into(), command],
        cwd: path.into(),
        env,
        label: Some("setup".into()),
        agent: None,
        cols: 80,
        rows: 24,
    }
}
