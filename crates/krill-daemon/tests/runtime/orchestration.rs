use std::collections::BTreeMap;
use std::fs;
use std::io;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use krill_core::orch::preamble::pointer_text;
use krill_core::status::AgentState;
use krill_daemon::orch::{Mailbox, MailboxState, WakeEngine};
use krill_daemon::runtime::{Runtime, TermId};
use krill_protocol::api::AgentKind;

use super::{Fixture, until};

#[derive(Default)]
struct MemoryMailbox {
    terminals: Mutex<BTreeMap<TermId, BTreeMap<u64, bool>>>,
    sequence: AtomicU64,
    attempts: AtomicU64,
    fail_next_mark: AtomicBool,
}

impl MemoryMailbox {
    fn add(&self, id: TermId) {
        let sequence = self.sequence.fetch_add(1, Ordering::Relaxed) + 1;
        let _previous = self
            .terminals
            .lock()
            .unwrap()
            .entry(id)
            .or_default()
            .insert(sequence, false);
    }

    fn read_all(&self, id: TermId) {
        let _previous = self.terminals.lock().unwrap().remove(&id);
    }
}

impl Mailbox for MemoryMailbox {
    fn state(&self, id: TermId) -> io::Result<MailboxState> {
        let _previous = self.attempts.fetch_add(1, Ordering::Relaxed);
        let terminals = self
            .terminals
            .lock()
            .map_err(|_| io::Error::other("mailbox poisoned"))?;
        Ok(terminals
            .get(&id)
            .map_or_else(MailboxState::default, |messages| MailboxState {
                unread: u64::try_from(messages.len()).unwrap(),
                pointer_outstanding: messages.values().any(|delivered| *delivered),
                through: messages.keys().next_back().copied().unwrap_or_default(),
            }))
    }

    fn mark_pointer_delivered(&self, id: TermId, through: u64) -> io::Result<()> {
        if self.fail_next_mark.swap(false, Ordering::Relaxed) {
            return Err(io::Error::other("injected mailbox write failure"));
        }
        let mut terminals = self
            .terminals
            .lock()
            .map_err(|_| io::Error::other("mailbox poisoned"))?;
        if let Some(mail) = terminals.get_mut(&id) {
            for (_, delivered) in mail.range_mut(..=through) {
                *delivered = true;
            }
        }
        Ok(())
    }
}

struct AgentFixture {
    runtime: Arc<Runtime>,
    input: PathBuf,
    idle: PathBuf,
    id: TermId,
    fixture: Fixture,
}

impl AgentFixture {
    fn new(status: AgentState) -> Self {
        let fixture = Fixture::new();
        let runtime = Arc::new(fixture.start("wake-test"));
        let input = fixture.home.join("agent-input");
        let idle = fixture.home.join("idle");
        let mut request = fixture.request(
            r#"stty raw -echo
: > "$AGENT_INPUT"
printf '\033]7501;state=%s\007' "$INITIAL_STATUS"
while [ ! -f "$AGENT_IDLE" ]; do sleep 0.01; done
printf '\033]7501;state=idle\007'
exec cat > "$AGENT_INPUT""#,
        );
        request.agent = Some(AgentKind::Claude);
        request.env.extend([
            ("AGENT_INPUT".into(), input.to_str().unwrap().into()),
            ("AGENT_IDLE".into(), idle.to_str().unwrap().into()),
            (
                "INITIAL_STATUS".into(),
                match status {
                    AgentState::Blocked => "blocked",
                    _ => "working",
                }
                .into(),
            ),
        ]);
        let id = runtime.spawn(request).unwrap();
        until(|| runtime.list().first().and_then(|term| term.status) == Some(status));
        Self {
            runtime,
            input,
            idle,
            id,
            fixture,
        }
    }

    fn engine(&self) -> (Arc<MemoryMailbox>, WakeEngine) {
        let mailbox = Arc::new(MemoryMailbox::default());
        let engine = WakeEngine::new(&self.runtime, Arc::clone(&mailbox) as Arc<dyn Mailbox>);
        (mailbox, engine)
    }

    fn idle(&self) {
        fs::write(&self.idle, "").unwrap();
    }

    fn contents(&self) -> Vec<u8> {
        fs::read(&self.input).unwrap()
    }

    fn pointer(&self, count: u64) -> Vec<u8> {
        format!("{}\r", pointer_text(self.id.0, count)).into_bytes()
    }
}

#[test]
fn pointer_held_while_blocked() {
    let agent = AgentFixture::new(AgentState::Blocked);
    let (mail, engine) = agent.engine();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    thread::sleep(Duration::from_millis(150));
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);
    assert!(agent.contents().is_empty());
}

#[test]
fn pointer_delivered_when_idle_after_hold() {
    let agent = AgentFixture::new(AgentState::Blocked);
    let (mail, engine) = agent.engine();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    thread::sleep(Duration::from_millis(150));
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);
    let started = Instant::now();
    agent.idle();
    let expected = agent.pointer(1);
    until(|| agent.contents() == expected);
    assert!(
        started.elapsed() < Duration::from_secs(2),
        "status change did not wake the worker before the retry"
    );
}

#[test]
fn pointer_not_duplicated() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    let expected = agent.pointer(1);
    until(|| agent.contents() == expected);
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    thread::sleep(Duration::from_millis(650));
    assert_eq!(agent.contents(), expected);
    assert_eq!(mail.state(agent.id).unwrap().unread, 2);
    mail.read_all(agent.id);
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    until(|| agent.contents().len() == expected.len() * 2);
}

