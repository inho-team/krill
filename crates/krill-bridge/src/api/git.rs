//! Source control (`git.*`) calls exported to Flutter.

pub mod views;

use anyhow::{Result, anyhow};
use krill_protocol::git::{
    CheckoutParams, CommitParams, FilesParams, GIT_BRANCHES, GIT_CHECKOUT, GIT_CHERRY_PICK,
    GIT_COMMIT, GIT_JOB, GIT_LOG, GIT_PR, GIT_PR_CREATE, GIT_PUSH, GIT_REVERT, GIT_SEQUENCE,
    GIT_SHOW_COMMIT, GIT_STAGE, GIT_STATUS, GIT_UNSTAGE, GitStatusParams, JobParams, LogParams,
    PickParams, PrCreateParams, PushParams, SequenceAction, SequenceParams, ShowParams,
};
use serde_json::Value;

use crate::api::git::views::{
    CheckoutView, GitBranchesView, GitJobView, GitLogPageView, GitPrView, GitShowView,
    GitStatusView, JobStartedView, PickOutcomeView,
};
use crate::api::rpc::convert::unsigned;
use crate::api::rpc::{typed_call, typed_call_unit};
use crate::api::session::Session;

fn files_params(path: String, files: Vec<String>, request_id: String) -> FilesParams {
    FilesParams {
        path,
        files,
        request_id: Some(request_id),
    }
}

fn checkout_params(
    path: String,
    branch: String,
    create: bool,
    start: Option<String>,
    request_id: String,
) -> CheckoutParams {
    CheckoutParams {
        path,
        branch,
        create,
        start,
        request_id: Some(request_id),
    }
}

fn commit_params(path: String, message: String, request_id: String) -> CommitParams {
    CommitParams {
        path,
        message,
        request_id: Some(request_id),
    }
}

fn pick_params(path: String, commits: Vec<String>, request_id: String) -> PickParams {
    PickParams {
        path,
        commits,
        request_id: Some(request_id),
    }
}

fn sequence_params(path: String, action: &str, request_id: String) -> Result<SequenceParams> {
    let action: SequenceAction = serde_json::from_value(Value::String(action.to_owned()))
        .map_err(|_| anyhow!("invalid:sequence action:{action}"))?;
    Ok(SequenceParams {
        path,
        action,
        request_id: Some(request_id),
    })
}

fn pr_create_params(
    path: String,
    title: String,
    body: String,
    base: Option<String>,
    draft: bool,
    request_id: String,
) -> PrCreateParams {
    PrCreateParams {
        path,
        title,
        body,
        base,
        draft,
        request_id: Some(request_id),
    }
}

