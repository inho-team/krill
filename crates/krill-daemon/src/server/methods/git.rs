use std::path::Path;

use std::time::Duration;

use krill_core::git::{self, GitError, HunkTarget, NewPr, PickKind};
use krill_protocol::api::{Empty, NOT_A_REPOSITORY};
use krill_protocol::errors;
use krill_protocol::git::{
    CheckoutParams, CommitParams, FilesParams, GIT_BLAME, GIT_BRANCHES, GIT_CHECKOUT,
    GIT_CHERRY_PICK, GIT_COMMIT, GIT_JOB, GIT_LOG, GIT_LOG_FILE, GIT_PR, GIT_PR_CREATE, GIT_PUSH,
    GIT_REVERT, GIT_REVERT_HUNK, GIT_SEQUENCE, GIT_SHOW, GIT_SHOW_COMMIT, GIT_STAGE, GIT_UNSTAGE,
    GitBlameResult, GitDiffParams, GitHunkParams, GitLogFileParams, GitLogFileResult,
    GitPathParams, GitShowParams, GitShowResult, GitStatusParams, JobKind, JobOutcome, JobParams,
    LogParams, LogResult, PickParams, PrCreateParams, PrResult, PushParams, SequenceParams,
    ShowParams,
};
use krill_protocol::rpc::RpcError;
use serde::Serialize;
use serde_json::Value;

use crate::editor::{EditorError, Peer};
use crate::git_ops::{Failure, GitOps};
use crate::server::connection::RESPONSE_BYTES;

use super::{Server, editor, params, rpc_error, value};

const DEFAULT_LOG: u32 = 50;
/// Commit hooks such as linters or test runs may take minutes.
const COMMIT_TIMEOUT: Duration = Duration::from_mins(10);
const PUSH_TIMEOUT: Duration = Duration::from_mins(3);
const PR_TIMEOUT: Duration = Duration::from_mins(2);

// The response includes the frame header, RPC identifier, and fixed result fields.
const RESULT_BUDGET: usize = RESPONSE_BYTES - 128;

pub(super) fn status(params: &GitStatusParams) -> Result<Value, RpcError> {
    let mut status = git::status(Path::new(&params.path)).map_err(|error| git_error(&error))?;
    let mut bytes = json_size(&status.root)? + json_size(&status.branch)?;
    let mut kept = 0;
    for entry in &status.entries {
        bytes += json_size(entry)? + 1;
        if bytes > RESULT_BUDGET {
            break;
        }
        kept += 1;
    }
    status.truncated |= kept < status.entries.len();
    status.entries.truncate(kept);
    value(status)
}

pub(super) fn diff(params: &GitDiffParams) -> Result<Value, RpcError> {
    let mut patch = git::diff(Path::new(&params.path), &params.file, params.staged)
        .map_err(|error| git_error(&error))?;
    let mut bytes = 0;
    if let Some(end) = patch.text.char_indices().find_map(|(offset, c)| {
        bytes += quoted_size(c);
        (bytes > RESULT_BUDGET).then_some(offset)
    }) {
        patch.text.truncate(end);
        patch.truncated = true;
    }
    value(patch)
}

fn quoted_size(c: char) -> usize {
    match c {
        '"' | '\\' | '\n' | '\r' | '\t' | '\u{08}' | '\u{0c}' => 2,
        c if c <= '\u{1f}' => 6,
        _ => c.len_utf8(),
    }
}

fn json_size(value: &impl Serialize) -> Result<usize, RpcError> {
    serde_json::to_vec(value)
        .map(|encoded| encoded.len())
        .map_err(|error| rpc_error(-32003, error.to_string()))
}

fn git_error(error: &GitError) -> RpcError {
    match error.code() {
        errors::NOT_A_REPOSITORY => rpc_error(NOT_A_REPOSITORY, errors::NOT_A_REPOSITORY),
        errors::INVALID_PARAMS => EditorError::Invalid(error.to_string()).into(),
        errors::NOT_FOUND | errors::FS_TOO_LARGE => {
            EditorError::code(error.code(), error.to_string()).into()
        }
        errors::RESPONSE_TOO_LARGE => rpc_error(-32000, errors::RESPONSE_TOO_LARGE),
        errors::GIT_FAILED => rpc_error(-32003, error.to_string()),
        // Coded failures such as `git_busy` travel as their stable code.
        code => rpc_error(-32003, code),
    }
}

