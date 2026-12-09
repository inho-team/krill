use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Weak;
use std::time::{Duration, Instant};

use krill_core::status::AgentState;
use krill_protocol::agent::{AgentSession, Prompt, PromptAnswerParams};
use krill_protocol::api::AgentKind;

use crate::platform::Wake;

use super::state::{Shared, State};
use super::{EventSub, InputDisposition, Runtime, RuntimeError, RuntimeEvent, TermId};

const MAX_DEPTH: usize = 4;
const MAX_FILES: usize = 5000;
const PROMPT_DELAYS: &[Duration] = &[
    Duration::from_millis(300),
    Duration::from_secs(1),
    Duration::from_secs(3),
];
#[derive(Clone, Copy)]
pub(super) struct PromptRead {
    reported: Instant,
    delays: &'static [Duration],
}

impl PromptRead {
    pub(super) fn new() -> Self {
        Self {
            reported: Instant::now(),
            delays: PROMPT_DELAYS,
        }
    }

    pub(super) fn deadline(self) -> Instant {
        self.reported + self.delays.first().copied().unwrap_or_default()
    }

    fn retry(self) -> Option<Self> {
        let (_, delays) = self.delays.split_first()?;
        (!delays.is_empty()).then_some(Self { delays, ..self })
    }
}

struct PromptScreen {
    agent: AgentKind,
    position: PromptPosition,
    bytes: Vec<u8>,
}

#[derive(Clone, Copy, Eq, PartialEq)]
struct PromptPosition {
    offset: u64,
    cols: u16,
    rows: u16,
}

impl PromptScreen {
    fn read(&self) -> Option<Prompt> {
        let screen =
            krill_core::screen::replay(&self.bytes, self.position.rows, self.position.cols, 30)?;
        krill_core::prompt::read(self.agent, &screen.lines.join("\n"))
    }
}

impl Runtime {
    pub(crate) fn agent_and_subscribe(
        &self,
        id: TermId,
        wake: Weak<Wake>,
    ) -> Result<(Option<AgentSession>, EventSub), RuntimeError> {
        let mut state = self.shared.lock();
        let term = state
            .saved
            .terminals
            .get(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        let session = term.session.clone();
        Ok((session, state.subscribe(Some(wake))))
    }

    pub(crate) fn answer_prompt(&self, params: &PromptAnswerParams) -> Result<bool, RuntimeError> {
        if !(1..=9).contains(&params.index) {
            return Ok(false);
        }
        let _link = self.link_for(TermId(params.id))?;
        let Some(position) = self.prepare_prompt_answer(params) else {
            return Ok(false);
        };
        self.write_prompt_answer(params, position)
    }

    fn prepare_prompt_answer(&self, params: &PromptAnswerParams) -> Option<PromptPosition> {
        let id = TermId(params.id);
        let screen = {
            let state = self.shared.lock();
            if !state.has_prompt(id, &params.expect) {
                return None;
            }
            state.prompt_screen(id)?
        };
        let prompt = screen.read()?;
        (prompt.fingerprint == params.expect
            && prompt
                .options
                .iter()
                .any(|option| option.index == params.index))
        .then_some(screen.position)
    }

    fn write_prompt_answer(
        &self,
        params: &PromptAnswerParams,
        position: PromptPosition,
    ) -> Result<bool, RuntimeError> {
        let id = TermId(params.id);
        let key = b'0' + params.index;
        self.ordered_input(
            id,
            &[key],
            true,
            |state| {
                let matches = state.has_prompt(id, &params.expect)
                    && state.prompt_position(id) == Some(position);
                if matches {
                    InputDisposition::Written
                } else {
                    InputDisposition::Deferred
                }
            },
            |state| {
                let _deadline = state.prompt_due.remove(&id);
                state.set_prompt(id, None);
            },
        )
        .map(|disposition| disposition == InputDisposition::Written)
    }
}

impl Shared {
    pub(super) fn persist_status(&self, state: &State) {
        self.saver.dirty();
        // The controls thread also times out working leases.
        if !state.prompt_due.is_empty() || state.power.has_leases() {
            self.controls_changed.notify_one();
        }
    }

