use krill_protocol::{
    errors,
    orch::{
        DecisionAnswer, DecisionAnswerResult, DecisionDraft, DecisionItem, DecisionOption,
        DecisionPick, DecisionShowResult, DecisionView,
    },
};

use super::{Answer, AnswerOutcome, DecisionStatus, append, cancel, create, list, validate};
use crate::bots::inbox;
use crate::orch::{dispatches, messages, runs, tasks, tests::TempRepo};
use krill_core::store::{StoreError, Transaction};

const COORDINATOR: u32 = 10;

fn answer(
    tx: &Transaction<'_>,
    id: i64,
    recommended_items: &[u32],
    picks: &[DecisionPick],
    now: i64,
) -> Result<AnswerOutcome, StoreError> {
    super::answer(
        tx,
        &DecisionAnswer {
            key: None,
            request_id: "test-answer".into(),
            id,
            expected_version: Some(1),
            recommended: !recommended_items.is_empty(),
            recommended_items: recommended_items.to_vec(),
            picks: picks.to_vec(),
        },
        now,
    )
}

fn fixture(test: impl FnOnce(&Transaction<'_>, i64) -> Result<(), StoreError>) {
    let repo = TempRepo::new();
    repo.store()
        .write(|tx| test(tx, runs::create(tx, COORDINATOR, "", 1)?.id))
        .unwrap();
}

fn task(tx: &Transaction<'_>, run_id: i64, deps: &[i64]) -> tasks::Task {
    tasks::create(
        tx,
        &tasks::NewTask {
            run_id,
            title: "Implement",
            spec: "",
            deps,
            kind: None,
            fence: None,
        },
        2,
    )
    .unwrap()
}

fn bind_worker(tx: &Transaction<'_>, task_id: i64) -> dispatches::Dispatch {
    let dispatch = dispatches::create(
        tx,
        &dispatches::NewDispatch {
            task_id,
            agent: krill_protocol::api::AgentKind::Codex,
            retry_of: None,
            keep_open: false,
            spec: "",
            kind: None,
            slot: None,
            slot_index: None,
            promote: false,
            promote_allowed: false,
            mode: dispatches::Mode::Worker,
        },
        2,
    )
    .unwrap();
    dispatches::bind_worker(
        tx,
        dispatch.id,
        dispatches::WorkerIdentity {
            terminal_id: 11,
            holder_pid: 111,
        },
        None,
        &dispatches::Placement::default(),
        2,
    )
    .unwrap()
}

fn item(question: &str, tasks: &[i64]) -> DecisionItem {
    DecisionItem {
        question: question.into(),
        context: None,
        options: vec![DecisionOption {
            key: "yes".into(),
            label: "Yes".into(),
            tradeoff: None,
        }],
        recommended: Some("yes".into()),
        tasks: tasks.to_vec(),
        question_seq: None,
    }
}

fn draft(items: Vec<DecisionItem>) -> DecisionDraft {
    DecisionDraft {
        title: "Task decisions".into(),
        items,
    }
}

fn text(item: u32, text: &str) -> DecisionPick {
    DecisionPick::Text {
        item,
        text: text.into(),
    }
}

fn status(tx: &Transaction<'_>, id: i64) -> tasks::TaskStatus {
    tasks::get(tx, id).unwrap().unwrap().status
}

#[test]
fn create_pauses_only_bound_tasks() {
    fixture(|tx, run| {
        let bound = task(tx, run, &[]);
        let untouched = task(tx, run, &[]);
        let decision = create(tx, run, &draft(vec![item("Pause?", &[bound.id])]), 3)?;
        assert_eq!(status(tx, bound.id), tasks::TaskStatus::WaitingUser);
        assert_eq!(status(tx, untouched.id), tasks::TaskStatus::Ready);
        assert_eq!(list(tx, run, false)?, [decision]);
        Ok(())
    });
}

#[test]
fn second_open_decision_is_refused_with_id() {
    fixture(|tx, run| {
        let draft = draft(vec![item("Choice?", &[])]);
        let first = create(tx, run, &draft, 3)?;
        let error = create(tx, run, &draft, 4).unwrap_err();
        assert!(matches!(
            &error,
            StoreError::Orchestration {
                code: errors::DECISION_OPEN,
                ..
            }
        ));
        assert!(error.to_string().contains(&first.id.to_string()));
        Ok(())
    });
}

#[test]
fn append_updates_inbox_without_new_item() {
    fixture(|tx, run| {
        let job = task(tx, run, &[]);
        let first = create(tx, run, &draft(vec![item("First?", &[job.id])]), 3)?;
        let changed = append(tx, first.id, &[item("Second?", &[job.id])], 4)?;
        assert_eq!(changed.items.len(), 2);
        assert_eq!(changed.inbox_id, first.inbox_id);
        let items = inbox::list(tx, false)?;
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].decision_id, Some(first.id));
        assert_eq!(items[0].kind, inbox::InboxKind::Decision);
        assert!(items[0].body.contains("Second?"));
        assert_eq!(messages::inbox(tx, COORDINATOR, 0, 5)?.len(), 1);
        Ok(())
    });
}