/// Git methods beyond status and diff.
pub(super) fn call(server: &Server, method: &str, args: Value) -> Result<Value, RpcError> {
    match method {
        GIT_LOG => params(args).and_then(|p: LogParams| {
            let limit = p.limit.unwrap_or(DEFAULT_LOG);
            let commits = git::log(
                Path::new(&p.path),
                p.rev.as_deref(),
                limit,
                p.skip.unwrap_or(0),
            );
            value(LogResult {
                commits: commits.map_err(|error| git_error(&error))?,
            })
        }),
        GIT_SHOW_COMMIT => params(args).and_then(|p: ShowParams| {
            let mut shown =
                git::show_commit(Path::new(&p.path), &p.commit).map_err(|e| git_error(&e))?;
            shown.truncated |= truncate(&mut shown.patch);
            value(shown)
        }),
        GIT_BRANCHES => params(args).and_then(|p: GitStatusParams| {
            value(git::branches(Path::new(&p.path)).map_err(|error| git_error(&error))?)
        }),
        GIT_PR => params(args).and_then(|p: GitStatusParams| {
            let gh = gh()?;
            let pr = git::pr_view(Path::new(&p.path), &gh).map_err(|error| git_error(&error))?;
            value(PrResult { pr })
        }),
        GIT_JOB => params(args).and_then(|p: JobParams| match server.git_ops.job(p.job) {
            Some(job) => value(job),
            None => Err(rpc_error(-32003, errors::NOT_FOUND)),
        }),
        GIT_COMMIT | GIT_PUSH | GIT_PR_CREATE => start_job(&server.git_ops, method, args),
        _ => write(&server.git_ops, method, args),
    }
}

fn write(ops: &GitOps, method: &str, args: Value) -> Result<Value, RpcError> {
    let reply = match method {
        GIT_STAGE | GIT_UNSTAGE => {
            let p: FilesParams = params(args)?;
            let stage = method == GIT_STAGE;
            ops.write(Path::new(&p.path), p.request_id.as_deref(), |root| {
                if stage {
                    git::stage(root, &p.files)
                } else {
                    git::unstage(root, &p.files)
                }
                .map(|()| Value::Null)
            })
        }
        GIT_CHECKOUT => {
            let p: CheckoutParams = params(args)?;
            ops.write(Path::new(&p.path), p.request_id.as_deref(), |root| {
                git::checkout(root, &p.branch, p.create, p.start.as_deref()).and_then(json)
            })
        }
        GIT_CHERRY_PICK | GIT_REVERT => {
            let p: PickParams = params(args)?;
            let kind = if method == GIT_REVERT {
                PickKind::Revert
            } else {
                PickKind::CherryPick
            };
            ops.write(Path::new(&p.path), p.request_id.as_deref(), |root| {
                git::pick(root, kind, &p.commits).and_then(json)
            })
        }
        GIT_SEQUENCE => {
            let p: SequenceParams = params(args)?;
            ops.write(Path::new(&p.path), p.request_id.as_deref(), |root| {
                git::sequence(root, p.action).and_then(json)
            })
        }
        _ => return Err(rpc_error(-32601, "method_not_found")),
    };
    reply.map_err(|failure| failure_error(&failure))
}

fn start_job(ops: &GitOps, method: &str, args: Value) -> Result<Value, RpcError> {
    let reply = match method {
        GIT_COMMIT => {
            let p: CommitParams = params(args)?;
            ops.start_job(
                Path::new(&p.path),
                p.request_id.as_deref(),
                JobKind::Commit,
                git::ensure_committable,
                move |root| {
                    git::commit_observed(root, &p.message, COMMIT_TIMEOUT)
                        .map(|(commit, warning)| JobOutcome::Commit { commit, warning })
                },
            )
        }
        GIT_PUSH => {
            let p: PushParams = params(args)?;
            ops.start_job(
                Path::new(&p.path),
                p.request_id.as_deref(),
                JobKind::Push,
                |_: &Path| Ok(()),
                |root| git::push(root, PUSH_TIMEOUT).map(JobOutcome::Push),
            )
        }
        _ => {
            let p: PrCreateParams = params(args)?;
            let gh = gh()?;
            ops.start_job(
                Path::new(&p.path),
                p.request_id.as_deref(),
                JobKind::PrCreate,
                |_: &Path| Ok(()),
                move |root| {
                    let pr = NewPr {
                        title: &p.title,
                        body: &p.body,
                        base: p.base.as_deref(),
                        draft: p.draft,
                    };
                    git::pr_create(root, &gh, &pr, PR_TIMEOUT).map(|pr| JobOutcome::PrCreate { pr })
                },
            )
        }
    };
    reply.map_err(|failure| failure_error(&failure))
}

