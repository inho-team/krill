//! Human-readable output for `krill git`.

use std::time::{SystemTime, UNIX_EPOCH};

use krill_protocol::git::{
    CheckoutResult, GitBranches, GitOperation, GitShow, GitStatus, JobOutcome, LogResult,
    PickOutcome, PullRequest,
};

use crate::commands::Error;
use crate::output;

pub(super) fn status(status: &GitStatus, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(status, true);
    }
    let branch = status.branch.as_deref().unwrap_or("(detached HEAD)");
    output::line(format_args!(
        "브랜치 {branch} · ↑{} ↓{}",
        status.ahead, status.behind
    ))?;
    if let Some(operation) = status.operation {
        let name = match operation {
            GitOperation::CherryPick => "cherry-pick",
            GitOperation::Revert => "revert",
            GitOperation::Merge => "merge",
            GitOperation::Rebase => "rebase",
        };
        let next = match operation {
            GitOperation::CherryPick | GitOperation::Revert => "krill git continue|skip|abort",
            GitOperation::Merge | GitOperation::Rebase => "터미널에서 끝내세요",
        };
        output::line(format_args!(
            "{name} 진행 중 · 충돌 {}개 ({next})",
            status.conflicts.len()
        ))?;
    }
    for entry in &status.entries {
        output::line(format_args!(
            "{}{} {}",
            entry.index, entry.worktree, entry.path
        ))?;
    }
    if status.truncated {
        output::line(format_args!("… 일부 파일은 생략했습니다"))?;
    }
    Ok(())
}

pub(super) fn log(log: &LogResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(log, true);
    }
    let now = now();
    for commit in &log.commits {
        output::line(format_args!(
            "{}  {}  {}  {}",
            commit.short,
            ago(now - commit.time),
            commit.author,
            commit.subject
        ))?;
    }
    Ok(())
}

pub(super) fn commit(shown: &GitShow, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(shown, true);
    }
    let commit = &shown.commit;
    output::line(format_args!("{} {}", commit.hash, commit.subject))?;
    output::line(format_args!(
        "{} · {}",
        commit.author,
        ago(now() - commit.time)
    ))?;
    if !shown.body.trim().is_empty() {
        output::line(format_args!("\n{}", shown.body.trim_end()))?;
    }
    output::line(format_args!("\n{}", shown.patch.trim_end()))?;
    if shown.truncated {
        output::line(format_args!("… 변경 내용이 길어 일부만 표시했습니다"))?;
    }
    Ok(())
}

pub(super) fn branches(branches: &GitBranches, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(branches, true);
    }
    for branch in &branches.local {
        let mark = if branches.current.as_deref() == Some(branch.name.as_str()) {
            "*"
        } else {
            " "
        };
        let upstream = branch.upstream.as_deref().map_or_else(String::new, |up| {
            format!("  {up} ↑{} ↓{}", branch.ahead, branch.behind)
        });
        let worktree = branch
            .worktree
            .as_deref()
            .map_or_else(String::new, |path| format!("  (worktree {path})"));
        output::line(format_args!("{mark} {}{upstream}{worktree}", branch.name))?;
    }
    for remote in &branches.remote {
        output::line(format_args!("  {remote}"))?;
    }
    Ok(())
}

pub(super) fn checkout(result: &CheckoutResult, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(result, true);
    }
    let short = result.head.get(..7).unwrap_or(&result.head);
    output::line(format_args!(
        "{} 브랜치로 전환했습니다 ({short})",
        result.branch
    ))?;
    if let Some(reference) = &result.saved_ref {
        output::line(format_args!("분리된 HEAD를 {reference}에 보존했습니다."))?;
    }
    print_warning(result.warning.as_deref())
}

pub(super) fn pick(outcome: &PickOutcome, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(outcome, true);
    }
    match outcome {
        PickOutcome::Done { head } => {
            let short = head.get(..7).unwrap_or(head);
            output::line(format_args!("완료했습니다 (HEAD {short})"))
        }
        PickOutcome::Conflict { files, .. } => output::line(format_args!(
            "충돌: {} — 해결 뒤 stage하고 krill git continue",
            files.join(", ")
        )),
        PickOutcome::Aborted => output::line(format_args!("중단하고 시작 전으로 돌아갔습니다")),
    }
}

pub(super) fn pr(pr: Option<&PullRequest>, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(&pr, true);
    }
    match pr {
        Some(pr) => {
            let draft = if pr.draft { " · draft" } else { "" };
            output::line(format_args!(
                "#{} {} ({} · {} ← {}{draft})\n{}",
                pr.number, pr.title, pr.state, pr.base, pr.head, pr.url
            ))
        }
        None => output::line(format_args!("이 브랜치에는 PR이 없습니다")),
    }
}

pub(super) fn job(outcome: &JobOutcome, json: bool) -> Result<(), Error> {
    if json {
        return output::ok(outcome, true);
    }
    match outcome {
        JobOutcome::Commit { commit, warning } => {
            output::line(format_args!(
                "커밋했습니다 {} {}",
                commit.short, commit.subject
            ))?;
            print_warning(warning.as_deref())
        }
        JobOutcome::Push(push) => {
            let short = |hash: &str| hash.get(..7).unwrap_or(hash).to_owned();
            let range = match &push.old {
                Some(old) => format!("{}..{}", short(old), short(&push.new)),
                None => format!("{} 새 브랜치", short(&push.new)),
            };
            output::line(format_args!(
                "{}/{}에 올렸습니다 ({range})",
                push.remote, push.branch
            ))
        }
        JobOutcome::PrCreate { pr } => {
            output::line(format_args!("PR #{}을 만들었습니다\n{}", pr.number, pr.url))
        }
        JobOutcome::Failed { message, .. } => Err(Error::failure(message.clone())),
    }
}

fn print_warning(warning: Option<&str>) -> Result<(), Error> {
    if let Some(warning) = warning {
        output::line(format_args!("경고: {warning}"))?;
    }
    Ok(())
}

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |elapsed| {
            i64::try_from(elapsed.as_secs()).unwrap_or(i64::MAX)
        })
}

fn ago(seconds: i64) -> String {
    match seconds.max(0) {
        s if s < 60 => "방금".to_owned(),
        s if s < 3600 => format!("{}분 전", s / 60),
        s if s < 86_400 => format!("{}시간 전", s / 3600),
        s => format!("{}일 전", s / 86_400),
    }
}
