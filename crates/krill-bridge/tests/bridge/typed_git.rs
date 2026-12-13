//! Typed SCM calls against a real daemon and a temporary git repository.

use std::fs;
use std::future::Future;
use std::path::Path;
use std::process::Command;

use krill_bridge::api::git::views::{GitJobView, JobOutcomeView};
use serde_json::{Value, json};

use super::{RPC_RUNTIME, isolated, local, wait_for};

fn block<T>(future: impl Future<Output = T>) -> T {
    RPC_RUNTIME.0.block_on(future)
}

fn git(repo: &Path, args: &[&str]) {
    let status = Command::new("git")
        .args(args)
        .current_dir(repo)
        .status()
        .unwrap();
    assert!(status.success(), "git {args:?} failed");
}

pub(super) fn init_repo(home: &str) -> String {
    let repo = Path::new(home).join("repo");
    fs::create_dir(&repo).unwrap();
    git(&repo, &["init", "-q", "-b", "main"]);
    git(&repo, &["config", "user.name", "Krill Test"]);
    git(&repo, &["config", "user.email", "test@example.com"]);
    git(&repo, &["config", "commit.gpgsign", "false"]);
    fs::write(repo.join("seed.txt"), "seed").unwrap();
    git(&repo, &["add", "."]);
    git(&repo, &["commit", "-q", "-m", "seed"]);
    repo.to_str().unwrap().to_owned()
}

fn raw(session: &krill_bridge::api::session::Session, method: &str, params: &Value) -> Value {
    let text = block(session.call(method.into(), params.to_string())).unwrap();
    serde_json::from_str(&text).unwrap()
}

#[test]
fn git_status_and_stage_round_trip() {
    isolated("git_status_and_stage_round_trip", |home| {
        let repo = init_repo(home);
        fs::write(Path::new(&repo).join("new.txt"), "hello").unwrap();
        let session = local(home);

        let status = block(session.git_status(repo.clone())).unwrap();
        let entry = status.entries.iter().find(|e| e.path == "new.txt").unwrap();
        assert_eq!((entry.index.as_str(), entry.worktree.as_str()), ("?", "?"));
        let json = raw(&session, "git.status", &json!({"path": repo}));
        assert_eq!(json["branch"], "main");
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(
            json["entries"].as_array().unwrap().len(),
            status.entries.len()
        );

        block(session.git_stage(repo.clone(), vec!["new.txt".into()], "stage-1".into())).unwrap();
        let staged = block(session.git_status(repo.clone())).unwrap();
        let entry = staged.entries.iter().find(|e| e.path == "new.txt").unwrap();
        assert_eq!(entry.index, "A");

        let started =
            block(session.git_commit(repo.clone(), "add new".into(), "commit-1".into())).unwrap();
        let job = wait_for(|| {
            let job = block(session.git_job(repo.clone(), started.job)).unwrap();
            (!job.running).then_some(job)
        });
        assert_job_committed(&job);

        let log = block(session.git_log(repo.clone(), 10, None, Some(0))).unwrap();
        assert_eq!(
            log.commits.first().map(|c| c.subject.as_str()),
            Some("add new")
        );
        let show =
            block(session.git_show_commit(repo.clone(), log.commits[0].hash.clone())).unwrap();
        assert!(show.patch.contains("new.txt"), "{}", show.patch);
        let branches = block(session.git_branches(repo)).unwrap();
        assert_eq!(branches.current.as_deref(), Some("main"));
    });
}

fn assert_job_committed(job: &GitJobView) {
    assert_eq!(job.kind, "commit");
    let Some(JobOutcomeView::Commit { commit, .. }) = &job.outcome else {
        unreachable!("unexpected outcome {:?}", job.outcome);
    };
    assert_eq!(commit.subject.as_deref(), Some("add new"));
}

#[test]
fn git_checkout_creates_a_branch() {
    isolated("git_checkout_creates_a_branch", |home| {
        let repo = init_repo(home);
        let session = local(home);
        let result = block(session.git_checkout(
            repo.clone(),
            "feat".into(),
            true,
            None,
            "checkout-1".into(),
        ))
        .unwrap();
        assert_eq!(result.warning, None);
        let branches = block(session.git_branches(repo)).unwrap();
        assert_eq!(branches.current.as_deref(), Some("feat"));
        assert!(branches.local.iter().any(|b| b.name == "main"));
    });
}