#[test]
fn failed_receipt_is_retried_without_duplicating_pointer() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    mail.add(agent.id);
    mail.fail_next_mark.store(true, Ordering::Relaxed);
    engine.notify(agent.id).unwrap();
    let expected = agent.pointer(1);
    until(|| agent.contents() == expected);
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);
    engine.notify(agent.id).unwrap();
    until(|| mail.state(agent.id).unwrap().pointer_outstanding);
    assert_eq!(agent.contents(), expected);
}

#[test]
fn waiter_suppresses_pointer() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    let waiter = engine.register_waiter(agent.id);
    thread::scope(|scope| {
        let _sender = scope.spawn(|| {
            thread::sleep(Duration::from_millis(100));
            mail.add(agent.id);
            engine.notify(agent.id).unwrap();
        });
        assert!(waiter.wait(Duration::from_secs(2)).unwrap());
    });
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);
    mail.read_all(agent.id);
    drop(waiter);
    thread::sleep(Duration::from_millis(650));
    assert!(agent.contents().is_empty());
}

#[test]
fn pointer_held_after_human_input() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    until(|| agent.runtime.list().first().and_then(|term| term.status) == Some(AgentState::Idle));
    agent.runtime.input_human(agent.id, b"h").unwrap();
    let last_input = agent.runtime.last_human_input(agent.id).unwrap();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    thread::sleep(Duration::from_millis(400));
    assert_eq!(agent.contents(), b"h");
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);
    let mut expected = vec![b'h'];
    expected.extend(agent.pointer(1));
    until(|| agent.contents() == expected);
    assert_eq!(agent.runtime.last_human_input(agent.id), Some(last_input));
}

#[test]
fn launched_agent_kind_survives_restart() {
    let fixture = Fixture::new();
    let runtime = fixture.start("agent-kind");
    let mut request = fixture.request("exec /bin/cat");
    request.agent = Some(AgentKind::Codex);
    let id = runtime.spawn(request).unwrap();
    runtime.shutdown();
    let runtime = fixture.start("agent-kind");
    let terms = runtime.list();
    assert!(
        terms
            .iter()
            .any(|term| term.id == id && term.agent == Some(AgentKind::Codex))
    );
}

#[test]
fn pointer_enter_waits_for_idle_and_marks_after_submission() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    let text = pointer_text(agent.id.0, 1).into_bytes();
    until(|| agent.contents() == text);
    agent
        .runtime
        .report_status(agent.id, b"state=blocked")
        .unwrap();
    thread::sleep(Duration::from_millis(650));
    assert_eq!(agent.contents(), text);
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);

    agent
        .runtime
        .report_status(agent.id, b"state=idle")
        .unwrap();
    until(|| agent.contents() == agent.pointer(1));
    until(|| mail.state(agent.id).unwrap().pointer_outstanding);
}

#[test]
fn pointer_enter_waits_for_check_waiter_to_leave() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    let text = pointer_text(agent.id.0, 1).into_bytes();
    until(|| agent.contents() == text);
    let waiter = engine.register_waiter(agent.id);
    assert!(waiter.wait(Duration::ZERO).unwrap());
    thread::sleep(Duration::from_millis(650));
    assert_eq!(agent.contents(), text);
    assert!(!mail.state(agent.id).unwrap().pointer_outstanding);

    drop(waiter);
    until(|| agent.contents() == agent.pointer(1));
    until(|| mail.state(agent.id).unwrap().pointer_outstanding);
}

#[test]
fn exited_and_nonagent_terminals_stop_retrying_unread_mail() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    let mut exiting = agent.fixture.request("exit 0");
    exiting.agent = Some(AgentKind::Claude);
    let exited = agent.runtime.spawn(exiting).unwrap();
    let nonagent = agent
        .runtime
        .spawn(agent.fixture.request("exec /bin/cat"))
        .unwrap();
    until(|| {
        agent.runtime.list().iter().any(|term| {
            term.id == exited && matches!(term.state, krill_daemon::runtime::TermState::Exited(_))
        })
    });
    for id in [exited, nonagent] {
        mail.add(id);
        engine.notify(id).unwrap();
    }
    until(|| mail.attempts.load(Ordering::Relaxed) == 2);
    thread::sleep(Duration::from_millis(2150));
    assert_eq!(mail.attempts.load(Ordering::Relaxed), 2);
    for id in [exited, nonagent] {
        assert!(!mail.state(id).unwrap().pointer_outstanding);
        assert_eq!(mail.state(id).unwrap().unread, 1);
    }
}

#[test]
fn exit_between_pointer_text_and_enter_leaves_mail_unread() {
    let agent = AgentFixture::new(AgentState::Working);
    let (mail, engine) = agent.engine();
    agent.idle();
    mail.add(agent.id);
    engine.notify(agent.id).unwrap();
    let text = pointer_text(agent.id.0, 1).into_bytes();
    until(|| agent.contents() == text);
    agent.runtime.signal(agent.id, 15).unwrap();
    until(|| {
        agent.runtime.list().iter().any(|term| {
            term.id == agent.id && matches!(term.state, krill_daemon::runtime::TermState::Exited(_))
        })
    });
    thread::sleep(Duration::from_millis(650));
    assert_eq!(agent.contents(), text);
    let state = mail.state(agent.id).unwrap();
    assert_eq!(state.unread, 1);
    assert!(!state.pointer_outstanding);
}
