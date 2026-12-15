use std::path::Path;

use super::{
    Conclusion, Dispatch, Mode, NewCheck, NewDispatch, Outcome, Placement, Policy, Verdict,
    WorkerIdentity, WorkerReport, begin_verify, bind_worker, claim_verify, clear_verify_claims,
    conclude_verify, create, current, fail_start, get, record_check, settle, stop, takeover,
};
use crate::orch::{handover, messages, runs, tasks, tests::TempRepo};
use krill_core::store::{StoreError, Transaction};
use krill_protocol::{
    api::AgentKind,
    errors,
    evidence::Evidence,
    orch::{Fence, FenceSnapshot, TaskKind},
};
use tasks::{NewTask, Task, TaskStatus};

const COORDINATOR: WorkerIdentity = WorkerIdentity {
    terminal_id: 3,
    holder_pid: 30,
};
const WORKER: WorkerIdentity = WorkerIdentity {
    terminal_id: 4,
    holder_pid: 40,
};

fn fixture(test: impl FnOnce(&Transaction<'_>, i64) -> Result<(), StoreError>) {
    let repo = TempRepo::new();
    repo.store()
        .write(|tx| test(tx, runs::create(tx, COORDINATOR.terminal_id, "", 1)?.id))
        .unwrap();
}

fn task(tx: &Transaction<'_>, run_id: i64, fenced: bool, deps: &[i64]) -> Task {
    let fence = FenceSnapshot {
        fence: Fence {
            allow: vec!["src/**".into()],
            ..Fence::default()
        },
        ..FenceSnapshot::default()
    };
    tasks::create(
        tx,
        &NewTask {
            run_id,
            title: "Task",
            spec: "Implement",
            deps,
            kind: None,
            fence: fenced.then_some(&fence),
        },
        2,
    )
    .unwrap()
}

fn draft(task_id: i64, retry_of: Option<i64>, slot_index: Option<u32>) -> NewDispatch<'static> {
    NewDispatch {
        task_id,
        retry_of,
        slot_index,
        agent: AgentKind::Codex,
        keep_open: false,
        spec: "Implement",
        kind: Some(TaskKind::Logic),
        slot: slot_index.map(|_| "test-slot"),
        promote: false,
        promote_allowed: slot_index == Some(0),
        mode: Mode::Worker,
    }
}

fn placement(env: &[(String, String)]) -> Placement<'_> {
    Placement {
        workdir: Path::new("workdir"),
        base_commit: Some("base"),
        env,
    }
}

fn bind(tx: &Transaction<'_>, dispatch: &Dispatch) -> Dispatch {
    bind_worker(tx, dispatch.id, WORKER, None, &placement(&[]), 4).unwrap()
}

fn report(worker: WorkerIdentity, outcome: Outcome) -> WorkerReport<'static> {
    WorkerReport {
        worker,
        outcome,
        subject: "Report",
        body: "Worker report",
        payload: None,
    }
}

fn begin(tx: &Transaction<'_>, dispatch: &Dispatch) {
    let worker = if dispatch.mode == Mode::Takeover {
        COORDINATOR
    } else {
        WORKER
    };
    let _changed = begin_verify(tx, dispatch.id, &report(worker, Outcome::Succeeded), 5).unwrap();
}

fn fail(
    tx: &Transaction<'_>,
    dispatch: &Dispatch,
    key: &str,
    live: bool,
    round: u32,
) -> Conclusion {
    begin(tx, dispatch);
    record_check(
        tx,
        &NewCheck {
            dispatch_id: dispatch.id,
            round,
            check_key: key,
            ok: false,
            warning: false,
            exit_code: Some(1),
            duration_ms: 15,
            output_tail: "Check output",
        },
        6,
    )
    .unwrap();
    conclude_verify(
        tx,
        dispatch.id,
        &Verdict::Failed {
            check_key: key,
            summary: "Check failed",
            output_tail: "Check output",
        },
        live,
        &Policy::default(),
        7,
    )
    .unwrap()
}

