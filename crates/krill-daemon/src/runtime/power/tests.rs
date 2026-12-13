use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use krill_core::platform::ExitInfo;
use krill_core::status::AgentState;
use krill_protocol::paths::SessionPaths;
use krill_protocol::power::PowerMode;
use krill_protocol::size::SizePolicy;

use super::super::TermId;
use super::super::persistence::Saved;
use super::super::state::{ReportSource, Shared, State};
use super::super::subscriptions::RuntimeEvent;
use super::super::terminals::{Record, RunRequest};
use super::{LEASE, wanted};
use crate::platform::awake::fake::{ALIVE, FAIL_START};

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
    assert!(state.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    let status_now = state.power_status();
    assert_eq!(status_now.working, 1);
    assert!(status_now.active);
    assert!(matches!(
        sub.try_recv().unwrap(),
        RuntimeEvent::Status(status) if status.display == Some(AgentState::Working)
    ));
    assert_eq!(powers(&sub), vec![(PowerMode::Agent, true)]);

    let later = Instant::now() + LEASE;
    assert_eq!(state.refresh_power(later), None);
    let expired = state.power_status();
    assert_eq!((expired.working, expired.active), (0, false));
    assert_eq!(powers(&sub), vec![(PowerMode::Agent, false)]);
}

#[test]
fn leaving_working_or_exiting_ends_the_lease() {
    let mut state = state(PowerMode::Agent);
    assert!(state.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    assert_eq!(state.power_status().working, 1);
    assert!(state.report(ID, b"state=blocked".to_vec(), ReportSource::Replay));
    assert_eq!(state.power_status().working, 0);

    assert!(state.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    let sub = state.subscribe(None);
    assert!(state.exit(
        ID,
        ExitInfo {
            code: Some(0),
            signal: None,
        },
    ));
    assert_eq!(state.power_status().working, 0);
    let events: Vec<_> = sub.try_iter().collect();
    assert!(matches!(
        events.as_slice(),
        [
            RuntimeEvent::Status(status),
            RuntimeEvent::Power {
                mode: PowerMode::Agent,
                active: false
            },
            RuntimeEvent::Exited(ID, _)
        ] if status.display.is_none()
    ));
}

#[test]
fn off_mode_never_holds_and_needs_no_deadline() {
    let mut state = state(PowerMode::Off);
    assert!(state.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    assert_eq!(state.refresh_power(Instant::now()), None);
    assert!(!state.power_status().active);
}

#[test]
fn agent_mode_suspends_retries_without_resetting_the_backoff() {
    let mut state = state(PowerMode::Agent);
    FAIL_START.set(true);
    assert!(state.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    let retry = state.power.retry_at.unwrap();
    let now = retry.checked_sub(Duration::from_secs(5)).unwrap();
    let expires = now + Duration::from_secs(1);
    let _previous = state.power.working.insert(ID, expires);
    assert_eq!(state.refresh_power(now), Some(expires));
    FAIL_START.set(false);
    assert_eq!(state.refresh_power(expires), None);
    assert!(!state.power_status().active);

    let _previous = state.power.working.insert(ID, expires + LEASE);
    assert_eq!(state.refresh_power(expires), Some(retry));
    assert!(!state.power_status().active);
    let _next = state.refresh_power(retry);
    assert!(state.power_status().active);
}

#[test]
fn repeated_live_working_reports_extend_the_lease_without_a_display_event() {
    let mut state = state(PowerMode::Agent);
    let sub = state.subscribe(None);
    assert!(state.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    assert!(
        sub.try_iter()
            .any(|event| matches!(event, RuntimeEvent::Status(_)))
    );

    for source in [ReportSource::Holder, ReportSource::Rpc, ReportSource::Rpc] {
        let before = Instant::now();
        let _previous = state.power.working.insert(ID, before);
        assert!(state.report(ID, b"state=working".to_vec(), source));
        assert!(
            !sub.try_iter()
                .any(|event| matches!(event, RuntimeEvent::Status(_)))
        );
        assert!(
            state
                .power
                .working
                .get(&ID)
                .is_some_and(|&deadline| deadline >= before + LEASE)
        );
    }
}

#[test]
fn restored_working_display_does_not_create_a_lease() {
    let mut prior = state(PowerMode::Off);
    assert!(prior.report(ID, b"state=working".to_vec(), ReportSource::Holder));
    prior.saved.power_mode = PowerMode::Agent;

    let mut resumed = State::new(prior.saved);
    assert_eq!(
        resumed.book.get(ID.0).unwrap().display,
        Some(AgentState::Working)
    );
    assert_eq!(resumed.power_status().working, 0);
    assert!(!resumed.power_status().active);
    assert!(!resumed.report(ID, b"state=working".to_vec(), ReportSource::Replay));
    assert!(resumed.report(
        ID,
        b"state=working:app=agent".to_vec(),
        ReportSource::Replay
    ));
    assert_eq!(resumed.power_status().working, 0);
    assert!(resumed.report(
        ID,
        b"state=working:app=agent".to_vec(),
        ReportSource::Holder
    ));
    assert_eq!(resumed.power_status().working, 1);
    assert!(resumed.power_status().active);
}

#[test]
fn retries_failed_start_without_a_mode_change() {
    let mut state = state(PowerMode::Off);
    state.saved.power_mode = PowerMode::On;
    FAIL_START.set(true);
    let start = Instant::now();
    let retry = start + Duration::from_secs(5);
    assert_eq!(state.refresh_power(start), Some(retry));
    assert!(state.power_status().error.is_some());

    FAIL_START.set(false);
    assert_eq!(
        state.refresh_power(start + Duration::from_millis(4_999)),
        Some(retry)
    );
    assert!(!state.power_status().active);
    let _deadline = state.refresh_power(retry);
    assert!(state.power_status().active);
    assert!(state.power_status().error.is_none());
}

#[test]
fn controls_timer_retries_without_another_report_or_rpc() {
    let saved = Saved {
        power_mode: PowerMode::On,
        ..Saved::default()
    };
    FAIL_START.set(true);
    let paths = SessionPaths::at(std::env::temp_dir(), "power-unit");
    let shared = Arc::new(Shared::new(paths, "test".into(), saved));
    FAIL_START.set(false);
    let sub = {
        let mut state = shared.lock();
        assert!(!state.power_status().active);
        state.power.retry_at = Some(Instant::now() + Duration::from_millis(100));
        state.subscribe(None)
    };

    let controls = super::super::controls::start(&shared).unwrap();
    let event = sub.recv_timeout(Duration::from_secs(5));
    shared.cancel_waits();
    controls.join().unwrap();
    assert_eq!(
        event.unwrap(),
        RuntimeEvent::Power {
            mode: PowerMode::On,
            active: true,
        }
    );
}

#[test]
fn retry_backoff_is_bounded_and_resets_after_a_healthy_hold() {
    let mut state = state(PowerMode::Off);
    state.saved.power_mode = PowerMode::On;
    FAIL_START.set(true);
    let mut now = Instant::now();
    for secs in [5, 10, 20, 40, 80, 160, 300, 300] {
        let delay = Duration::from_secs(secs);
        assert_eq!(state.refresh_power(now), Some(now + delay));
        now += delay;
    }

    FAIL_START.set(false);
    let _deadline = state.refresh_power(now);
    assert!(state.power_status().active);
    ALIVE.set(false);
    now += Duration::from_secs(1);
    let max_delay = Duration::from_mins(5);
    assert_eq!(state.refresh_power(now), Some(now + max_delay));
    now += max_delay;
    let _deadline = state.refresh_power(now);
    assert!(state.power_status().active);

    now += Duration::from_secs(30);
    let _deadline = state.refresh_power(now);
    ALIVE.set(false);
    now += Duration::from_secs(1);
    assert_eq!(state.refresh_power(now), Some(now + Duration::from_secs(5)));
    assert!(!state.power_status().active);
}