fn gh() -> Result<std::path::PathBuf, RpcError> {
    git::find_gh(None).ok_or_else(|| rpc_error(-32003, errors::GH_UNAVAILABLE))
}

fn json(result: impl Serialize) -> Result<Value, GitError> {
    serde_json::to_value(result).map_err(|error| GitError::from(std::io::Error::other(error)))
}

fn truncate(text: &mut String) -> bool {
    let mut bytes = 0;
    let end = text.char_indices().find_map(|(offset, c)| {
        bytes += quoted_size(c);
        (bytes > RESULT_BUDGET).then_some(offset)
    });
    end.is_some_and(|end| {
        text.truncate(end);
        true
    })
}

fn failure_error(failure: &Failure) -> RpcError {
    if failure.code == errors::NOT_A_REPOSITORY {
        rpc_error(NOT_A_REPOSITORY, errors::NOT_A_REPOSITORY)
    } else if failure.code == errors::GIT_FAILED {
        rpc_error(-32003, failure.message.clone())
    } else {
        rpc_error(-32003, failure.code.clone())
    }
}

pub(super) fn editor_call(
    server: &Server,
    peer: &Peer,
    method: &str,
    args: &Value,
) -> Result<Value, RpcError> {
    match method {
        GIT_BLAME => {
            let GitPathParams { path } = editor::editor_params(args)?;
            let file = editor::resolve(server, &path)?;
            let lines = git::blame(&file).map_err(|error| git_error(&error))?;
            value(GitBlameResult { lines })
        }
        GIT_LOG_FILE => {
            let GitLogFileParams { path, limit } = editor::editor_params(args)?;
            let file = editor::resolve(server, &path)?;
            let commits = git::log_file(&file, limit).map_err(|error| git_error(&error))?;
            value(GitLogFileResult { commits })
        }
        GIT_SHOW => {
            let GitShowParams { path, commit } = editor::editor_params(args)?;
            let file = editor::resolve(server, &path)?;
            show(&file, &commit)
        }
        _ => {
            let GitHunkParams { key, path, patch } = editor::editor_params(args)?;
            server
                .editor
                .receipts
                .run(peer.conn, method, &key, args, || {
                    let _disk = server.editor.lock_disk();
                    let file = editor::resolve(server, &path)?;
                    hunk(server, &file, &patch, method == GIT_REVERT_HUNK)
                })
        }
    }
}

fn show(file: &Path, commit: &str) -> Result<Value, RpcError> {
    let bytes = git::show(file, commit).map_err(|error| git_error(&error))?;
    let binary = || EditorError::code(errors::FS_BINARY, "Git blob is binary");
    if bytes.contains(&0) {
        return Err(binary().into());
    }
    let text = String::from_utf8(bytes).map_err(|_| binary())?;
    value(GitShowResult { text })
}

fn hunk(server: &Server, file: &Path, patch: &str, revert: bool) -> Result<Value, RpcError> {
    if patch.len() > 1 << 20 {
        return Err(EditorError::Invalid("hunk patch exceeds 1 MiB".into()).into());
    }
    if revert && server.editor.docs.is_dirty(file) {
        return Err(
            EditorError::code(errors::EDIT_CONFLICT, "document has unsaved changes").into(),
        );
    }
    apply_hunk(file, patch, revert)?;
    if revert {
        server.editor.docs.disk_changed(file);
    }
    value(Empty {})
}

fn apply_hunk(file: &Path, patch: &str, revert: bool) -> Result<(), EditorError> {
    let target = if revert {
        HunkTarget::WorkTree
    } else {
        HunkTarget::Index
    };
    git::apply_hunk(file, patch, target, revert).map_err(|error| match error.code() {
        errors::INVALID_PARAMS => EditorError::Invalid(error.to_string()),
        errors::GIT_FAILED => EditorError::code(errors::EDIT_CONFLICT, error.to_string()),
        code => EditorError::code(code, error.to_string()),
    })
}