impl Session {
    /// Reads a worktree's current Git status.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_status(&self, path: String) -> Result<GitStatusView> {
        typed_call(self, GIT_STATUS, &GitStatusParams { path }).await
    }

    /// Lists commits reachable from `rev` (HEAD when none), newest first.
    ///
    /// `skip` is sent as given, `Some(0)` included, so a paging request keeps
    /// the shape the Dart request had; `None` leaves it out.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_log(
        &self,
        path: String,
        limit: u32,
        rev: Option<String>,
        skip: Option<u32>,
    ) -> Result<GitLogPageView> {
        let params = LogParams {
            path,
            rev,
            limit: Some(limit),
            skip,
        };
        typed_call(self, GIT_LOG, &params).await
    }

    /// Lists local and `origin` branches.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_branches(&self, path: String) -> Result<GitBranchesView> {
        typed_call(self, GIT_BRANCHES, &GitStatusParams { path }).await
    }

    /// Reads the GitHub pull request of the current branch.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_pr(&self, path: String) -> Result<GitPrView> {
        typed_call(self, GIT_PR, &GitStatusParams { path }).await
    }

    /// Reads one commit's message and patch.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the commit cannot be read.
    pub async fn git_show_commit(&self, path: String, commit: String) -> Result<GitShowView> {
        typed_call(self, GIT_SHOW_COMMIT, &ShowParams { path, commit }).await
    }

    /// Adds files to the index.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_stage(
        &self,
        path: String,
        files: Vec<String>,
        request_id: String,
    ) -> Result<()> {
        typed_call_unit(self, GIT_STAGE, &files_params(path, files, request_id)).await
    }

    /// Removes files from the index, keeping the working copy.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_unstage(
        &self,
        path: String,
        files: Vec<String>,
        request_id: String,
    ) -> Result<()> {
        typed_call_unit(self, GIT_UNSTAGE, &files_params(path, files, request_id)).await
    }

    /// Switches to an existing branch, or creates one from `start`.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the checkout is refused.
    pub async fn git_checkout(
        &self,
        path: String,
        branch: String,
        create: bool,
        start: Option<String>,
        request_id: String,
    ) -> Result<CheckoutView> {
        let params = checkout_params(path, branch, create, start, request_id);
        typed_call(self, GIT_CHECKOUT, &params).await
    }

    /// Applies commits onto the current branch.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_cherry_pick(
        &self,
        path: String,
        commits: Vec<String>,
        request_id: String,
    ) -> Result<PickOutcomeView> {
        let params = pick_params(path, commits, request_id);
        typed_call(self, GIT_CHERRY_PICK, &params).await
    }

    /// Creates commits that undo the given commits.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_revert(
        &self,
        path: String,
        commits: Vec<String>,
        request_id: String,
    ) -> Result<PickOutcomeView> {
        let params = pick_params(path, commits, request_id);
        typed_call(self, GIT_REVERT, &params).await
    }

    /// Continues, skips, or aborts a stopped cherry-pick or revert.
    ///
    /// `action` is `continue`, `skip`, or `abort`.
    ///
    /// # Errors
    /// Returns `invalid:sequence action:<action>` for another action, or
    /// `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_sequence(
        &self,
        path: String,
        action: String,
        request_id: String,
    ) -> Result<PickOutcomeView> {
        let params = sequence_params(path, &action, request_id)?;
        typed_call(self, GIT_SEQUENCE, &params).await
    }

    /// Starts a commit job for the staged changes.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the job cannot start.
    pub async fn git_commit(
        &self,
        path: String,
        message: String,
        request_id: String,
    ) -> Result<JobStartedView> {
        let params = commit_params(path, message, request_id);
        typed_call(self, GIT_COMMIT, &params).await
    }

    /// Starts a push job for the current branch.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the job cannot start.
    pub async fn git_push(&self, path: String, request_id: String) -> Result<JobStartedView> {
        let params = PushParams {
            path,
            request_id: Some(request_id),
        };
        typed_call(self, GIT_PUSH, &params).await
    }

    /// Starts a job that opens a pull request for the current branch.
    ///
    /// # Errors
    /// Returns `rpc:<code>:<message>` when the job cannot start.
    #[expect(
        clippy::too_many_arguments,
        reason = "The flat argument list is the frb call shape the screen uses"
    )]
    pub async fn git_pr_create(
        &self,
        path: String,
        title: String,
        body: String,
        base: Option<String>,
        draft: bool,
        request_id: String,
    ) -> Result<JobStartedView> {
        let params = pr_create_params(path, title, body, base, draft, request_id);
        typed_call(self, GIT_PR_CREATE, &params).await
    }

    /// Reads a recent git job.
    ///
    /// # Errors
    /// Returns `range:job:<value>` for a negative job number, or
    /// `rpc:<code>:<message>` when the daemon rejects the request.
    pub async fn git_job(&self, path: String, job: i64) -> Result<GitJobView> {
        let job = unsigned(job, "job")?;
        typed_call(self, GIT_JOB, &JobParams { path, job }).await
    }
}

#[cfg(all(test, unix))]
mod tests {
    use serde_json::json;

    use super::views::*;
    use super::*;
    use crate::api::rpc::tests::{run, run_script};

    #[test]
    fn log_sends_skip_only_when_given() {
        let page = json!({"commits": []});
        let (pages, sent) = run_script(vec![Ok(page.clone()), Ok(page)], async |session| {
            let first = session.git_log("/r".into(), 10, None, None).await;
            let paged = session
                .git_log("/r".into(), 50, Some("main".into()), Some(0))
                .await;
            [first, paged]
        })
        .unwrap();
        assert!(pages.iter().all(Result::is_ok));
        assert_eq!(
            sent,
            [
                ("git.log".to_owned(), json!({"path": "/r", "limit": 10})),
                (
                    "git.log".to_owned(),
                    json!({"path": "/r", "rev": "main", "limit": 50, "skip": 0})
                ),
            ]
        );
    }

    #[test]
    fn remaining_git_writes_send_the_flat_request_id() {
        let picked = json!({"kind": "done", "head": "next"});
        let ((), sent) = run_script(
            vec![
                Ok(Value::Null),
                Ok(picked.clone()),
                Ok(picked),
                Ok(json!({"job": 7})),
            ],
            async |session| {
                session
                    .git_unstage("/r".into(), vec!["a".into()], "u".into())
                    .await
                    .unwrap();
                let picked = session
                    .git_cherry_pick("/r".into(), vec!["one".into()], "c".into())
                    .await
                    .unwrap();
                assert!(matches!(picked, PickOutcomeView::Done { .. }));
                let picked = session
                    .git_revert("/r".into(), vec!["two".into()], "r".into())
                    .await
                    .unwrap();
                assert!(matches!(picked, PickOutcomeView::Done { .. }));
                assert_eq!(
                    session.git_push("/r".into(), "p".into()).await.unwrap().job,
                    7
                );
            },
        )
        .unwrap();
        assert_eq!(
            sent,
            [
                (
                    "git.unstage".into(),
                    json!({"path": "/r", "files": ["a"], "request_id": "u"})
                ),
                (
                    "git.cherry_pick".into(),
                    json!({"path": "/r", "commits": ["one"], "request_id": "c"})
                ),
                (
                    "git.revert".into(),
                    json!({"path": "/r", "commits": ["two"], "request_id": "r"})
                ),
                ("git.push".into(), json!({"path": "/r", "request_id": "p"})),
            ]
        );
    }

