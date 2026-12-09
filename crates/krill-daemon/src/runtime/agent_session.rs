use std::fs;
use std::path::Path;

use krill_protocol::agent::AgentSession;
use krill_protocol::api::AgentKind;

use super::{Runtime, RuntimeError, RuntimeEvent, TermId};

const MAX_DEPTH: usize = 4;
const MAX_FILES: usize = 5000;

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
    let mut remaining = MAX_FILES;
    find_rollout(
        &home.join("sessions"),
        &session.session_id,
        1,
        &mut remaining,
    )
}

fn find_rollout(folder: &Path, id: &str, depth: usize, remaining: &mut usize) -> Option<String> {
    let entries = fs::read_dir(folder).ok()?;
    for entry in entries.flatten() {
        if *remaining == 0 {
            return None;
        }
        *remaining -= 1;
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir()
            && depth < MAX_DEPTH
            && let Some(found) = find_rollout(&path, id, depth + 1, remaining)
        {
            return Some(found);
        }
        if kind.is_file() && rollout_name(&path, id) {
            return path
                .to_str()
                .filter(|path| path.len() <= 1024)
                .map(str::to_owned);
        }
    }
    None
}

fn rollout_name(path: &Path, id: &str) -> bool {
    path.file_name()
        .and_then(|name| name.to_str())
        .and_then(|name| name.strip_prefix("rollout-"))
        .and_then(|name| name.strip_suffix(".jsonl"))
        .is_some_and(|name| name.contains(id))
}
