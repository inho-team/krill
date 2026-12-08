//! Tests for terminal status reports and acknowledgements.

use krill_core::status::book::{Book, StatusEvent};
use krill_core::status::{AgentState, BlockedKind, Report, ReportedState};

const TERM: u32 = 7;

fn report(state: ReportedState) -> Report {
    Report {
        state,
        id: None,
        app: None,
        kind: None,
        progress: None,
        title: None,
        msg: None,
    }
}

fn event(seq: u64, display: Option<AgentState>) -> StatusEvent {
    StatusEvent {
        term: TERM,
        seq,
        display,
    }
}

#[test]
fn maps_each_reported_word() {
    let mut book = Book::default();
    let cases = [
        (ReportedState::Working, Some(AgentState::Working)),
        (ReportedState::Blocked, Some(AgentState::Blocked)),
        (ReportedState::Error, Some(AgentState::Blocked)),
        (ReportedState::Done, Some(AgentState::Done)),
        (ReportedState::Idle, Some(AgentState::Idle)),
        (ReportedState::Clear, None),
    ];
    let mut previous = None;
    for (seq, (state, display)) in (1..).zip(cases) {
        let mut input = report(state);
        input.kind = Some(BlockedKind::Permission);
        input.app = Some(String::from("codex"));

        let expected = if display == previous {
            None
        } else {
            Some(event(seq, display))
        };
        assert_eq!(book.report(TERM, input), expected);
        let status = book.get(TERM).unwrap();
        assert_eq!(status.reported, state);
        assert_eq!(status.seq, seq);
        assert_eq!(status.seen_seq, 0);
        assert_eq!(status.display, display);
        assert_eq!(status.app.as_deref(), Some("codex"));
        assert_eq!(
            status.kind,
            (state == ReportedState::Blocked).then_some(BlockedKind::Permission)
        );
        previous = display;
    }
}

#[test]
fn done_becomes_idle_after_ack() {
    let mut book = Book::default();
    assert_eq!(
        book.report(TERM, report(ReportedState::Done)),
        Some(event(1, Some(AgentState::Done)))
    );
    assert_eq!(book.ack(TERM, 1), Some(event(1, Some(AgentState::Idle))));
    assert_eq!(book.ack(TERM, 1), None);
    assert_eq!(book.ack(TERM, 0), None);
    let status = book.get(TERM).unwrap();
    assert_eq!(status.reported, ReportedState::Done);
    assert_eq!(status.seq, 1);
    assert_eq!(status.seen_seq, 1);
    assert_eq!(status.display, Some(AgentState::Idle));
}

#[test]
fn stale_ack_does_not_clear_newer_done() {
    let mut book = Book::default();
    assert_eq!(
        book.report(TERM, report(ReportedState::Done)),
        Some(event(1, Some(AgentState::Done)))
    );
    assert_eq!(book.ack(TERM, 1), Some(event(1, Some(AgentState::Idle))));
    assert_eq!(
        book.report(TERM, report(ReportedState::Working)),
        Some(event(2, Some(AgentState::Working)))
    );
    assert_eq!(
        book.report(TERM, report(ReportedState::Done)),
        Some(event(3, Some(AgentState::Done)))
    );
    assert_eq!(book.ack(TERM, 1), None);
    let status = book.get(TERM).unwrap();
    assert_eq!(status.seen_seq, 1);
    assert_eq!(status.display, Some(AgentState::Done));
}

#[test]
fn exit_clears_status() {
    let mut book = Book::default();
    assert_eq!(book.exited(TERM), None);
    let _ = book.report(TERM, report(ReportedState::Working));
    assert_eq!(book.exited(TERM), Some(event(1, None)));
    assert_eq!(book.get(TERM), None);
    assert_eq!(book.exited(TERM), None);

    assert_eq!(book.report(TERM, report(ReportedState::Clear)), None);
    assert!(book.get(TERM).is_some());
    assert_eq!(book.exited(TERM), None);
    assert_eq!(book.get(TERM), None);
}

#[test]
fn child_id_reports_ignored() {
    let mut book = Book::default();
    let mut child = report(ReportedState::Blocked);
    child.id = Some(String::from("child"));
    assert_eq!(book.report(TERM, child.clone()), None);
    assert_eq!(book.get(TERM), None);

    let _ = book.report(TERM, report(ReportedState::Working));
    child.state = ReportedState::Clear;
    assert_eq!(book.report(TERM, child), None);
    let status = book.get(TERM).unwrap();
    assert_eq!(status.seq, 1);
    assert_eq!(status.display, Some(AgentState::Working));
}

#[test]
fn repeated_word_emits_no_duplicate_event_but_bumps_seq() {
    let mut book = Book::default();
    let _ = book.report(TERM, report(ReportedState::Done));
    assert_eq!(book.report(TERM, report(ReportedState::Done)), None);
    assert_eq!(book.get(TERM).unwrap().seq, 2);
    assert_eq!(book.ack(TERM, 1), None);
    assert_eq!(book.ack(TERM, 2), Some(event(2, Some(AgentState::Idle))));
    assert_eq!(
        book.report(TERM, report(ReportedState::Done)),
        Some(event(3, Some(AgentState::Done)))
    );
}

#[test]
fn ack_clamps_to_latest_report_and_ignores_unknown_terminal() {
    let mut book = Book::default();
    assert_eq!(book.ack(TERM, u64::MAX), None);
    assert_eq!(book.get(TERM), None);

    let _ = book.report(TERM, report(ReportedState::Working));
    assert_eq!(book.ack(TERM, u64::MAX), None);
    assert_eq!(book.get(TERM).unwrap().seen_seq, 1);
    assert_eq!(
        book.report(TERM, report(ReportedState::Done)),
        Some(event(2, Some(AgentState::Done)))
    );
}

#[test]
fn snapshot_contains_independent_terminal_records() {
    let mut book = Book::default();
    let other_term = TERM + 1;
    let _ = book.report(other_term, report(ReportedState::Clear));
    let _ = book.report(TERM, report(ReportedState::Done));
    let _ = book.report(TERM, report(ReportedState::Done));
    assert_eq!(
        book.snapshot(),
        vec![
            (TERM, book.get(TERM).unwrap().clone()),
            (other_term, book.get(other_term).unwrap().clone())
        ]
    );
    assert_eq!(book.get(other_term).unwrap().seq, 1);
    assert_eq!(book.get(other_term).unwrap().display, None);
}