#[test]
fn recommended_fills_all_or_names_missing_items() {
    fixture(|tx, run| {
        let first = item("Use the recommended answer?", &[]);
        let mut second = item("Tell me more?", &[]);
        second.recommended = None;
        second.options.clear();
        let decision = create(tx, run, &draft(vec![first, second]), 3)?;
        let error = answer(tx, decision.id, &[1, 2], &[], 4).unwrap_err();
        assert!(error.to_string().contains('2'));
        assert!(list(tx, run, false)?[0].answers.is_empty());
        let AnswerOutcome::Completed { decision, .. } =
            answer(tx, decision.id, &[1, 2], &[text(2, "Details")], 5)?
        else {
            panic!("expected all items to be answered")
        };
        assert_eq!(
            decision.answers.get(&1),
            Some(&Answer::Choice("yes".into()))
        );
        assert_eq!(
            decision.answers.get(&2),
            Some(&Answer::Text("Details".into()))
        );
        Ok(())
    });
}

#[test]
fn partial_answer_keeps_tasks_paused() {
    fixture(|tx, run| {
        let job = task(tx, run, &[]);
        let decision = create(
            tx,
            run,
            &draft(vec![item("First?", &[job.id]), item("Second?", &[])]),
            3,
        )?;
        let AnswerOutcome::Partial(partial) =
            answer(tx, decision.id, &[], &[text(1, "Answer")], 4)?
        else {
            panic!("expected a partial answer")
        };
        assert_eq!(partial.status, DecisionStatus::Open);
        assert_eq!(
            partial.answers.get(&1),
            Some(&Answer::Text("Answer".into()))
        );
        assert_eq!(status(tx, job.id), tasks::TaskStatus::WaitingUser);
        assert_eq!(inbox::list(tx, false)?.len(), 1);
        assert_eq!(messages::inbox(tx, COORDINATOR, 0, 5)?.len(), 1);
        assert_eq!(messages::pointer_state(tx, COORDINATOR)?.unread, 0);
        Ok(())
    });
}

#[test]
fn full_answer_restores_tasks_and_wakes_coordinator() {
    fixture(|tx, run| {
        let ready = task(tx, run, &[]);
        let started = task(tx, run, &[]);
        let active = bind_worker(tx, started.id);
        let opened = create(
            tx,
            run,
            &draft(vec![item("Answer?", &[ready.id, started.id])]),
            3,
        )?;
        let AnswerOutcome::Completed {
            decision,
            coordinator_message,
        } = answer(tx, opened.id, &[1], &[], 4)?
        else {
            panic!("expected completion")
        };
        assert_eq!(decision.status, DecisionStatus::Answered);
        assert_eq!(status(tx, ready.id), tasks::TaskStatus::Ready);
        assert_eq!(status(tx, started.id), tasks::TaskStatus::Dispatched);
        assert_eq!(dispatches::get(tx, active.id)?, Some(active));
        assert_eq!(tasks::get(tx, ready.id)?.unwrap().resume_status, None);
        assert_eq!(inbox::list(tx, false)?, []);
        let mail = messages::get(tx, coordinator_message)?.unwrap();
        assert_eq!(mail.kind, "answer");
        assert_eq!(mail.thread, opened.message_seq);
        assert_eq!(messages::pointer_state(tx, COORDINATOR)?.unread, 1);
        assert_eq!(list(tx, run, false)?, []);
        assert_eq!(list(tx, run, true)?, [decision]);
        Ok(())
    });
}

