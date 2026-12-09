//! Pushing the current branch.

use std::path::Path;
use std::time::Duration;

use krill_protocol::git::PushOutcome;

use super::status::worktree_root;
use super::{
    GitError, checked_output, current_branch, ensure_idle, optional_text, run_within, verify_commit,
};

/// Pushes the current branch to its upstream, or to `origin` under the same name with upstream
/// tracking when it has none. An upstream branch with a different name is refused.
///
/// # Errors
///
/// Returns `operation_in_progress` while an operation is stopped, or a Git error for a detached
/// HEAD, a rejected update (`rejected: <reason>`), or a failed connection.
pub fn push(path: &Path, timeout: Duration) -> Result<PushOutcome, GitError> {
    let root = worktree_root(path)?;
    ensure_idle(&root)?;
    let Some(branch) = current_branch(&root)? else {
        return Err(GitError::message("HEAD is detached"));
    };
    let remote = optional_text(
        &root,
        ["config", "--get", &format!("branch.{branch}.remote")],
    )?;
    let merge = optional_text(
        &root,
        ["config", "--get", &format!("branch.{branch}.merge")],
    )?;
    if let Some(merge) = &merge
        && merge.trim_start_matches("refs/heads/") != branch
    {
        // Like `push.default=simple`: never push a branch onto one with another name.
        return Err(GitError::message(format!(
            "upstream {merge} has a different name than {branch}; push from a terminal"
        )));
    }
    let (remote, target, args) = if let (Some(remote), Some(merge)) = (remote, merge) {
        let refspec = format!("HEAD:{merge}");
        let args = vec![
            "push".to_owned(),
            "--porcelain".into(),
            remote.clone(),
            refspec,
        ];
        (remote, merge, args)
    } else {
        let args = ["push", "--porcelain", "--set-upstream", "origin", &branch]
            .map(str::to_owned)
            .to_vec();
        ("origin".to_owned(), format!("refs/heads/{branch}"), args)
    };
    let output = run_within(&root, &args, timeout)?;
    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let line = stdout
        .lines()
        .find_map(|line| ref_line(line, &target))
        .map(|(flag, summary)| (flag, summary.to_owned()));
    let Some((flag, summary)) = line else {
        return Err(failure(output));
    };
    if flag == '!' {
        return Err(GitError::message(format!("rejected: {summary}")));
    }
    let _ok = checked_output(output)?;
    let new = verify_commit(&root, "HEAD")?;
    let old = match flag {
        '*' => None,
        '=' => Some(new.clone()),
        _ => summary
            .split("..")
            .next()
            .map(|old| verify_commit(&root, old.trim_end_matches('.')))
            .transpose()?,
    };
    Ok(PushOutcome {
        remote,
        branch: target.trim_start_matches("refs/heads/").to_owned(),
        old,
        new,
        created: flag == '*',
    })
}

/// Splits a `--porcelain` ref line (`<flag>\t<from>:<to>\t<summary>`) for `target`.
fn ref_line<'a>(line: &'a str, target: &str) -> Option<(char, &'a str)> {
    let mut fields = line.split('\t');
    let flag = fields.next()?.chars().next()?;
    let (_, to) = fields.next()?.split_once(':')?;
    (to == target).then(|| (flag, fields.next().unwrap_or_default()))
}

fn failure(output: std::process::Output) -> GitError {
    match checked_output(output) {
        Err(error) => error,
        Ok(_) => GitError::message("git push reported no result"),
    }
}