    #[test]
    fn stage_accepts_null_result() {
        let outcome = run(Ok(Value::Null), async |session| {
            session
                .git_stage("/r".into(), vec!["a".into()], "k".into())
                .await
        })
        .unwrap();
        assert!(outcome.is_ok());
    }

    #[test]
    fn write_params_use_the_flat_request_id() {
        let stage = serde_json::to_value(files_params("/r".into(), vec!["a".into()], "k1".into()));
        assert_eq!(
            stage.unwrap(),
            json!({"path": "/r", "files": ["a"], "request_id": "k1"})
        );
        let checkout = checkout_params("/r".into(), "feat".into(), true, None, "k2".into());
        assert_eq!(
            serde_json::to_value(checkout).unwrap(),
            json!({"path": "/r", "branch": "feat", "create": true, "request_id": "k2"})
        );
        let commit = commit_params("/r".into(), "msg".into(), "k3".into());
        assert_eq!(
            serde_json::to_value(commit).unwrap(),
            json!({"path": "/r", "message": "msg", "request_id": "k3"})
        );
        let sequence = sequence_params("/r".into(), "skip", "k4".into()).unwrap();
        assert_eq!(
            serde_json::to_value(sequence).unwrap(),
            json!({"path": "/r", "action": "skip", "request_id": "k4"})
        );
        let pr = pr_create_params(
            "/r".into(),
            "t".into(),
            String::new(),
            None,
            false,
            "k5".into(),
        );
        assert_eq!(
            serde_json::to_value(pr).unwrap(),
            json!({"path": "/r", "title": "t", "body": "", "draft": false, "request_id": "k5"})
        );
    }

    #[test]
    fn sequence_rejects_an_unknown_action() {
        let error = sequence_params("/r".into(), "explode", "k".into()).unwrap_err();
        assert_eq!(error.to_string(), "invalid:sequence action:explode");
    }

    #[test]
    fn job_outcome_unknown_kind() {
        let outcome: JobOutcomeView =
            serde_json::from_value(json!({"kind": "future_thing", "x": 1})).unwrap();
        assert_eq!(
            outcome,
            JobOutcomeView::Unknown {
                kind: "future_thing".into()
            }
        );
        let pick: PickOutcomeView = serde_json::from_value(json!({"kind": "later"})).unwrap();
        assert_eq!(
            pick,
            PickOutcomeView::Unknown {
                kind: "later".into()
            }
        );
    }

    #[test]
    fn job_outcome_known_kinds_keep_dart_strictness() {
        let failed = serde_json::from_value::<JobOutcomeView>(json!({"kind": "failed"}));
        assert!(failed.is_err());
        let commit = serde_json::from_value::<JobOutcomeView>(json!({"kind": "commit"}));
        assert!(commit.is_err());
        let push: JobOutcomeView = serde_json::from_value(
            json!({"kind": "push", "remote": "origin", "branch": "b", "old": null,
                "new": "n", "created": true}),
        )
        .unwrap();
        assert_eq!(
            push,
            JobOutcomeView::Push {
                remote: "origin".into(),
                branch: "b".into(),
                old_id: None,
                new_id: "n".into(),
                created: true,
            }
        );
    }

    #[test]
    fn git_entry_chars_become_strings() {
        let entry = krill_protocol::git::GitEntry {
            path: "a".into(),
            orig_path: None,
            index: 'M',
            worktree: '?',
        };
        let view: GitEntryView =
            serde_json::from_value(serde_json::to_value(entry).unwrap()).unwrap();
        assert_eq!((view.index.as_str(), view.worktree.as_str()), ("M", "?"));
    }

    #[test]
    fn status_defaults_follow_dart() {
        let status: GitStatusView = serde_json::from_value(json!({
            "root": "/r", "branch": null, "ahead": 1, "behind": 0, "entries": [],
            "operation": "rewind",
        }))
        .unwrap();
        assert!(!status.truncated);
        assert_eq!(status.conflicts.len(), 0);
        assert_eq!(
            status.operation,
            Some(GitOperationView::Unknown {
                kind: "rewind".into()
            })
        );
        let missing = serde_json::from_value::<GitStatusView>(json!({"root": "/r"}));
        assert!(missing.is_err());
    }

    #[test]
    fn job_started_above_i64_is_an_error() {
        let big = serde_json::from_value::<JobStartedView>(json!({"job": u64::MAX}));
        assert!(big.is_err());
    }
}