#[test]
fn fence_pass_completes_and_promotes_dependents() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let next = task(tx, run, false, &[job.id]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        begin(tx, &dispatch);
        assert!(
            begin_verify(tx, dispatch.id, &report(WORKER, Outcome::Succeeded), 6)
                .unwrap_err()
                .to_string()
                .contains("being verified")
        );
        assert_eq!(claim_verify(tx, 6)?.unwrap().id, dispatch.id);
        assert!(claim_verify(tx, 6)?.is_none());
        assert_eq!(clear_verify_claims(tx)?, 1);
        assert_eq!(claim_verify(tx, 7)?.unwrap().id, dispatch.id);
        let Conclusion::Completed { report } = conclude_verify(
            tx,
            dispatch.id,
            &Verdict::Passed,
            true,
            &Policy::default(),
            8,
        )?
        else {
            panic!("expected completion")
        };
        assert_eq!(get(tx, dispatch.id)?.unwrap().status, "completed");
        assert_eq!(
            tasks::get(tx, job.id)?.unwrap().status,
            TaskStatus::Completed
        );
        assert_eq!(tasks::get(tx, next.id)?.unwrap().status, TaskStatus::Ready);
        assert_eq!(messages::get(tx, report)?.unwrap().kind, "worker_done");
        Ok(())
    });
}

#[test]
fn first_violation_bounces_to_live_worker_once() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        let Conclusion::Bounced { note } = fail(tx, &dispatch, "path:src/a.rs", true, 0) else {
            panic!("expected bounce")
        };
        let mail = messages::get(tx, note)?.unwrap();
        assert_eq!(
            (mail.kind.as_str(), mail.recipient_terminal_id),
            ("note", WORKER.terminal_id)
        );
        assert!(mail.body.contains("Check output"));
        let stored = get(tx, dispatch.id)?.unwrap();
        assert_eq!(
            (stored.status.as_str(), stored.bounce_count),
            ("dispatched", 1)
        );
        Ok(())
    });
}

fn assert_handover(second_key: &str) {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, Some(0)), 3)?);
        assert!(matches!(
            fail(tx, &dispatch, "path:src/a.rs", true, 0),
            Conclusion::Bounced { .. }
        ));
        let Conclusion::Handover { escalation } = fail(tx, &dispatch, second_key, true, 1) else {
            panic!("expected handover")
        };
        assert_eq!(get(tx, dispatch.id)?.unwrap().status, "handover");
        assert_eq!(tasks::get(tx, job.id)?.unwrap().status, TaskStatus::Failed);
        assert_eq!(handover::failure_events(tx, dispatch.id)?, 2);
        let payload = messages::get(tx, escalation)?.unwrap().payload.unwrap();
        assert_eq!(payload["reason"], "repeated_failure");
        assert_eq!(payload["last_failures"].as_array().unwrap().len(), 2);
        assert_eq!(payload["last_failures"][0]["body"], "Worker report");
        assert_eq!(payload["last_failures"][1]["output_tail"], "Check output");
        assert!(
            payload["recommended"][1]
                .as_str()
                .unwrap()
                .ends_with("--promote")
        );
        Ok(())
    });
}

#[test]
fn same_check_twice_hands_over() {
    assert_handover("path:src/a.rs");
    assert!(handover::should_handover(
        2,
        9,
        &["tests".into(), "tests".into()]
    ));
}

#[test]
fn different_checks_reach_handover_after_two_events() {
    assert_handover("cmd:1");
}

#[test]
fn dead_worker_violation_goes_straight_to_coordinator() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        let Conclusion::Failed { escalation } = fail(tx, &dispatch, "tests", false, 0) else {
            panic!("expected failure")
        };
        assert_eq!(
            messages::get(tx, escalation)?.unwrap().payload.unwrap()["reason"],
            "fence_violation"
        );
        assert_eq!(handover::failure_events(tx, dispatch.id)?, 1);
        Ok(())
    });
}

fn handed_over(tx: &Transaction<'_>, run: i64) -> Dispatch {
    let job = task(tx, run, true, &[]);
    let first = bind(tx, &create(tx, &draft(job.id, None, Some(0)), 3).unwrap());
    assert!(matches!(
        fail(tx, &first, "tests", true, 0),
        Conclusion::Bounced { .. }
    ));
    assert!(matches!(
        fail(tx, &first, "tests", true, 1),
        Conclusion::Handover { .. }
    ));
    first
}

#[test]
fn promote_retry_gets_its_own_bounce() {
    fixture(|tx, run| {
        let first = handed_over(tx, run);
        let mut request = draft(first.task_id, Some(first.id), Some(1));
        request.promote = true;
        let promoted = bind(tx, &create(tx, &request, 8)?);
        assert!(promoted.promoted);
        assert!(matches!(
            fail(tx, &promoted, "tests", true, 0),
            Conclusion::Bounced { .. }
        ));
        Ok(())
    });
}