#[test]
fn second_different_answer_conflicts_after_completion() {
    fixture(|tx, run| {
        let opened = create(tx, run, &draft(vec![item("Choice?", &[])]), 3)?;
        let _answered = answer(tx, opened.id, &[1], &[], 4)?;
        assert!(matches!(
            answer(tx, opened.id, &[], &[text(1, "Different")], 5),
            Err(StoreError::Orchestration {
                code: errors::DECISION_CONFLICT,
                ..
            })
        ));
        assert_eq!(messages::inbox(tx, COORDINATOR, 0, 5)?.len(), 2);
        Ok(())
    });
}

#[test]
fn cancel_restores_tasks() {
    fixture(|tx, run| {
        let prerequisite = task(tx, run, &[]);
        let bound = task(tx, run, &[prerequisite.id]);
        let opened = create(tx, run, &draft(vec![item("Choice?", &[bound.id])]), 3)?;
        let _completed = tasks::update(
            tx,
            prerequisite.id,
            Some(tasks::TaskStatus::Completed),
            None,
            4,
        )?;
        assert_eq!(status(tx, bound.id), tasks::TaskStatus::WaitingUser);
        let cancelled = cancel(tx, opened.id, 5)?;
        assert_eq!(cancelled.status, DecisionStatus::Cancelled);
        assert_eq!(status(tx, bound.id), tasks::TaskStatus::Ready);
        assert_eq!(inbox::list(tx, false)?, []);
        Ok(())
    });
}

#[test]
fn a_foreign_task_does_not_pause_valid_links() {
    fixture(|tx, run| {
        let valid = task(tx, run, &[]);
        let outside_run = runs::create(tx, 20, "", 1)?.id;
        let foreign = task(tx, outside_run, &[]);
        assert!(
            create(
                tx,
                run,
                &draft(vec![item("Choice?", &[valid.id, foreign.id])]),
                3
            )
            .is_err()
        );
        assert_eq!(status(tx, valid.id), tasks::TaskStatus::Ready);
        assert_eq!(inbox::list(tx, true)?, []);
        assert_eq!(list(tx, run, true)?, []);
        Ok(())
    });
}

#[test]
fn validate_limits() {
    let mut question = item("Vote?", &[]);
    assert!(validate(&draft(vec![question.clone(); 21])).is_err());
    question.options.extend((0..6).map(|index| DecisionOption {
        key: index.to_string(),
        label: "Option".into(),
        tradeoff: None,
    }));
    assert!(validate(&draft(vec![question])).is_err());
    let mut question = item("Vote?", &[]);
    question.recommended = Some("missing".into());
    assert!(validate(&draft(vec![question])).is_err());
    let mut question = item("Vote?", &[]);
    question.context = Some("a".repeat(crate::transcript::MAX_TEXT + 1));
    assert!(validate(&draft(vec![question])).is_err());
}

