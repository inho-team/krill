use std::collections::BTreeMap;
use std::path::PathBuf;

use krill_core::platform::ExitInfo;
use krill_core::status::AgentState;
use krill_core::status::book::StatusEvent;
use krill_protocol::power::PowerMode;
use krill_protocol::size::SizePolicy;

use super::super::persistence::Saved;
use super::super::state::State;
use super::super::subscriptions::RuntimeEvent;
use super::super::terminals::{Record, RunRequest};
use super::super::{TermId, now_ms};
use super::{LEASE_MS, wanted};
use crate::platform::awake::SUPPORTED;

const ID: TermId = TermId(1);

fn state(mode: PowerMode) -> State {
    let request = RunRequest {
        argv: vec!["sh".into()],
        cwd: PathBuf::from("/"),
        env: Vec::new(),
        label: None,
        agent: None,
        cols: 80,
        rows: 24,
    };
    State::new(Saved {
        next_id: 2,
        generation: 1,
        terminals: BTreeMap::from([(ID, Record::new(&request, 0, None))]),
        default_size_policy: SizePolicy::DEFAULT,
        power_mode: mode,
    })
}

fn status(display: Option<AgentState>) -> RuntimeEvent {
    RuntimeEvent::Status(StatusEvent {
        term: ID.0,
        seq: 1,
        display,
    })
}

fn powers(sub: &super::super::EventSub) -> Vec<(PowerMode, bool)> {
    sub.try_iter()
        .filter_map(|event| match event {
            RuntimeEvent::Power { mode, active } => Some((mode, active)),
            _ => None,
        })
        .collect()
}

#[test]
fn mode_decides_whether_sleep_is_prevented() {
    assert!(wanted(PowerMode::On, 0));
    assert!(wanted(PowerMode::Agent, 1));
    assert!(!wanted(PowerMode::Agent, 0));
    assert!(!wanted(PowerMode::Off, 3));
}

#[test]
fn agent_mode_holds_while_working_and_releases_when_the_lease_expires() {
    let mut state = state(PowerMode::Agent);
    let sub = state.subscribe(None);
    state.notify(status(Some(AgentState::Working)));
    let status_now = state.power_status();
    assert_eq!(status_now.working, 1);
    assert_eq!(status_now.active, SUPPORTED);
    if SUPPORTED {
        assert_eq!(powers(&sub), vec![(PowerMode::Agent, true)]);
    }

    let later = now_ms() + LEASE_MS;
    assert_eq!(state.refresh_power(later), None);
    let expired = state.power_status();
    assert_eq!((expired.working, expired.active), (0, false));
    if SUPPORTED {
        assert_eq!(powers(&sub), vec![(PowerMode::Agent, false)]);
    }
}

#[test]
fn leaving_working_or_exiting_ends_the_lease() {
    let mut state = state(PowerMode::Off);
    state.notify(status(Some(AgentState::Working)));
    assert_eq!(state.power_status().working, 1);
    state.notify(status(Some(AgentState::Blocked)));
    assert_eq!(state.power_status().working, 0);

    state.notify(status(Some(AgentState::Working)));
    state.notify(RuntimeEvent::Exited(
        ID,
        ExitInfo {
            code: Some(0),
            signal: None,
        },
    ));
    assert_eq!(state.power_status().working, 0);
}

#[test]
fn off_mode_never_holds_and_needs_no_deadline() {
    let mut state = state(PowerMode::Off);
    state.notify(status(Some(AgentState::Working)));
    assert_eq!(state.refresh_power(now_ms()), None);
    assert!(!state.power_status().active);
}

#[test]
fn agent_mode_reports_the_earliest_lease_deadline() {
    let mut state = state(PowerMode::Agent);
    let before = now_ms();
    state.notify(status(Some(AgentState::Working)));
    let deadline = state.refresh_power(now_ms()).unwrap();
    assert!(deadline >= before + LEASE_MS);
    assert!(deadline <= now_ms() + LEASE_MS);
}