fn rejects_promotion(result: &Result<Dispatch, StoreError>) {
    assert!(matches!(
        result,
        Err(StoreError::Orchestration {
            code: errors::HANDOVER_REQUIRED,
            ..
        })
    ));
}

#[test]
fn same_slot_retry_after_handover_is_refused() {
    fixture(|tx, run| {
        let first = handed_over(tx, run);
        let mut request = draft(first.task_id, Some(first.id), Some(0));
        request.promote = true;
        rejects_promotion(&create(tx, &request, 8));
        Ok(())
    });
}

#[test]
fn second_promote_is_refused() {
    fixture(|tx, run| {
        let first = handed_over(tx, run);
        let mut request = draft(first.task_id, Some(first.id), Some(1));
        request.promote = true;
        let promoted = bind(tx, &create(tx, &request, 8)?);
        let _failed = settle(
            tx,
            promoted.id,
            &report(WORKER, Outcome::Failed),
            &Policy::default(),
            9,
        )?;
        request.slot_index = Some(2);
        request.retry_of = Some(promoted.id);
        rejects_promotion(&create(tx, &request, 10));
        Ok(())
    });
}

#[test]
fn unfenced_tasks_keep_three_attempts_with_advisory_escalation() {
    fixture(|tx, run| {
        let job = task(tx, run, false, &[]);
        let mut previous = None;
        for (time, status) in [(3, "failed"), (5, "failed"), (7, "circuit_broken")] {
            let dispatch = bind(tx, &create(tx, &draft(job.id, previous, None), time)?);
            let observed = settle(
                tx,
                dispatch.id,
                &report(WORKER, Outcome::Failed),
                &Policy::default(),
                time + 1,
            )?;
            assert_eq!(observed.status, status);
            previous = Some(observed.id);
        }
        let mail = messages::inbox(tx, COORDINATOR.terminal_id, 0, 20)?;
        assert!(mail.iter().any(|message| message.kind == "escalation"));
        assert!(create(tx, &draft(job.id, previous, None), 9).is_err());
        Ok(())
    });
}

#[test]
fn takeover_requires_failed_or_ready_and_is_not_counted() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let first = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        let start = |id| takeover(tx, id, COORDINATOR, AgentKind::Claude, &placement(&[]), 9);
        assert!(start(job.id).is_err());
        let _failed = fail(tx, &first, "tests", false, 0);
        let own = start(job.id)?;
        assert!(own.keep_open);
        assert_eq!((own.mode, own.agent), (Mode::Takeover, AgentKind::Claude));
        let Conclusion::TakeoverFailed { report } = fail(tx, &own, "cmd:1", true, 0) else {
            panic!("expected takeover failure")
        };
        assert_eq!(messages::get(tx, report)?.unwrap().kind, "worker_done");
        assert_eq!(handover::failure_events(tx, own.id)?, 0);
        assert_eq!(get(tx, own.id)?.unwrap().status, "failed");
        Ok(())
    });
}

#[test]
fn current_ignores_takeover_dispatch() {
    fixture(|tx, run| {
        let job = task(tx, run, false, &[]);
        let _own = takeover(
            tx,
            job.id,
            COORDINATOR,
            AgentKind::Claude,
            &placement(&[]),
            6,
        )?;
        assert!(current(tx, COORDINATOR.terminal_id)?.is_none());
        Ok(())
    });
}

#[test]
fn bind_strips_krill_terminal_id_from_env() {
    fixture(|tx, run| {
        let job = task(tx, run, false, &[]);
        let pending = create(tx, &draft(job.id, None, None), 3)?;
        let env = [
            ("KRILL_TERMINAL_ID".into(), "4".into()),
            ("PATH".into(), "/bin".into()),
        ];
        let bound = bind_worker(tx, pending.id, WORKER, None, &placement(&env), 4)?;
        assert_eq!(bound.env, [("PATH".into(), "/bin".into())]);
        assert_eq!(bound.base_commit.as_deref(), Some("base"));
        assert_eq!(bound.workdir.as_deref(), Some(Path::new("workdir")));
        Ok(())
    });
}