// Captured from the `json!` responses of the daemon before the protocol types.
const DECISION_JSON: &str = r#"{"answers":{"1":{"choice":"a"},"2":{"text":"because"}},"created_at":100,"id":7,"inbox_id":9,"items":[{"context":"Background","options":[{"key":"a","label":"Plan A","tradeoff":"Slower"},{"key":"b","label":"Plan B","tradeoff":null}],"question":"Which?","question_seq":5,"recommended":"a","tasks":[11,12]},{"context":null,"options":[{"key":"yes","label":"Yes","tradeoff":null}],"question":"Free text?","question_seq":null,"recommended":"yes","tasks":[]}],"message_seq":null,"run_id":3,"status":"open","title":"Pick a plan","updated_at":200,"version":2}"#;
const SHOW_GOLDEN: &str = r#"{"decision":{"answers":{"1":{"choice":"a"},"2":{"text":"because"}},"created_at":100,"id":7,"inbox_id":9,"items":[{"context":"Background","options":[{"key":"a","label":"Plan A","tradeoff":"Slower"},{"key":"b","label":"Plan B","tradeoff":null}],"question":"Which?","question_seq":5,"recommended":"a","tasks":[11,12]},{"context":null,"options":[{"key":"yes","label":"Yes","tradeoff":null}],"question":"Free text?","question_seq":null,"recommended":"yes","tasks":[]}],"message_seq":null,"run_id":3,"status":"open","title":"Pick a plan","updated_at":200,"version":2}}"#;
const ANSWER_PARTIAL_GOLDEN: &str = r#"{"decision":{"answers":{"1":{"choice":"a"},"2":{"text":"because"}},"created_at":100,"id":7,"inbox_id":9,"items":[{"context":"Background","options":[{"key":"a","label":"Plan A","tradeoff":"Slower"},{"key":"b","label":"Plan B","tradeoff":null}],"question":"Which?","question_seq":5,"recommended":"a","tasks":[11,12]},{"context":null,"options":[{"key":"yes","label":"Yes","tradeoff":null}],"question":"Free text?","question_seq":null,"recommended":"yes","tasks":[]}],"message_seq":null,"run_id":3,"status":"open","title":"Pick a plan","updated_at":200,"version":2},"next":"Answer the remaining items to resume the linked tasks."}"#;
const ANSWER_COMPLETED_GOLDEN: &str = r#"{"coordinator_message":21,"decision":{"answers":{"1":{"choice":"a"},"2":{"text":"because"}},"created_at":100,"id":7,"inbox_id":9,"items":[{"context":"Background","options":[{"key":"a","label":"Plan A","tradeoff":"Slower"},{"key":"b","label":"Plan B","tradeoff":null}],"question":"Which?","question_seq":5,"recommended":"a","tasks":[11,12]},{"context":null,"options":[{"key":"yes","label":"Yes","tradeoff":null}],"question":"Free text?","question_seq":null,"recommended":"yes","tasks":[]}],"message_seq":null,"run_id":3,"status":"open","title":"Pick a plan","updated_at":200,"version":2},"next":"The coordinator will receive the answers."}"#;

fn sample_decision() -> super::Decision {
    super::Decision {
        id: 7,
        run_id: 3,
        status: DecisionStatus::Open,
        title: "Pick a plan".into(),
        items: vec![
            DecisionItem {
                question: "Which?".into(),
                context: Some("Background".into()),
                options: vec![
                    DecisionOption {
                        key: "a".into(),
                        label: "Plan A".into(),
                        tradeoff: Some("Slower".into()),
                    },
                    DecisionOption {
                        key: "b".into(),
                        label: "Plan B".into(),
                        tradeoff: None,
                    },
                ],
                recommended: Some("a".into()),
                tasks: vec![11, 12],
                question_seq: Some(5),
            },
            item("Free text?", &[]),
        ],
        answers: [
            (1, Answer::Choice("a".into())),
            (2, Answer::Text("because".into())),
        ]
        .into(),
        inbox_id: Some(9),
        message_seq: None,
        created_at: 100,
        updated_at: 200,
        version: 2,
    }
}

#[test]
fn decision_show_json_is_unchanged() {
    let new = serde_json::to_value(DecisionShowResult {
        decision: sample_decision().into(),
    })
    .unwrap();
    assert_eq!(new.to_string(), SHOW_GOLDEN);
    let back: DecisionShowResult = serde_json::from_value(new).unwrap();
    assert_eq!(back.decision.answers.len(), 2);
}

#[test]
fn decision_answer_json_is_unchanged() {
    let partial = serde_json::to_value(DecisionAnswerResult {
        decision: sample_decision().into(),
        coordinator_message: None,
        next: "Answer the remaining items to resume the linked tasks.".into(),
    })
    .unwrap();
    assert_eq!(partial.to_string(), ANSWER_PARTIAL_GOLDEN);
    let completed = serde_json::to_value(DecisionAnswerResult {
        decision: sample_decision().into(),
        coordinator_message: Some(21),
        next: "The coordinator will receive the answers.".into(),
    })
    .unwrap();
    assert_eq!(completed.to_string(), ANSWER_COMPLETED_GOLDEN);
}

#[test]
fn decision_view_matches_the_stored_decision_json() {
    let stored = serde_json::to_string(&sample_decision()).unwrap();
    let view = serde_json::to_string(&DecisionView::from(sample_decision())).unwrap();
    assert_eq!(view, stored);
    let golden: serde_json::Value = serde_json::from_str(DECISION_JSON).unwrap();
    assert_eq!(
        serde_json::from_str::<serde_json::Value>(&stored).unwrap(),
        golden
    );
}
