use std::collections::BTreeSet;
use std::fs;
use std::io;
use std::path::Path;

use krill_core::git::{self, GitWorktree};
use krill_core::store::kv;
use krill_protocol::errors;
use krill_protocol::rpc::RpcError;
use krill_protocol::worktree::{Repo, Worktree, WorktreeRmParams, WorktreeRmResult};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::platform::TERMINATE_SIGNAL;
use crate::server::methods::terminal;

use super::{Server, db, git_error, io_error, resolve_worktree, rpc_error};

pub(super) fn execute(
    server: &Server,
    args: &WorktreeRmParams,
) -> Result<WorktreeRmResult, RpcError> {
    let row = resolve_worktree(server, &args.target, false, true)?;
    let repo = db(server, krill_core::store::Store::repos)?
        .into_iter()
        .find(|repo| repo.id == row.repo_id)
        .ok_or_else(|| rpc_error(-32003, errors::NOT_FOUND))?;
    let _block = server.runtime.block_worktree_spawns(&row.path);
    let before = observe(&repo, &row)?;
    let identity = verify_target(server, &repo, &row, &before, args.force)?;
    let ids = worktree_terminals(server, &row);
    let stopped = terminal::retire(server, &ids, TERMINATE_SIGNAL);
    if stopped != ids {
        let unresolved: Vec<_> = ids.difference(&stopped).collect();
        return Err(state_error(
            format!("terminal exit unconfirmed: {unresolved:?}"),
            &observe(&repo, &row)?,
        ));
    }
    let current = observe(&repo, &row)?;
    let Some(identity) = identity else {
        if before != current {
            return Err(state_error("worktree reappeared during removal", &current));
        }
        return finish(
            server,
            &row,
            &current,
            None,
            args.delete_branch,
            vec!["Git and disk already show the worktree removed".into()],
        );
    };
    if before != current || read_identity(&repo, &row)? != identity {
        return Err(state_error(
            "worktree identity or branch tip changed during removal",
            &current,
        ));
    }
    remove_and_finish(server, args, &repo, &row, before.tip.as_deref())
}

fn worktree_terminals(server: &Server, row: &Worktree) -> BTreeSet<u32> {
    server
        .runtime
        .list()
        .into_iter()
        .filter(|term| {
            term.worktree == Some(row.id)
                || term.cwd.as_ref().is_some_and(|cwd| {
                    cwd.starts_with(&row.path)
                        || cwd
                            .canonicalize()
                            .is_ok_and(|cwd| cwd.starts_with(&row.path))
                })
        })
        .map(|term| term.id.0)
        .collect()
}

fn remove_and_finish(
    server: &Server,
    args: &WorktreeRmParams,
    repo: &Repo,
    row: &Worktree,
    tip: Option<&str>,
) -> Result<WorktreeRmResult, RpcError> {
    let removal = git::worktree_remove(&repo.path, &row.path, args.force);
    let after = observe(repo, row)?;
    if after.registered.is_some() || after.path_exists {
        let detail = removal.err().map_or_else(
            || "worktree is still present after git worktree remove".into(),
            |error| error.to_string(),
        );
        return Err(state_error(detail, &after));
    }
    let warnings = removal
        .err()
        .map(|error| format!("git worktree remove: {error}"))
        .into_iter()
        .collect();
    finish(
        server,
        row,
        &after,
        Some((repo, tip)),
        args.delete_branch,
        warnings,
    )
}

fn finish(
    server: &Server,
    row: &Worktree,
    state: &Observation,
    removed: Option<(&Repo, Option<&str>)>,
    delete_branch: bool,
    mut warnings: Vec<String>,
) -> Result<WorktreeRmResult, RpcError> {
    db(server, |store| {
        store.remove_worktree_with(row.id, |tx| kv::remove(tx, &identity_key(row.id)))
    })
    .map_err(|error| state_error(error.message, state))?;
    let branch_deleted = if delete_branch {
        delete_branch_if_current(removed, state, &row.branch, &mut warnings)
    } else {
        false
    };
    Ok(WorktreeRmResult {
        id: row.id,
        branch_deleted,
        warnings,
    })
}

fn delete_branch_if_current(
    removed: Option<(&Repo, Option<&str>)>,
    state: &Observation,
    branch: &str,
    warnings: &mut Vec<String>,
) -> bool {
    let Some((repo, Some(tip))) = removed else {
        warnings
            .push("branch deletion skipped because the previous tip could not be verified".into());
        return false;
    };
    if state.tip.as_deref() != Some(tip) {
        warnings.push("branch deletion skipped because the tip changed".into());
        return false;
    }
    if let Err(error) = git::branch_delete_at(&repo.path, branch, tip) {
        let current = git::branch_tip(&repo.path, branch);
        let absent = current.as_ref().is_ok_and(Option::is_none);
        warnings.push(match current {
            Ok(Some(now)) => format!("branch deletion: {error}; branch now points to {now}"),
            Ok(None) => format!("branch deletion: {error}; ref is now absent"),
            Err(read) => format!("branch deletion: {error}; cannot read current tip: {read}"),
        });
        return absent;
    }
    true
}