#[test]
fn stopping_verification_supersedes_late_results() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        begin(tx, &dispatch);
        assert_eq!(claim_verify(tx, 6)?.unwrap().id, dispatch.id);
        let stopped = stop(tx, dispatch.id, &Policy::default(), 7)?;
        assert_eq!(
            conclude_verify(
                tx,
                dispatch.id,
                &Verdict::Passed,
                true,
                &Policy::default(),
                8
            )?,
            Conclusion::Superseded
        );
        assert_eq!(get(tx, dispatch.id)?.unwrap(), stopped);
        assert_eq!(tasks::get(tx, job.id)?.unwrap().status, TaskStatus::Failed);
        Ok(())
    });
}

#[test]
fn startup_failure_and_stop_can_trigger_handover() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let first = create(tx, &draft(job.id, None, Some(0)), 3)?;
        let policy = Policy::default();
        assert_eq!(
            fail_start(tx, first.id, "could not spawn", &policy, 4)?.status,
            "failed"
        );
        let second = bind(tx, &create(tx, &draft(job.id, Some(first.id), Some(0)), 5)?);
        assert_eq!(stop(tx, second.id, &policy, 6)?.status, "handover");
        assert_eq!(
            handover::last_two_keys(tx, second.id)?,
            ["stopped", "start_failed"]
        );
        assert_eq!(handover::failure_events(tx, second.id)?, 2);
        Ok(())
    });
}

fn evidence(tx: &Transaction<'_>, task_id: i64) -> Result<Option<Evidence>, StoreError> {
    Ok(tasks::get(tx, task_id)?.and_then(|task| task.evidence))
}

fn pass(tx: &Transaction<'_>, dispatch: &Dispatch) {
    begin(tx, dispatch);
    let conclusion = conclude_verify(
        tx,
        dispatch.id,
        &Verdict::Passed,
        true,
        &Policy::default(),
        8,
    )
    .unwrap();
    assert!(matches!(conclusion, Conclusion::Completed { .. }));
}

#[test]
fn fenced_success_is_verified() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        pass(tx, &dispatch);
        assert_eq!(evidence(tx, job.id)?, Some(Evidence::Verified));
        Ok(())
    });
}

#[test]
fn bounced_then_passed_is_verified() {
    fixture(|tx, run| {
        let job = task(tx, run, true, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        let Conclusion::Bounced { .. } = fail(tx, &dispatch, "path:src/a.rs", true, 0) else {
            panic!("expected bounce")
        };
        assert_eq!(evidence(tx, job.id)?, None);
        pass(tx, &dispatch);
        assert_eq!(evidence(tx, job.id)?, Some(Evidence::Verified));
        Ok(())
    });
}

#[test]
fn unfenced_success_is_reported() {
    fixture(|tx, run| {
        let job = task(tx, run, false, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        let settled = settle(
            tx,
            dispatch.id,
            &report(WORKER, Outcome::Succeeded),
            &Policy::default(),
            5,
        )?;
        assert_eq!(settled.status, "completed");
        assert_eq!(evidence(tx, job.id)?, Some(Evidence::Reported));
        Ok(())
    });
}

/// Takeover always passes through verification, but with path checks skipped and
/// violations downgraded to warnings, so passing it proves nothing.
fn takeover_passed(fenced: bool) {
    fixture(|tx, run| {
        let job = task(tx, run, fenced, &[]);
        let own = takeover(
            tx,
            job.id,
            COORDINATOR,
            AgentKind::Claude,
            &placement(&[]),
            6,
        )?;
        pass(tx, &own);
        assert_eq!(get(tx, own.id)?.unwrap().status, "completed");
        assert_eq!(evidence(tx, job.id)?, Some(Evidence::Reported));
        Ok(())
    });
}

#[test]
fn takeover_success_without_fence_is_reported() {
    takeover_passed(false);
}

#[test]
fn fenced_takeover_success_is_reported() {
    takeover_passed(true);
}

#[test]
fn failed_task_has_no_evidence() {
    fixture(|tx, run| {
        let job = task(tx, run, false, &[]);
        let dispatch = bind(tx, &create(tx, &draft(job.id, None, None), 3)?);
        let _settled = settle(
            tx,
            dispatch.id,
            &report(WORKER, Outcome::Failed),
            &Policy::default(),
            5,
        )?;
        let stored = tasks::get(tx, job.id)?.unwrap();
        assert_eq!((stored.status, stored.evidence), (TaskStatus::Failed, None));
        Ok(())
    });
}
