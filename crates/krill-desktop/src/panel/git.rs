//! Git writes from the panel: staging, commit and push jobs, pull requests, and sequences.

use gpui::{AppContext, Context, Entity, Subscription, Window};
use krill_client::ClientError;
use krill_client::layout::new_request_id;
use krill_protocol::git::{
    CommitParams, FilesParams, GIT_COMMIT, GIT_JOB, GIT_PR_CREATE, GIT_PUSH, GIT_SEQUENCE,
    GIT_STAGE, GIT_UNSTAGE, GitJob, JobKind, JobOutcome, JobParams, JobStarted, PickOutcome,
    PrCreateParams, PushParams, SequenceAction, SequenceParams,
};

use super::{Panel, Pr};
use crate::git_panel::{self, JobResult};
use crate::text;
use crate::text_field::{FieldEvent, TextField};

/// The job this panel started and waits for.
pub(super) struct Running {
    pub(super) kind: JobKind,
    /// Number the daemon gave the job, once the start request returned.
    pub(super) id: Option<u64>,
    /// Start a push once this commit succeeds.
    pub(super) push_after: bool,
}

/// The form that opens a pull request.
pub(super) struct PrForm {
    pub(super) title: Entity<TextField>,
    pub(super) body: Entity<TextField>,
    pub(super) draft: bool,
    _title: Subscription,
}