    pub(super) fn refresh_prompt(&self, id: TermId, deadline: Instant) {
        let screen = self.lock().prompt_screen(id);
        let prompt = screen.and_then(|screen| screen.read());
        let mut state = self.lock();
        let Some(read) = state
            .prompt_due
            .get(&id)
            .copied()
            .filter(|read| read.deadline() == deadline)
        else {
            return;
        };
        if prompt.is_none()
            && let Some(retry) = read.retry()
        {
            let _previous = state.prompt_due.insert(id, retry);
        } else {
            let _removed = state.prompt_due.remove(&id);
        }
        state.set_prompt(id, prompt);
    }
}

impl State {
    fn has_prompt(&self, id: TermId, fingerprint: &str) -> bool {
        self.saved
            .terminals
            .get(&id)
            .and_then(|term| term.prompt.as_ref())
            .is_some_and(|prompt| prompt.fingerprint == fingerprint)
    }

    pub(super) fn prompt_status(&mut self, id: TermId, display: Option<AgentState>) {
        if display == Some(AgentState::Blocked) {
            let _previous = self.prompt_due.insert(id, PromptRead::new());
        } else {
            let _previous = self.prompt_due.remove(&id);
            self.set_prompt(id, None);
        }
    }

    fn set_prompt(&mut self, id: TermId, prompt: Option<Prompt>) {
        if let Some(term) = self.saved.terminals.get_mut(&id)
            && term.prompt != prompt
        {
            term.prompt = prompt;
            self.notify(RuntimeEvent::Agent { id });
        }
    }

    fn prompt_screen(&self, id: TermId) -> Option<PromptScreen> {
        let status = self.book.get(id.0)?;
        if status.display != Some(AgentState::Blocked) {
            return None;
        }
        let term = self.saved.terminals.get(&id)?;
        let agent = term
            .session
            .as_ref()
            .map(|session| session.agent)
            .or(term.agent)
            .or(match status.app.as_deref() {
                Some("claude-code" | "claude") => Some(AgentKind::Claude),
                Some("codex") => Some(AgentKind::Codex),
                _ => None,
            })?;
        let bytes = self.output.get(&id)?.snapshot().bytes;
        Some(PromptScreen {
            agent,
            position: self.prompt_position(id)?,
            bytes,
        })
    }

    fn prompt_position(&self, id: TermId) -> Option<PromptPosition> {
        let term = self.saved.terminals.get(&id)?;
        Some(PromptPosition {
            offset: self.output.get(&id)?.end_offset()?,
            cols: term.cols,
            rows: term.rows,
        })
    }
}

impl Runtime {
    pub(crate) fn report_session(
        &self,
        id: TermId,
        mut session: AgentSession,
    ) -> Result<(), RuntimeError> {
        if session.agent == AgentKind::Codex && session.transcript.is_none() {
            if let Some(previous) = self.terminal(id)?.session
                && previous.agent == session.agent
                && previous.session_id == session.session_id
                && previous.codex_home == session.codex_home
                && previous.transcript.is_some()
                && valid_agent_transcript(&previous)
            {
                return Ok(());
            }
            session.transcript = resolve_codex(&session);
        }
        let mut state = self.shared.lock();
        let term = state
            .saved
            .terminals
            .get_mut(&id)
            .ok_or(RuntimeError::UnknownTerminal(id))?;
        if term.session.as_ref() != Some(&session) {
            term.session = Some(session);
            self.shared.saver.dirty();
            state.notify(RuntimeEvent::Agent { id });
        }
        Ok(())
    }
}

fn resolve_codex(session: &AgentSession) -> Option<String> {
    let home = Path::new(session.codex_home.as_ref()?);
    let _validated = codex_sessions(home)?;
    let mut remaining = MAX_FILES;
    find_rollout(
        &home.join("sessions"),
        &session.session_id,
        1,
        &mut remaining,
    )
}

pub(crate) fn valid_agent_transcript(session: &AgentSession) -> bool {
    let Some(path) = session.transcript.as_deref().map(Path::new) else {
        return true;
    };
    if path.extension().is_none_or(|ext| ext != "jsonl")
        || !path.symlink_metadata().is_ok_and(|meta| meta.is_file())
    {
        return false;
    }
    if session.agent == AgentKind::Claude {
        return true;
    }
    let Some(sessions) = session
        .codex_home
        .as_deref()
        .and_then(|home| codex_sessions(Path::new(home)))
    else {
        return false;
    };
    path.canonicalize()
        .is_ok_and(|actual| actual.starts_with(sessions))
}

fn codex_sessions(home: &Path) -> Option<PathBuf> {
    let home = home.canonicalize().ok()?;
    let sessions = home.join("sessions").canonicalize().ok()?;
    (sessions.is_dir() && sessions.starts_with(&home) && sessions != home).then_some(sessions)
}

fn find_rollout(folder: &Path, id: &str, depth: usize, remaining: &mut usize) -> Option<String> {
    let entries = fs::read_dir(folder).ok()?;
    let mut directories = Vec::new();
    for entry in entries.take(*remaining).flatten() {
        *remaining -= 1;
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() && depth < MAX_DEPTH {
            directories.push(path);
        } else if kind.is_file()
            && rollout_name(&path, id)
            && let Some(path) = path.to_str().filter(|path| path.len() <= 1024)
        {
            return Some(path.to_owned());
        }
    }
    directories.sort_unstable_by(|a, b| b.cmp(a));
    directories
        .iter()
        .find_map(|path| find_rollout(path, id, depth + 1, remaining))
}

fn rollout_name(path: &Path, id: &str) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("rollout-"))
        .and_then(|name| name.strip_suffix(".jsonl"))
        .is_some_and(|name| name.contains(id))
}

