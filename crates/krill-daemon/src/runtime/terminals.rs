// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/terminals.rs, Apache-2.0.

use std::num::NonZeroI64;
use std::path::{Path, PathBuf};
use std::sync::Weak;
use std::time::Instant;

use krill_core::platform::ExitInfo;
use krill_core::status::AgentState;
use krill_core::tail::{TAIL_BYTES, Tail, TailSlice};
use krill_protocol::agent::{AgentSession, Prompt};
use krill_protocol::api::AgentKind;
use krill_protocol::holder::{HeldTerm, SpawnReq};
use krill_protocol::size::{SizePolicy, TermSize};
use serde::{Deserialize, Serialize};

use crate::platform::Wake;

use super::subscriptions::{OutputSender, OutputSub};

/// A session-wide terminal identifier that survives core replacement.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
pub struct TermId(pub u32);

/// Arguments and initial geometry for one terminal program.
#[derive(Debug)]
pub struct RunRequest {
    /// Executable followed by its arguments.
    pub argv: Vec<String>,
    /// Working directory for the new program.
    pub cwd: PathBuf,
    /// Environment variables for the new program.
    pub env: Vec<(String, String)>,
    /// Optional user-facing name.
    pub label: Option<String>,
    /// Agent selected by the launcher, when known.
    pub agent: Option<AgentKind>,
    /// Initial width in columns.
    pub cols: u16,
    /// Initial height in rows.
    pub rows: u16,
}

pub(crate) const JOB_RUN_ENV: &str = "KRILL_JOB_RUN_ID";

impl RunRequest {
    pub(super) fn job_run(&self) -> Option<NonZeroI64> {
        if self.agent.is_none()
            || !self
                .label
                .as_deref()
                .is_some_and(|label| label.starts_with("job:"))
            || self
                .env
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("KRILL_TERMINAL_ID"))
        {
            return None;
        }
        self.env
            .iter()
            .rev()
            .find(|(name, _)| name == JOB_RUN_ENV)
            .and_then(|(_, value)| value.parse().ok())
    }

    pub(super) fn for_holder(mut self, id: TermId) -> SpawnReq {
        crate::platform::fill_child_base_env(&mut self.env);
        SpawnReq {
            term: id.0,
            argv: self.argv,
            cwd: self.cwd,
            env: self.env,
            cols: self.cols,
            rows: self.rows,
        }
    }
}

/// Lifecycle of a terminal known to the core.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum TermState {
    /// A program has been requested and its PID is unconfirmed.
    Starting,
    /// The holder started the program.
    Running,
    /// The holder is temporarily disconnected or could not be adopted.
    Unreachable,
    /// The program terminated or its holder was lost.
    Exited(ExitInfo),
}

/// Terminal information at the time of a registry query.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct TermInfo {
    /// Stable identifier within the session.
    pub id: TermId,
    /// Program PID, or zero before it is known.
    pub pid: u32,
    /// User-facing name, when supplied.
    pub label: Option<String>,
    /// Agent selected by the launcher, when known.
    pub agent: Option<AgentKind>,
    /// Current agent session reported by the hook.
    pub session: Option<AgentSession>,
    /// Dialog waiting for a response, if recognized.
    pub prompt: Option<Prompt>,
    /// Initial working directory, if known.
    pub cwd: Option<PathBuf>,
    /// Innermost managed worktree when the terminal was started.
    pub worktree: Option<i64>,
    /// Width in columns.
    pub cols: u16,
    /// Height in rows.
    pub rows: u16,
    /// Which client decides the size.
    pub size: TermSize,
    /// Terminal lifecycle.
    pub state: TermState,
    /// Current agent status, if one is visible.
    pub status: Option<AgentState>,
    /// Latest root status report sequence, or zero before a report.
    pub status_seq: u64,
    /// Most recent holder PID, or zero before it is known.
    pub holder_pid: u32,
    /// Most recent holder build ID.
    pub holder_build: String,
}

/// Snapshot of a holder connected to the core.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct HolderInfo {
    /// Operating system process ID of the holder.
    pub pid: u32,
    /// Build identifier advertised by the holder.
    pub build_id: String,
    /// Whether the holder refuses new terminals.
    pub draining: bool,
    /// Number of terminals assigned to this holder.
    pub terms: u32,
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct Record {
    pub(super) label: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) agent: Option<AgentKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) session: Option<AgentSession>,
    #[serde(skip)]
    pub(super) prompt: Option<Prompt>,
    pub(super) argv: Vec<String>,
    #[serde(default)]
    pub(super) cwd: PathBuf,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) worktree: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) job_run: Option<NonZeroI64>,
    pub(super) created_ms: u64,
    pub(super) cols: u16,
    pub(super) rows: u16,
    pub(super) pid: u32,
    pub(super) holder_pid: u32,
    pub(super) holder_build: String,
    pub(super) holder_socket: Option<PathBuf>,
    pub(super) exited: Option<SavedExit>,
    pub(super) report: Option<Vec<u8>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) rpc_status: Option<RpcStatus>,
    #[serde(default)]
    pub(super) status_seq: u64,
    #[serde(default)]
    pub(super) seen_seq: u64,
    #[serde(skip)]
    pub(super) last_human_input: Option<Instant>,
    #[serde(default)]
    pub(super) size: TermSize,
    /// Size requested by desktop viewers while a phone size is in effect.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) desktop_size: Option<(u16, u16)>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) size_policy: Option<SizePolicy>,
}