impl Panel {
    /// Stages or unstages `files`.
    pub(super) fn stage(&mut self, files: Vec<String>, stage: bool, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        if self.busy || files.is_empty() {
            return;
        }
        self.busy = true;
        self.notice = None;
        let method = if stage { GIT_STAGE } else { GIT_UNSTAGE };
        let params = FilesParams {
            path,
            files,
            request_id: None,
        };
        self.call(
            method,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            |this, result: Result<serde_json::Value, ClientError>, cx| {
                this.busy = false;
                if let Err(error) = result {
                    this.say(git_panel::error_text(&error), true);
                }
                this.refresh(cx);
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Commits the staged changes with the typed message, then pushes if asked.
    pub(super) fn commit(&mut self, push_after: bool, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        if self.job.is_some() {
            self.say(text::panel::PREVIOUS_GIT_BUSY.get().to_owned(), true);
            cx.notify();
            return;
        }
        let message = self.message.read(cx).text().trim().to_owned();
        if message.is_empty() {
            self.say(text::panel::COMMIT_MESSAGE_MISSING.get().to_owned(), true);
            cx.notify();
            return;
        }
        let params = CommitParams {
            path,
            message,
            request_id: new_request_id().ok(),
        };
        self.start(
            JobKind::Commit,
            push_after,
            GIT_COMMIT,
            serde_json::to_value(params),
            cx,
        );
    }

    /// Pushes the current branch.
    pub(super) fn push(&mut self, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        if self.job.is_some() {
            return;
        }
        let params = PushParams {
            path,
            request_id: new_request_id().ok(),
        };
        self.start(
            JobKind::Push,
            false,
            GIT_PUSH,
            serde_json::to_value(params),
            cx,
        );
    }

    fn start(
        &mut self,
        kind: JobKind,
        push_after: bool,
        method: &'static str,
        params: serde_json::Result<serde_json::Value>,
        cx: &mut Context<'_, Self>,
    ) {
        self.job = Some(Running {
            kind,
            id: None,
            push_after,
        });
        self.notice = None;
        self.call(
            method,
            params,
            serde_json::from_value,
            cx,
            |this, result: Result<JobStarted, ClientError>, cx| match result {
                Ok(started) => {
                    if let Some(job) = this.job.as_mut() {
                        job.id = Some(started.job);
                    }
                    // A fast job may have finished before its number was known.
                    this.poll_job(started.job, cx);
                }
                Err(error) => {
                    this.job = None;
                    this.say(git_panel::error_text(&error), true);
                    cx.notify();
                }
            },
        );
        cx.notify();
    }

    /// Reads job `job` after the daemon reported that a job finished.
    pub(super) fn job_finished(&mut self, job: u64, cx: &mut Context<'_, Self>) {
        if self.job.as_ref().and_then(|running| running.id) == Some(job) {
            self.poll_job(job, cx);
        }
    }

    fn poll_job(&mut self, job: u64, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        self.call(
            GIT_JOB,
            serde_json::to_value(JobParams { path, job }),
            serde_json::from_value,
            cx,
            move |this, result: Result<GitJob, ClientError>, cx| {
                if this.job.as_ref().and_then(|running| running.id) != Some(job) {
                    return;
                }
                match result {
                    Ok(found) if found.running => {}
                    Ok(found) => this.settle(&found, cx),
                    Err(error) => {
                        this.job = None;
                        this.say(git_panel::error_text(&error), true);
                    }
                }
                cx.notify();
            },
        );
    }

    fn settle(&mut self, job: &GitJob, cx: &mut Context<'_, Self>) {
        let push_after = self.job.take().is_some_and(|running| running.push_after);
        let Some(outcome) = &job.outcome else {
            return;
        };
        match git_panel::job_result(job.kind, outcome) {
            JobResult::Done(text) => self.say(text, false),
            JobResult::Failed(text) => self.say(text, true),
        }
        match outcome {
            JobOutcome::Commit { .. } => {
                self.message.update(cx, |field, cx| field.set_text("", cx));
                if push_after {
                    self.push(cx);
                }
            }
            JobOutcome::Push(_) => self.load_pr(cx),
            JobOutcome::PrCreate { pr } => {
                self.pr = Pr::Open(pr.clone());
                self.pr_form = None;
            }
            JobOutcome::Failed { .. } => {}
        }
        self.refresh(cx);
    }

    /// Continues, skips, or aborts the stopped cherry-pick or revert.
    pub(super) fn sequence(&mut self, action: SequenceAction, cx: &mut Context<'_, Self>) {
        let Some(path) = self.root().map(str::to_owned) else {
            return;
        };
        if action == SequenceAction::Abort && !std::mem::take(&mut self.confirm_abort) {
            self.confirm_abort = true;
            cx.notify();
            return;
        }
        if self.busy {
            return;
        }
        self.busy = true;
        self.notice = None;
        let params = SequenceParams {
            path,
            action,
            request_id: new_request_id().ok(),
        };
        self.call(
            GIT_SEQUENCE,
            serde_json::to_value(params),
            serde_json::from_value,
            cx,
            |this, result: Result<PickOutcome, ClientError>, cx| {
                this.busy = false;
                match result {
                    Ok(PickOutcome::Done { .. }) => {
                        this.say(text::panel::DONE.get().to_owned(), false);
                    }
                    Ok(PickOutcome::Aborted) => {
                        this.say(text::panel::ABORTED.get().to_owned(), false);
                    }
                    Ok(PickOutcome::Conflict { files, .. }) => {
                        this.say(text::panel::conflicts_left(&files.join(", ")), true);
                    }
                    Err(error) => this.say(git_panel::error_text(&error), true),
                }
                this.refresh(cx);
                cx.notify();
            },
        );
        cx.notify();
    }

    /// Opens the pull request form with the branch name as the title.
    pub(super) fn open_pr_form(&mut self, window: &mut Window, cx: &mut Context<'_, Self>) {
        let branch = match &self.status {
            super::Load::Ready(status) => status.branch.clone().unwrap_or_default(),
            _ => return,
        };
        let title = cx.new(|cx| {
            TextField::new(&branch, cx).with_placeholder(text::panel::TITLE.get().to_owned())
        });
        let body = cx.new(|cx| {
            TextField::new("", cx)
                .with_placeholder(text::panel::PR_BODY_PLACEHOLDER.get().to_owned())
                .multiline()
        });
        let subscription = cx.subscribe(&title, |this, _, event: &FieldEvent, cx| match event {
            FieldEvent::Submit(_) => this.create_pr(cx),
            FieldEvent::Cancel => {
                this.pr_form = None;
                cx.notify();
            }
        });
        title.update(cx, |field, cx| field.focus(window, cx));
        self.pr_form = Some(PrForm {
            title,
            body,
            draft: false,
            _title: subscription,
        });
        cx.notify();
    }

    /// Starts the job that opens the pull request from the form.
    pub(super) fn create_pr(&mut self, cx: &mut Context<'_, Self>) {
        let (Some(path), Some(form)) = (self.root().map(str::to_owned), self.pr_form.as_ref())
        else {
            return;
        };
        if self.job.is_some() {
            return;
        }
        let title = form.title.read(cx).text().trim().to_owned();
        if title.is_empty() {
            self.say(text::panel::PR_TITLE_MISSING.get().to_owned(), true);
            cx.notify();
            return;
        }
        let params = PrCreateParams {
            path,
            title,
            body: form.body.read(cx).text().to_owned(),
            base: None,
            draft: form.draft,
            request_id: new_request_id().ok(),
        };
        self.start(
            JobKind::PrCreate,
            false,
            GIT_PR_CREATE,
            serde_json::to_value(params),
            cx,
        );
    }
}