#[cfg(all(test, unix))]
mod tests {
    use std::fs;
    use std::sync::Arc;

    use krill_protocol::agent::PromptAnswerParams;
    use krill_protocol::api::AgentKind;

    use crate::paths::SessionPaths;
    use crate::runtime::connection::Link;
    use crate::runtime::terminals::{Output, Record};
    use crate::runtime::{RunRequest, Runtime, TermId};

    #[test]
    fn answer_rejects_output_advance_after_fingerprint_check() {
        let dir =
            std::env::temp_dir().join(format!("krill-prompt-position-{}", std::process::id()));
        let runtime =
            Runtime::start(SessionPaths::at(dir.clone(), "prompt"), "test".into()).unwrap();
        let socket = dir.join("holder.sock");
        let (link, _peer) = Link::test_pair(socket.clone()).unwrap();
        let id = TermId(1);
        let text = b"Do you want to proceed?\r\n  1. Yes\r\n  2. No\r\n";
        let request = RunRequest {
            argv: Vec::new(),
            cwd: dir.clone(),
            env: Vec::new(),
            label: None,
            agent: Some(AgentKind::Claude),
            cols: 80,
            rows: 24,
        };
        let expect = {
            let mut state = runtime.shared.lock();
            let mut record = Record::new(&request, 0, None);
            record.holder_socket = Some(socket.clone());
            let _old = state.saved.terminals.insert(id, record);
            let _old = state.links.insert(socket.clone(), Arc::clone(&link));
            state.started(id, 1);
            state
                .output
                .entry(id)
                .or_insert_with(|| Output::new(0))
                .append(id, 0, text, false);
            drop(state);
            runtime.report_status(id, b"state=blocked").unwrap();
            let mut state = runtime.shared.lock();
            let _due = state.prompt_due.remove(&id);
            let prompt = state.prompt_screen(id).unwrap().read().unwrap();
            let expect = prompt.fingerprint.clone();
            state.set_prompt(id, Some(prompt));
            expect
        };
        let params = PromptAnswerParams {
            id: id.0,
            index: 2,
            expect,
        };
        let position = runtime.prepare_prompt_answer(&params).unwrap();
        {
            let mut state = runtime.shared.lock();
            state
                .output
                .get_mut(&id)
                .unwrap()
                .append(id, text.len() as u64, b"\x1b[0m", false);
            assert_eq!(
                state.prompt_screen(id).unwrap().read().unwrap().fingerprint,
                params.expect
            );
        }
        assert!(!runtime.write_prompt_answer(&params, position).unwrap());
        let _link = runtime.shared.lock().links.remove(&socket);
        runtime.shutdown();
        fs::remove_dir_all(dir).unwrap();
    }
}