impl Record {
    pub(super) fn new(req: &RunRequest, created_ms: u64, worktree: Option<i64>) -> Self {
        Self {
            label: req.label.clone(),
            agent: req.agent,
            session: None,
            prompt: None,
            argv: req.argv.clone(),
            cwd: req.cwd.clone(),
            worktree,
            job_run: req.job_run(),
            created_ms,
            cols: req.cols,
            rows: req.rows,
            pid: 0,
            holder_pid: 0,
            holder_build: String::new(),
            holder_socket: None,
            exited: None,
            report: None,
            rpc_status: None,
            status_seq: 0,
            seen_seq: 0,
            last_human_input: None,
            size: TermSize::default(),
            desktop_size: None,
            size_policy: None,
        }
    }

    pub(super) fn adopted(term: &HeldTerm) -> Self {
        Self::new(
            &RunRequest {
                argv: Vec::new(),
                cwd: PathBuf::new(),
                env: Vec::new(),
                label: None,
                agent: None,
                cols: term.cols,
                rows: term.rows,
            },
            super::now_ms(),
            None,
        )
    }

    pub(super) fn on_holder(&self, socket: &Path) -> bool {
        self.holder_socket.as_deref() == Some(socket)
    }

    pub(super) fn info(&self, id: TermId, status: Option<AgentState>) -> TermInfo {
        TermInfo {
            id,
            pid: self.pid,
            label: self.label.clone(),
            agent: self.agent,
            session: self.session.clone(),
            prompt: self.prompt.clone(),
            cwd: (!self.cwd.as_os_str().is_empty()).then(|| self.cwd.clone()),
            worktree: self.worktree,
            cols: self.cols,
            rows: self.rows,
            size: self.size,
            state: match self.exited {
                Some(exit) => TermState::Exited(exit.into()),
                None if self.pid > 0 => TermState::Running,
                None => TermState::Starting,
            },
            status,
            status_seq: self.status_seq,
            holder_pid: self.holder_pid,
            holder_build: self.holder_build.clone(),
        }
    }
}

#[derive(Clone, Deserialize, Serialize)]
pub(super) struct RpcStatus {
    // Retained by the holder until its next report. An unchanged replay is older than the RPC.
    pub(super) holder_report: Option<Vec<u8>>,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
pub(super) struct SavedExit {
    code: Option<i32>,
    signal: Option<i32>,
}

impl From<ExitInfo> for SavedExit {
    fn from(exit: ExitInfo) -> Self {
        Self {
            code: exit.code,
            signal: exit.signal,
        }
    }
}

impl From<SavedExit> for ExitInfo {
    fn from(exit: SavedExit) -> Self {
        Self {
            code: exit.code,
            signal: exit.signal,
        }
    }
}

pub(super) struct Output {
    base: u64,
    tail: Tail,
    subscribers: Vec<OutputSender>,
}

impl Output {
    pub(super) fn new(base: u64) -> Self {
        Self {
            base,
            tail: Tail::new(TAIL_BYTES),
            subscribers: Vec::new(),
        }
    }

    pub(super) fn snapshot(&self) -> TailSlice {
        let mut tail = self.tail.since(0);
        tail.lost |= self.base != 0;
        tail.start += self.base;
        tail
    }

    pub(super) fn end_offset(&self) -> Option<u64> {
        self.base.checked_add(self.tail.end_offset())
    }

    pub(super) fn subscribe(&mut self, live: bool, wake: Option<Weak<Wake>>) -> OutputSub {
        let (sender, subscription) = OutputSub::new(self.snapshot(), wake.is_some(), wake);
        if live {
            self.subscribers.retain(OutputSender::is_connected);
            self.subscribers.push(sender);
        }
        subscription
    }

    pub(super) fn append(&mut self, id: TermId, offset: u64, bytes: &[u8], replay: bool) {
        let end = if let Some(end) = self.end_offset() {
            end
        } else {
            super::diagnostic(format_args!(
                "terminal {} retained output offset overflow",
                id.0
            ));
            *self = Self::new(offset);
            offset
        };
        if offset.checked_add(bytes.len() as u64).is_none() {
            super::diagnostic(format_args!(
                "terminal {} incoming output offset overflow at {offset}",
                id.0
            ));
            *self = Self::new(offset);
            return;
        }
        if offset != end && !replay {
            super::diagnostic(format_args!(
                "terminal {} output at {offset}, expected {end}",
                id.0
            ));
        }
        if offset > end {
            // Existing subscribers cannot cross a hole. A new snapshot starts at the holder offset.
            for sub in &self.subscribers {
                sub.mark_lagged();
            }
            *self = Self::new(offset);
        }
        let skip = usize::try_from(end.saturating_sub(offset)).unwrap_or(usize::MAX);
        if let Some(bytes) = bytes.get(skip..).filter(|bytes| !bytes.is_empty()) {
            self.tail.append(bytes);
            let start = offset.max(end);
            self.subscribers.retain(|sub| sub.send(start, bytes));
        }
    }

    pub(super) fn finish(&mut self) {
        self.subscribers.clear();
    }

    pub(super) fn discard_tail(&mut self) {
        self.tail.discard();
    }
}

#[cfg(test)]
mod tests {
    use super::{Output, TermId};

    #[test]
    fn overflowing_output_offsets_realign_the_tail() {
        let mut output = Output::new(u64::MAX);
        output.tail.append(b"old");
        output.append(TermId(1), 12, b"next", false);
        let replay = output.subscribe(false, None).tail;
        assert_eq!(
            (replay.start, replay.bytes.as_slice()),
            (12, b"next".as_slice())
        );

        output.append(TermId(1), u64::MAX, b"unrepresentable", false);
        let replay = output.subscribe(false, None).tail;
        assert_eq!((replay.start, replay.bytes.len()), (u64::MAX, 0));
    }
}
