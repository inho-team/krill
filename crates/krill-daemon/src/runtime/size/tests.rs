use std::collections::BTreeMap;
use std::path::PathBuf;

use krill_protocol::size::{SizeMode, SizePolicy, TermSize, ViewerRole};

use super::super::persistence::Saved;
use super::super::state::State;
use super::super::terminals::{Record, RunRequest};
use super::super::{RuntimeError, TermId};
use super::{ViewerKey, settle_after_restart};

const ID: TermId = TermId(1);
const NOW: u64 = 1_000_000;

fn phone(key: u64) -> ViewerKey {
    ViewerKey {
        role: ViewerRole::Phone,
        key,
    }
}

fn desktop() -> ViewerKey {
    ViewerKey {
        role: ViewerRole::Desktop,
        key: 99,
    }
}

fn saved() -> Saved {
    let request = RunRequest {
        argv: vec!["sh".into()],
        cwd: PathBuf::from("/"),
        env: Vec::new(),
        label: None,
        agent: None,
        cols: 120,
        rows: 40,
    };
    let mut record = Record::new(&request, 0, None);
    record.pid = 10;
    Saved {
        next_id: 2,
        generation: 1,
        terminals: BTreeMap::from([(ID, record)]),
        default_size_policy: SizePolicy::DEFAULT,
        power_mode: krill_protocol::power::PowerMode::Off,
    }
}

fn state() -> State {
    State::new(saved())
}

fn geometry(state: &State) -> (u16, u16, TermSize) {
    let term = &state.saved.terminals[&ID];
    (term.cols, term.rows, term.size)
}

#[test]
fn desktop_resizes_apply_until_a_phone_attaches() {
    let mut state = state();
    assert!(state.viewer_size(ID, desktop(), (100, 30), true).unwrap());
    assert_eq!(geometry(&state).0, 100);

    let _ = state.viewer_size(ID, phone(1), (40, 20), true).unwrap();
    assert_eq!(
        geometry(&state),
        (
            40,
            20,
            TermSize {
                mode: SizeMode::PhoneDriving,
                restore_at_ms: None
            }
        )
    );
    // A desktop resize while the phone drives is remembered, not applied.
    let _ = state.viewer_size(ID, desktop(), (110, 35), false).unwrap();
    assert_eq!(geometry(&state).0, 40);
    assert_eq!(state.saved.terminals[&ID].desktop_size, Some((110, 35)));
}

#[test]
fn only_the_owning_phone_resizes() {
    let mut state = state();
    let _ = state.viewer_size(ID, phone(1), (40, 20), true).unwrap();
    let _ = state.viewer_size(ID, phone(2), (50, 25), true).unwrap();
    assert!(!state.viewer_size(ID, phone(1), (30, 10), false).unwrap());
    assert_eq!(geometry(&state).0, 50);
    assert!(state.viewer_size(ID, phone(2), (45, 22), false).unwrap());
    assert_eq!(geometry(&state).0, 45);
}

#[test]
fn leaving_phone_schedules_restore_from_policy() {
    let mut state = state();
    let _ = state.viewer_size(ID, phone(1), (40, 20), true).unwrap();
    assert!(!state.viewer_left(ID, phone(2), NOW));
    assert!(state.viewer_left(ID, phone(1), NOW));
    let (_, _, size) = geometry(&state);
    assert_eq!(size.mode, SizeMode::PhoneSized);
    assert_eq!(size.restore_at_ms, Some(NOW + 5 * 60_000));

    let (changed, next) = state.restore_due(NOW + 60_000);
    assert!(!changed);
    assert_eq!(next, Some(NOW + 5 * 60_000));
    let (changed, next) = state.restore_due(NOW + 5 * 60_000);
    assert!(changed);
    assert_eq!(next, None);
    assert_eq!(geometry(&state), (120, 40, TermSize::default()));
}

#[test]
fn reclaim_ignores_late_phone_resizes() {
    let mut state = state();
    let _ = state.viewer_size(ID, phone(1), (40, 20), true).unwrap();
    assert!(state.reclaim(ID).unwrap());
    assert_eq!(geometry(&state), (120, 40, TermSize::default()));
    assert!(!state.viewer_size(ID, phone(1), (30, 10), false).unwrap());
    assert_eq!(geometry(&state).0, 120);
    assert!(!state.reclaim(ID).unwrap());
    assert!(matches!(
        state.reclaim(TermId(7)),
        Err(RuntimeError::UnknownTerminal(_))
    ));
}

#[test]
fn keep_policy_and_restore_all() {
    let mut state = state();
    let keep = SizePolicy {
        restore_after_minutes: None,
    };
    state.set_size_policy(Some(ID), Some(keep), NOW).unwrap();
    let _ = state.viewer_size(ID, phone(1), (40, 20), true).unwrap();
    let _ = state.viewer_left(ID, phone(1), NOW);
    assert_eq!(geometry(&state).2.restore_at_ms, None);
    assert_eq!(state.restore_due(u64::MAX), (false, None));

    let policy = state.size_policy(Some(ID)).unwrap();
    assert_eq!(policy.terminal, Some(keep));
    assert_eq!(policy.effective, keep);
    assert_eq!(policy.default, SizePolicy::DEFAULT);

    assert_eq!(state.restore_all(), vec![ID]);
    assert_eq!(geometry(&state), (120, 40, TermSize::default()));
}

#[test]
fn changing_policy_reschedules_left_sizes() {
    let mut state = state();
    let _ = state.viewer_size(ID, phone(1), (40, 20), true).unwrap();
    let _ = state.viewer_left(ID, phone(1), NOW);
    let thirty = SizePolicy {
        restore_after_minutes: Some(30),
    };
    state.set_size_policy(None, Some(thirty), NOW + 1).unwrap();
    assert_eq!(
        geometry(&state).2.restore_at_ms,
        Some(NOW + 1 + 30 * 60_000)
    );
}

#[test]
fn restart_turns_phone_driving_into_phone_sized() {
    let mut saved = saved();
    if let Some(term) = saved.terminals.get_mut(&ID) {
        term.size.mode = SizeMode::PhoneDriving;
    }
    settle_after_restart(&mut saved, NOW);
    assert_eq!(
        saved.terminals[&ID].size,
        TermSize {
            mode: SizeMode::PhoneSized,
            restore_at_ms: Some(NOW + 5 * 60_000)
        }
    );
}
