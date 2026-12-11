use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use krill_core::git;
use krill_core::orch::dispatches::{self, Dispatch, Mode, NewCheck, Verdict};
use krill_core::orch::fence::{self, Rules, Violation};
use krill_core::orch::{runs, tasks};
use krill_core::store::StoreError;
use krill_protocol::orch::FenceSnapshot;

use crate::server::{orch_now, reject};
use crate::store_handle::StoreHandle;

use super::process::{COMMAND_TIMEOUT, CommandSpec, MESSAGE_TAIL, run_cancellable};

const DEFAULT_TIMEOUT_SECS: u32 = 1800;
const MAX_TIMEOUT_SECS: u32 = 3600;

pub(super) fn verify(
    store: &StoreHandle,
    dispatch: &Dispatch,
    cancelled: &AtomicBool,
) -> Result<Option<Check>, StoreError> {
    let (snapshot, contract) = store.with(|store| {
        store.tx(|tx| {
            let task = tasks::get(tx, dispatch.task_id)?.ok_or_else(|| {
                reject(
                    krill_protocol::errors::NOT_FOUND,
                    "missing verification task",
                )
            })?;
            let run = runs::get(tx, dispatch.run_id)?.ok_or_else(|| {
                reject(
                    krill_protocol::errors::NOT_FOUND,
                    "missing verification run",
                )
            })?;
            Ok((task.fence.unwrap_or_default(), run.contract))
        })
    })?;
    let seconds = snapshot
        .fence
        .verify_timeout_secs
        .unwrap_or(DEFAULT_TIMEOUT_SECS);
    let deadline = Instant::now() + Duration::from_secs(u64::from(seconds.min(MAX_TIMEOUT_SECS)));
    let checks = Checks {
        store,
        dispatch,
        cancelled,
        deadline,
    };
    checks.run(&snapshot, &contract)
}

struct Checks<'a> {
    store: &'a StoreHandle,
    dispatch: &'a Dispatch,
    cancelled: &'a AtomicBool,
    deadline: Instant,
}

impl Checks<'_> {
    fn run(
        &self,
        snapshot: &FenceSnapshot,
        contract: &[String],
    ) -> Result<Option<Check>, StoreError> {
        let Some(workdir) = self.dispatch.workdir.as_deref() else {
            return self.fail(Check::base("The dispatch has no verification worktree."));
        };
        let violations = match self.violations(workdir, snapshot, contract) {
            Ok(violations) => violations,
            Err(failed) => return self.fail(failed),
        };
        if self.cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        for violation in violations {
            let mut check = Check::violation(violation);
            if self.dispatch.mode != Mode::Takeover {
                return self.fail(check);
            }
            check.status = Status::Warning;
            self.record(&check)?;
        }
        if snapshot.fence.done_cmds.is_empty() && Instant::now() >= self.deadline {
            return self.fail(Check::base("The verification time limit elapsed."));
        }
        for (index, command) in snapshot.fence.done_cmds.iter().enumerate() {
            if self.cancelled.load(Ordering::Acquire) {
                return Ok(None);
            }
            let check = self.command(workdir, command, format!("cmd:{}", index + 1));
            self.record(&check)?;
            if check.status == Status::Failed {
                return Ok(Some(check));
            }
        }
        Ok(None)
    }

    fn violations(
        &self,
        workdir: &Path,
        snapshot: &FenceSnapshot,
        contract: &[String],
    ) -> Result<Vec<Violation>, Check> {
        let base = self
            .dispatch
            .base_commit
            .as_deref()
            .ok_or_else(|| Check::base("The dispatch has no verification base commit."))?;
        let changes =
            git::changes_since(workdir, base).map_err(|error| Check::base(error.to_string()))?;
        let rules = Rules::compile(snapshot, contract).map_err(|error| {
            Check::failure(
                "path",
                "The task fence could not be compiled.",
                error.to_string(),
            )
        })?;
        Ok(fence::classify(
            &rules,
            &changes,
            self.dispatch.mode == Mode::Takeover,
        ))
    }

    fn command(&self, workdir: &Path, command: &str, key: String) -> Check {
        let timeout = self
            .deadline
            .saturating_duration_since(Instant::now())
            .min(COMMAND_TIMEOUT);
        if timeout.is_zero() {
            return Check::failure(
                key,
                "The verification time limit elapsed before the command started.",
                String::new(),
            );
        }
        let spec = CommandSpec {
            command,
            cwd: workdir,
            env: &self.dispatch.env,
            timeout,
        };
        match run_cancellable(&spec, self.cancelled) {
            Ok(result) => {
                let (status, summary) = if result.timed_out {
                    (Status::Failed, "The completion command timed out.")
                } else if result.exit_code == Some(0) {
                    (Status::Passed, "The completion command passed.")
                } else {
                    (Status::Failed, "The completion command failed.")
                };
                Check {
                    key,
                    summary,
                    status,
                    output: result.tail,
                    exit_code: result.exit_code,
                    duration_ms: u64::try_from(result.duration.as_millis()).unwrap_or(u64::MAX),
                }
            }
            Err(error) => Check::failure(
                key,
                "The completion command could not run.",
                error.to_string(),
            ),
        }
    }

    fn fail(&self, check: Check) -> Result<Option<Check>, StoreError> {
        self.record(&check)?;
        Ok(Some(check))
    }

    fn record(&self, check: &Check) -> Result<(), StoreError> {
        if self.cancelled.load(Ordering::Acquire) {
            return Ok(());
        }
        let row = NewCheck {
            dispatch_id: self.dispatch.id,
            round: self.dispatch.bounce_count,
            check_key: &check.key,
            ok: check.status != Status::Failed,
            warning: check.status == Status::Warning,
            exit_code: check.exit_code,
            duration_ms: check.duration_ms,
            output_tail: &check.output,
        };
        self.store
            .with(|store| store.write(|tx| dispatches::record_check(tx, &row, orch_now())))
    }
}

#[derive(PartialEq, Eq)]
enum Status {
    Passed,
    Warning,
    Failed,
}

pub(super) struct Check {
    key: String,
    summary: &'static str,
    status: Status,
    output: String,
    exit_code: Option<i32>,
    duration_ms: u64,
}

impl Check {
    fn failure(key: impl Into<String>, summary: &'static str, output: String) -> Self {
        Self {
            key: key.into(),
            summary,
            status: Status::Failed,
            output,
            exit_code: None,
            duration_ms: 0,
        }
    }

    fn base(output: impl Into<String>) -> Self {
        Self::failure(
            "base",
            "The worktree could not be checked against its base commit.",
            output.into(),
        )
    }

    pub(super) fn internal(error: &StoreError) -> Self {
        Self::failure(
            "internal",
            "An internal error interrupted verification.",
            error.to_string(),
        )
    }

    fn violation(violation: Violation) -> Self {
        let key = violation.check_key();
        let (summary, path) = match violation {
            Violation::Path { path } => ("A changed path is outside the task fence.", path),
            Violation::TestDeleted { path } => ("An existing test was deleted.", path),
            Violation::Package { path } => ("A package manifest or lock file changed.", path),
        };
        Self::failure(key, summary, path)
    }

    pub(super) fn verdict(&self) -> Verdict<'_> {
        let start = self
            .output
            .ceil_char_boundary(self.output.len().saturating_sub(MESSAGE_TAIL));
        Verdict::Failed {
            check_key: &self.key,
            summary: self.summary,
            output_tail: self.output.get(start..).unwrap_or_default(),
        }
    }
}
