use std::path::{Component, Path, PathBuf};
use std::process::Output;

use krill_protocol::git::{GitDiff, GitEntry, GitStatus};

use super::{GitError, TIMEOUT, capture, checked_output, command, decode_root};

const MAX_ENTRIES: usize = 2000;

/// Reads branch and file status for the worktree containing the directory.
///
/// # Errors
///
/// Returns an error if the directory has no worktree or if Git cannot report its status.
pub fn status(path: &Path) -> Result<GitStatus, GitError> {
    let root = worktree_root(path)?;
    let (output, limited) = query(
        &root,
        [
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=normal",
        ],
    )?;
    let bytes = checked_output(output)?;
    let mut status = GitStatus {
        root: root.to_string_lossy().into_owned(),
        branch: None,
        ahead: 0,
        behind: 0,
        entries: Vec::new(),
        truncated: limited,
        operation: None,
        conflicts: Vec::new(),
    };
    if let Some(end) = bytes.iter().rposition(|&byte| byte == 0) {
        parse_status(&mut status, bytes.get(..end).unwrap_or_default());
    }
    status.operation = super::operation(&root)?;
    Ok(status)
}

/// Reads one staged or working-tree patch, including additions in an untracked file.
///
/// # Errors
///
/// Returns an error if the directory has no worktree, the path is invalid, or Git cannot diff it.
pub fn diff(path: &Path, file: &str, staged: bool) -> Result<GitDiff, GitError> {
    let root = worktree_root(path)?;
    if !relative_file(Path::new(file)) {
        return Err(GitError::message(
            "diff file must be relative to the worktree",
        ));
    }
    let mut args = vec![
        "--literal-pathspecs",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
    ];
    if staged {
        args.push("--cached");
    }
    args.extend(["--", file]);
    let (output, limited) = query(&root, args)?;
    let bytes = checked_output(output)?;
    if bytes.is_empty() && !staged && untracked(&root, file)? {
        return diff_untracked(&root, file);
    }
    Ok(patch(bytes, limited))
}

/// Resolves a directory to the root of its Git worktree.
///
/// # Errors
///
/// Returns a Git error if the path has no worktree or cannot be read.
pub fn worktree_root(path: &Path) -> Result<PathBuf, GitError> {
    match path.metadata() {
        Ok(meta) if meta.is_dir() => {}
        Ok(_) => return Err(GitError::not_a_repository()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(GitError::not_a_repository());
        }
        Err(error) => return Err(error.into()),
    }
    let (output, _) = query(path, ["rev-parse", "--show-toplevel"])?;
    if !output.status.success() {
        let detail = String::from_utf8_lossy(&output.stderr);
        if detail.contains("not a git repository") || detail.contains("must be run in a work tree")
        {
            return Err(GitError::not_a_repository());
        }
    }
    decode_root(checked_output(output)?)
}

pub(super) fn query<'a>(
    root: &Path,
    args: impl IntoIterator<Item = &'a str>,
) -> Result<(Output, bool), GitError> {
    let mut command = command(root, ["-c", "core.fsmonitor=false"].into_iter().chain(args));
    let _read_only = command.env("GIT_OPTIONAL_LOCKS", "0");
    Ok(capture::run_bounded(command, TIMEOUT)?)
}

pub(super) fn relative_file(path: &Path) -> bool {
    path.components()
        .any(|component| matches!(component, Component::Normal(_)))
        && path
            .components()
            .all(|component| matches!(component, Component::Normal(_) | Component::CurDir))
}

fn untracked(root: &Path, file: &str) -> Result<bool, GitError> {
    let (output, _) = query(
        root,
        [
            "--literal-pathspecs",
            "ls-files",
            "--others",
            "--exclude-standard",
            "-z",
            "--",
            file,
        ],
    )?;
    Ok(!checked_output(output)?.is_empty())
}

fn diff_untracked(root: &Path, file: &str) -> Result<GitDiff, GitError> {
    let file = format!("./{file}");
    let (output, limited) = query(
        root,
        [
            "diff",
            "--no-index",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            "--",
            "/dev/null",
            &file,
        ],
    )?;
    let bytes = if output.status.code() == Some(1) {
        output.stdout
    } else {
        checked_output(output)?
    };
    Ok(patch(bytes, limited))
}

pub(super) fn patch(bytes: Vec<u8>, limited: bool) -> GitDiff {
    let captured = bytes.len();
    let mut text = String::from_utf8(bytes)
        .unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned());
    let truncated =
        limited || captured == capture::STDOUT_LIMIT || text.len() > capture::STDOUT_LIMIT;
    let end = text.floor_char_boundary(capture::STDOUT_LIMIT);
    text.truncate(end);
    let binary = text.lines().any(|line| {
        (line.starts_with("Binary files ") && line.ends_with(" differ"))
            || line == "GIT binary patch"
    });
    GitDiff {
        text,
        truncated,
        binary,
    }
}

fn parse_status(status: &mut GitStatus, bytes: &[u8]) {
    let mut records = bytes.split(|&byte| byte == 0);
    while let Some(record) = records.next() {
        let row = String::from_utf8_lossy(record);
        if row.starts_with('#') {
            branch(status, &row);
            continue;
        }
        if status.entries.len() == MAX_ENTRIES {
            status.truncated = true;
            break;
        }
        let orig = if row.starts_with("2 ") {
            records.next()
        } else {
            None
        };
        if let Some(entry) = entry(&row, orig) {
            if row.starts_with("u ") {
                status.conflicts.push(entry.path.clone());
            }
            status.entries.push(entry);
        }
    }
}

fn branch(status: &mut GitStatus, row: &str) {
    if let Some(head) = row.strip_prefix("# branch.head ") {
        status.branch = (head != "(detached)").then(|| head.to_owned());
    } else if let Some((ahead, behind)) = row
        .strip_prefix("# branch.ab ")
        .and_then(|rest| rest.split_once(' '))
    {
        status.ahead = ahead
            .strip_prefix('+')
            .and_then(|n| n.parse().ok())
            .unwrap_or_default();
        status.behind = behind
            .strip_prefix('-')
            .and_then(|n| n.parse().ok())
            .unwrap_or_default();
    }
}

fn entry(record: &str, orig: Option<&[u8]>) -> Option<GitEntry> {
    let (kind, fields) = record.split_once(' ')?;
    let count = match kind {
        "1" => 8,
        "2" => 9,
        "u" => 10,
        "?" => {
            return Some(GitEntry {
                path: fields.to_owned(),
                orig_path: None,
                index: '?',
                worktree: '?',
            });
        }
        _ => return None,
    };
    let orig_path = if kind == "2" {
        Some(String::from_utf8_lossy(orig?).into_owned())
    } else {
        None
    };
    let mut fields = fields.splitn(count, ' ');
    let [index, worktree] = *fields.next()?.as_bytes() else {
        return None;
    };
    let path = fields.nth(count - 2)?.to_owned();
    Some(GitEntry {
        path,
        orig_path,
        index: char::from(index),
        worktree: char::from(worktree),
    })
}