#[derive(PartialEq)]
struct Observation {
    registered: Option<GitWorktree>,
    path_exists: bool,
    tip: Option<String>,
}

fn observe(repo: &Repo, row: &Worktree) -> Result<Observation, RpcError> {
    let path = git::git_path(&row.path);
    let registered = git::worktree_list(&repo.path)
        .map_err(|error| git_error(&error))?
        .into_iter()
        .find(|entry| git::git_path(&entry.path) == path);
    let path_exists = match fs::symlink_metadata(&row.path) {
        Ok(_) => true,
        Err(error) if error.kind() == io::ErrorKind::NotFound => false,
        Err(error) => return Err(io_error(&error)),
    };
    let tip = git::branch_tip(&repo.path, &row.branch).map_err(|error| git_error(&error))?;
    Ok(Observation {
        registered,
        path_exists,
        tip,
    })
}

fn state_error(detail: impl Into<String>, state: &Observation) -> RpcError {
    let registered = state.registered.is_some();
    let detail = format!(
        "{} (Git registered: {registered}, path exists: {})",
        detail.into(),
        state.path_exists
    );
    RpcError {
        code: -32003,
        message: errors::GIT_FAILED.into(),
        data: Some(json!({
            "detail": detail,
            "git_registered": registered,
            "path_exists": state.path_exists,
            "branch_tip": state.tip,
        })),
    }
}

fn verify_target(
    server: &Server,
    repo: &Repo,
    row: &Worktree,
    state: &Observation,
    force: bool,
) -> Result<Option<Identity>, RpcError> {
    let Some(entry) = &state.registered else {
        if state.path_exists {
            return Err(state_error(
                "path exists without the expected Git registration",
                state,
            ));
        }
        return Ok(None);
    };
    if entry.bare || entry.locked.is_some() || !state.path_exists || entry.prunable.is_some() {
        return Err(state_error(
            "Git registration is locked or its directory cannot be verified",
            state,
        ));
    }
    let expected = db(server, |store| {
        store.tx(|tx| kv::get(tx, &identity_key(row.id)))
    })?;
    let identity = read_identity(repo, row)?;
    if let Some(expected) = expected {
        let expected: Identity = serde_json::from_str(&expected)
            .map_err(|error| state_error(error.to_string(), state))?;
        if identity != expected {
            return Err(state_error("worktree was replaced", state));
        }
    } else if entry.branch.as_deref() != Some(row.branch.as_str()) {
        return Err(state_error(
            "Git registration no longer matches the managed branch",
            state,
        ));
    }
    if !force
        && !git::dirty_paths(&row.path)
            .map_err(|error| git_error(&error))?
            .is_empty()
    {
        return Err(state_error(
            "worktree contains modified or untracked files",
            state,
        ));
    }
    Ok(Some(identity))
}

#[derive(Debug, Eq, PartialEq, Deserialize, Serialize)]
pub(super) struct Identity {
    directory: (u64, u64),
    administration: (u64, u64),
}

pub(super) fn read_identity(repo: &Repo, row: &Worktree) -> Result<Identity, RpcError> {
    let admin = git::git_dir(&row.path).map_err(|error| git_error(&error))?;
    let common = git::common_dir(&repo.path).map_err(|error| git_error(&error))?;
    let root = git::toplevel(&row.path).map_err(|error| git_error(&error))?;
    if root.canonicalize().map_err(|error| io_error(&error))? != row.path
        || admin.parent() != Some(common.join("worktrees").as_path())
    {
        return Err(rpc_error(
            -32003,
            "Git worktree path identity does not match",
        ));
    }
    Ok(Identity {
        directory: file_identity(&row.path).map_err(|error| io_error(&error))?,
        administration: file_identity(&admin).map_err(|error| io_error(&error))?,
    })
}

pub(super) fn identity_key(id: i64) -> String {
    format!("worktree-identity:{id}")
}

fn file_identity(path: &Path) -> io::Result<(u64, u64)> {
    let metadata = fs::symlink_metadata(path)?;
    if !metadata.is_dir() || metadata.file_type().is_symlink() {
        return Err(io::Error::other(
            "expected a worktree directory, not a symlink",
        ));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        Ok((metadata.dev(), metadata.ino()))
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // Opening the Git directory also proves identity using its canonical registration path.
        Ok((
            u64::from(metadata.file_attributes()),
            metadata.creation_time(),
        ))
    }
}
