// Ported from herdr-core v0.1.23 (d214843) crates/herdr-core/src/api/types.rs, Apache-2.0.
//! Method names and values exchanged with the local daemon.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::agent::{AgentSession, Prompt};
use crate::editor::{DocDiskStatus, DocEventKind, Holder, SearchEnd, SearchHit};
use crate::text::Change;

pub use crate::browser::{BROWSER_CLOSE, BROWSER_EXEC};
pub use crate::computer::COMPUTER_CALL;
pub use crate::size::{TermSize, ViewerRole};
pub use crate::worktree::{
    REPO_ADD, REPO_LIST, REPO_SET_BASE, REPO_SHOW, WORKTREE_CREATE, WORKTREE_LIST, WORKTREE_RM,
    WORKTREE_SET, WORKTREE_SHOW,
};

/// Negotiates protocol and build information using [`crate::hello::Hello`].
pub const HELLO: &str = "hello";
/// Starts a terminal program.
pub const RUN: &str = "run";
/// Starts a terminal and requires support for request receipts.
pub const TERM_RUN_IDEMPOTENT: &str = "term.run_idempotent";
/// Lists known terminals.
pub const LS: &str = "ls";
/// Sends bytes to a terminal.
pub const SEND: &str = "send";
/// Writes terminal input and reports the terminal's final write result.
pub const SEND_CONFIRMED: &str = "term.send_confirmed";
/// Signals a terminal's program group.
pub const KILL: &str = "kill";
/// Removes an exited terminal's record.
pub const RM: &str = "rm";
/// Opens a bidirectional terminal stream.
pub const ATTACH: &str = "attach";
/// Reads complete text lines from retained terminal output.
pub const TERM_READ: &str = "term.read";
/// Waits for a terminal lifecycle or agent status change.
pub const TERM_WAIT: &str = "term.wait";
/// Default wait duration in milliseconds.
pub const DEFAULT_TERM_WAIT_TIMEOUT_MS: u64 = 300_000;
/// Queries current agent status.
pub const STATUS: &str = "status";
/// Acknowledges an agent status sequence.
pub const ACK: &str = "ack";
/// Submits an OSC 7501 status body.
pub const STATUS_REPORT: &str = "status.report";
/// Opens a stream of terminal lifecycle and agent status events.
pub const EVENTS_SUBSCRIBE: &str = "events.subscribe";
/// Queries the active daemon and connected holders, including before hello.
///
/// This method uses a fixed wire contract across protocol versions. It takes
/// an empty params object and returns an [`UnversionedDaemonInfoResult`].
pub const DAEMON_INFO: &str = "daemon.info";
/// Queries memory for the active daemon and connected holders.
pub const DAEMON_MEMORY: &str = "daemon.memory";
/// Requests a graceful daemon shutdown, including before hello.
///
/// This method uses a fixed wire contract across protocol versions. It takes
/// an empty params object and returns an empty result object before shutting down.
pub const DAEMON_STOP: &str = "daemon.stop";
/// Reports the configuration and usage of the remote listener.
pub const REMOTE_STATUS: &str = "remote.status";
/// Enables the remote listener and persists its bind address.
pub const REMOTE_ENABLE: &str = "remote.enable";
/// Disables the remote listener and disconnects remote devices.
pub const REMOTE_DISABLE: &str = "remote.disable";
/// Issues a short-lived pairing offer for the enabled listener.
pub const REMOTE_PAIR_OFFER: &str = "remote.pairOffer";
/// Lists the devices authorized to connect remotely.
pub const REMOTE_DEVICES: &str = "remote.devices";
/// Revokes one device and closes its active remote connections.
pub const REMOTE_REVOKE: &str = "remote.revoke";

/// Methods available after the hello exchange, advertised in the daemon's response.
pub const METHODS: &[&str] = &[
    RUN,
    TERM_RUN_IDEMPOTENT,
    LS,
    SEND,
    SEND_CONFIRMED,
    KILL,
    RM,
    ATTACH,
    TERM_READ,
    TERM_WAIT,
    STATUS,
    ACK,
    STATUS_REPORT,
    crate::agent::AGENT_SESSION_REPORT,
    crate::agent::PROMPT_ANSWER,
    crate::agent::CHAT_SUBSCRIBE,
    crate::agent::CHAT_HISTORY,
    crate::agent::CHAT_REPLY,
    crate::fs::FS_LIST,
    crate::fs::FS_WATCH,
    crate::editor::FS_READ,
    crate::editor::FS_WRITE,
    crate::editor::DOC_OPEN,
    crate::editor::DOC_CLOSE,
    crate::editor::DOC_CHANGE,
    crate::editor::DOC_LEASE,
    crate::editor::DOC_SAVE,
    crate::editor::DOC_REVERT,
    crate::editor::DOC_RECOVERY_LIST,
    crate::editor::DOC_RECOVERY_READ,
    crate::editor::EDIT_APPLY,
    crate::editor::SEARCH_TEXT,
    crate::editor::SEARCH_CANCEL,
    crate::editor::SEARCH_FILES,
    crate::editor::FS_PROJECT_DIR,
    crate::editor::EDITOR_SETTINGS,
    crate::lsp::LSP_REQUEST,
    crate::lsp::LSP_CANCEL,
    crate::lsp::LSP_NOTIFY,
    crate::lsp::LSP_REPLY,
    crate::lsp::LSP_STATUS,
    crate::lsp::LSP_STOP,
    crate::git::GIT_STATUS,
    crate::git::GIT_WATCH_STATUS,
    crate::git::GIT_DIFF,
    crate::git::GIT_BLAME,
    crate::git::GIT_LOG_FILE,
    crate::git::GIT_SHOW,
    crate::git::GIT_STAGE_HUNK,
    crate::git::GIT_REVERT_HUNK,
    crate::git::GIT_LOG,
    crate::git::GIT_SHOW_COMMIT,
    crate::git::GIT_BRANCHES,
    crate::git::GIT_STAGE,
    crate::git::GIT_UNSTAGE,
    crate::git::GIT_COMMIT,
    crate::git::GIT_PUSH,
    crate::git::GIT_CHECKOUT,
    crate::git::GIT_CHERRY_PICK,
    crate::git::GIT_REVERT,
    crate::git::GIT_SEQUENCE,
    crate::git::GIT_PR,
    crate::git::GIT_PR_CREATE,
    crate::git::GIT_JOB,
    EVENTS_SUBSCRIBE,
    #[cfg(unix)]
    crate::hosts::HOSTS_OFFER,
    #[cfg(unix)]
    crate::hosts::HOSTS_JOIN,
    crate::hosts::HOSTS_LIST,
    #[cfg(unix)]
    crate::hosts::HOSTS_REMOVE,
    crate::wiki::WIKI_LIST,
    crate::wiki::WIKI_SHOW,
    crate::wiki::WIKI_SEARCH,
    crate::wiki::WIKI_EDIT_RESOLVE,
    crate::wiki::WIKI_CURATOR_SHOW,
    crate::wiki::WIKI_CURATOR_HANDOVER,
    crate::wiki::WIKI_CURATOR_TAKEOVER,
    crate::wiki::WIKI_SHARE_STATUS,
    #[cfg(unix)]
    crate::wiki::WIKI_SHARE_INIT,
    #[cfg(unix)]
    crate::wiki::WIKI_SHARE_JOIN,
    #[cfg(unix)]
    crate::wiki::WIKI_SHARE_LEAVE,
    crate::layout::LAYOUT_GET,
    crate::layout::LAYOUT_SET,
    crate::layout::LAYOUT_TERMINAL_SET,
    DAEMON_INFO,
    DAEMON_MEMORY,
    DAEMON_STOP,
    REMOTE_STATUS,
    REMOTE_ENABLE,
    REMOTE_DISABLE,
    REMOTE_PAIR_OFFER,
    REMOTE_DEVICES,
    REMOTE_REVOKE,
    crate::push::PUSH_INFO,
    crate::push::PUSH_REGISTER,
    crate::push::PUSH_UNREGISTER,
    #[cfg(unix)]
    crate::push::PUSH_VIEW,
    crate::push::PUSH_TEST,
    crate::push::PUSH_GATEWAY_SET,
    #[cfg(unix)]
    crate::push::PUSH_SETTINGS,
    #[cfg(unix)]
    crate::push::PUSH_SETTINGS_SET,
    COMPUTER_CALL,
    BROWSER_EXEC,
    BROWSER_CLOSE,
    REPO_ADD,
    REPO_LIST,
    REPO_SHOW,
    REPO_SET_BASE,
    WORKTREE_CREATE,
    WORKTREE_LIST,
    WORKTREE_SHOW,
    WORKTREE_RM,
    WORKTREE_SET,
    crate::orch::RUN_CREATE,
    crate::orch::RUN_CURRENT,
    crate::orch::RUN_LIST,
    crate::orch::TASK_CREATE,
    crate::orch::TASK_LIST,
    crate::orch::TASK_UPDATE,
    crate::orch::WORKER_PREPARE,
    crate::orch::WORKER_SPAWN,
    crate::orch::SEND,
    crate::orch::CHECK,
    crate::orch::PEEK,
    crate::orch::INBOX,
    crate::orch::ASK,
    crate::orch::REPLY,
    crate::orch::WORKER_SHOW,
    crate::orch::WORKER_READ,
    crate::orch::WORKER_STOP,
    crate::orch::REQUEST_SHOW,
    crate::size::RECLAIM,
    crate::size::RESTORE_ALL,
    crate::size::POLICY,
    crate::size::SET_POLICY,
    crate::power::STATUS,
    crate::power::SET_MODE,
    crate::agent_update::CHECK,
    crate::agent_update::RUN,
    crate::usage::LIMITS,
    crate::usage::REPORT,
    crate::usage::STATS,
];

/// A terminal identifier scoped to one session and stable across daemon generations.
pub type TermId = u32;

/// A layout replacement was based on an older revision.
pub const STALE_REV: i32 = -32009;

/// A requested choice no longer matches the terminal dialog.
pub const PROMPT_CHANGED: i32 = -32012;

/// A chat reply cannot be sent while the agent is blocked or showing a prompt.
pub const PROMPT_PENDING: i32 = -32015;

/// The terminal does not have a readable agent transcript.
pub const NO_TRANSCRIPT: i32 = -32013;

/// The directory is outside a Git working tree.
pub const NOT_A_REPOSITORY: i32 = -32014;

/// Params or result for a method with no fields.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct Empty {}

/// Current configuration and usage of the remote listener.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RemoteStatusResult {
    /// Whether the listener is enabled.
    pub enabled: bool,
    /// Actual bound address, including the assigned port.
    pub listen: Option<String>,
    /// Number of authenticated remote connections.
    pub connections: u32,
    /// Number of devices authorized to connect.
    pub devices: u32,
}

/// Options for enabling remote access.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RemoteEnableParams {
    /// Bind address, defaulting to all IPv4 interfaces on port 7731.
    pub listen: Option<String>,
}

/// A one-time offer issued by the remote listener.
#[derive(Deserialize, Serialize)]
pub struct RemotePairOfferResult {
    /// Pairing URI containing the daemon identity and one-time secret.
    pub uri: String,
    /// Candidate socket addresses in connection order.
    pub addresses: Vec<String>,
    /// Expiration time in Unix seconds.
    pub expires_at: u64,
}

/// Device authorization and connection status visible to the caller.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RemoteDevice {
    /// Stable device identifier.
    pub id: String,
    /// User-facing device name.
    pub name: String,
    /// Registration time in Unix seconds.
    pub created_at: u64,
    /// Most recent authentication time in Unix seconds.
    pub last_seen_at: Option<u64>,
    /// Whether any live connection belongs to this device.
    pub connected: bool,
    /// Whether the device has registered a push handle.
    #[serde(default)]
    pub push: bool,
}

/// Authorized remote devices in registration order.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RemoteDevicesResult {
    /// Devices currently authorized to connect.
    pub devices: Vec<RemoteDevice>,
}

/// Identifier of the device to revoke.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RemoteRevokeParams {
    /// Stable device identifier.
    pub id: String,
}

/// Supported agent selected by the terminal launcher.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentKind {
    /// Claude Code.
    Claude,
    /// Codex.
    Codex,
}

/// Arguments and initial geometry for a new terminal program.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RunParams {
    /// Identifier reused when retrying the same request.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub request_id: Option<String>,
    /// Executable followed by its arguments.
    pub argv: Vec<String>,
    /// Working directory for the program.
    pub cwd: PathBuf,
    /// Environment variable pairs supplied to the program.
    ///
    /// The daemon fills missing `HOME`, `USER`, `LOGNAME`, `SHELL`, `PATH`,
    /// and `TMPDIR` from its own environment when available. Supplied values take precedence.
    pub env: Vec<(String, String)>,
    /// Optional user-facing name.
    pub label: Option<String>,
    /// Agent selected by the launcher, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<AgentKind>,
    /// Width in columns.
    pub cols: u16,
    /// Height in rows.
    pub rows: u16,
}

/// Arguments to the receipted terminal launcher.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct IdempotentRunParams {
    /// Program and request identifier.
    #[serde(flatten)]
    pub run: RunParams,
    /// Reconcile an unconfirmed receipt with the current terminal registration.
    #[serde(default)]
    pub reconcile_registration: bool,
}

/// The identifier assigned to a new terminal.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RunResult {
    /// The new terminal's identifier.
    pub id: TermId,
}

/// Terminal lifecycle at the time of a query.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TermState {
    /// The program's PID is not yet confirmed.
    Starting,
    /// The program is running.
    Running,
    /// The program terminated or its holder was lost.
    Exited,
    /// The holder is disconnected or could not be adopted.
    Unreachable,
}

/// Agent status displayed to clients.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentState {
    /// The agent is running.
    Working,
    /// The agent needs input or encountered an error.
    Blocked,
    /// The agent completed work that has yet to be acknowledged.
    Done,
    /// The agent awaits work or its completion has been acknowledged.
    Idle,
}

/// One entry in the terminal registry.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TermInfo {
    /// Stable session-local identifier.
    pub id: TermId,
    /// Program PID, or zero before it is known.
    pub pid: u32,
    /// Optional user-facing name.
    pub label: Option<String>,
    /// Agent selected by the launcher, when known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub agent: Option<AgentKind>,
    /// Current agent session reported by the hook.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<AgentSession>,
    /// Dialog waiting for a response, if recognized.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub prompt: Option<Prompt>,
    /// Working directory at spawn, if known.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<PathBuf>,
    /// Innermost managed worktree containing the working directory at spawn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub worktree: Option<i64>,
    /// Width in columns.
    pub cols: u16,
    /// Height in rows.
    pub rows: u16,
    /// Which client decides the size.
    #[serde(default)]
    pub size: TermSize,
    /// Terminal lifecycle.
    pub state: TermState,
    /// Exit code, if the program exited with a code.
    pub exit_code: Option<i32>,
    /// Exit signal, if the program was terminated by a signal.
    pub exit_signal: Option<i32>,
    /// Current agent status, if visible.
    pub status: Option<AgentState>,
    /// Latest root report sequence, or zero before any report.
    pub status_seq: u64,
    /// Most recent holder PID, or zero before it is known.
    pub holder_pid: u32,
    /// Most recent holder build ID.
    pub holder_build: String,
}

/// Terminal registry in identifier order.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LsResult {
    /// All known terminals, including exited records.
    pub terms: Vec<TermInfo>,
}

/// Arguments for reading terminal output.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TermReadParams {
    /// Terminal to read.
    pub id: TermId,
    /// Absolute byte offset to resume at, or none to read the latest lines.
    pub cursor: Option<u64>,
    /// Maximum number of lines to return, defaulting to 120 and capped at 2,000.
    pub limit: Option<u32>,
}

/// A page of rendered screen rows or complete raw-stream lines.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TermReadResult {
    /// Terminal lifecycle at the time of the snapshot.
    pub state: TermState,
    /// Whether the lines came from VT replay or cursor-based stream pagination.
    #[serde(default)]
    pub source: TermReadSource,
    /// Text without terminal control sequences.
    pub lines: Vec<String>,
    /// Absolute byte cursor after the last complete stream line read or replayed.
    pub next_cursor: u64,
    /// Absolute offset of the oldest retained byte.
    pub oldest_cursor: u64,
    /// Whether the requested offset preceded the retained output.
    pub truncated: bool,
    /// Whether the limit omitted any rows or complete lines.
    pub limited: bool,
}

/// Source of text in a terminal read response.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TermReadSource {
    /// Rendered screen rows, with history on the primary screen.
    Screen,
    /// Plain text paginated by raw stream byte offset.
    #[default]
    Stream,
}

/// Condition that concludes a terminal wait.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WaitFor {
    /// Wait until the terminal program exits.
    Exit,
    /// Wait until the agent is idle or done, returning early if blocked.
    Idle,
}

/// Arguments for waiting on a terminal.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TermWaitParams {
    /// Terminal to observe.
    pub id: TermId,
    /// Condition to wait for.
    pub r#for: WaitFor,
    /// Maximum wait time in milliseconds, defaulting to five minutes.
    pub timeout_ms: Option<u64>,
}

/// State observed when a wait concludes.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct TermWaitResult {
    /// Whether the observed state satisfied the requested condition.
    pub satisfied: bool,
    /// Terminal lifecycle at completion.
    pub state: TermState,
    /// Agent status at completion, if available.
    pub agent: Option<AgentState>,
    /// Program exit code, if the program exited with a code.
    pub exit_code: Option<i32>,
}

/// Input bytes for a terminal.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct SendParams {
    /// Destination terminal.
    pub id: TermId,
    /// Input bytes encoded with standard padded base64.
    pub bytes_b64: String,
}

/// Signal to forward to a terminal's program group.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct KillParams {
    /// Destination terminal.
    pub id: TermId,
    /// Unix signal number, defaulting to SIGTERM.
    pub signal: Option<i32>,
}

/// Params for removing an exited terminal.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RmParams {
    /// Exited terminal to remove.
    pub id: TermId,
}

/// Destination and geometry when opening a terminal stream.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AttachParams {
    /// Terminal to attach to.
    pub id: TermId,
    /// Width in columns.
    pub cols: u16,
    /// Height in rows.
    pub rows: u16,
    /// Absolute output offset the client already shows; replay starts there.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume: Option<u64>,
    /// Kind of client, which decides how its resize requests apply.
    #[serde(default)]
    pub role: ViewerRole,
    /// Keep this attachment open by sending a replacement replay after a gap.
    #[serde(default)]
    pub recover: bool,
}

/// Stream identity and its position in the terminal output.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AttachResult {
    /// Nonzero channel carrying raw terminal frames.
    pub channel: u32,
    /// Absolute offset of the first available byte.
    pub tail_start: u64,
    /// Whether output before `tail_start` has been discarded.
    pub lost: bool,
    /// Bytes of replay sent before live output, after terminal queries are removed.
    #[serde(default)]
    pub replay_bytes: u64,
    /// Absolute offset of the first live byte, just after the replayed output.
    #[serde(default)]
    pub live_start: u64,
}

/// Restricts a status query to one terminal when supplied.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct StatusParams {
    /// Terminal to query, or all terminals when absent.
    pub id: Option<TermId>,
}

/// Current agent statuses in identifier order.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct StatusResult {
    /// Tuples of terminal identifier, visible agent status, and report sequence.
    pub terms: Vec<(TermId, Option<AgentState>, u64)>,
}

/// Acknowledgement through a particular status sequence.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct AckParams {
    /// Terminal whose status was seen.
    pub id: TermId,
    /// Highest status sequence seen by this client.
    pub seq: u64,
}

/// Status report supplied by an agent hook.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct StatusReportParams {
    /// Terminal owning the report.
    pub id: TermId,
    /// OSC 7501 status body without escape framing.
    pub body: String,
}

/// Stream opened by an event subscription.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct EventsSubscribeResult {
    /// Nonzero channel carrying newline-delimited event objects.
    pub channel: u32,
}

/// One JSON line in an event subscription.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
pub enum Event {
    /// An open document's text, lease, disk state, or path changed.
    #[serde(rename = "doc")]
    Doc {
        /// Absolute document path before this event.
        path: String,
        /// Reason for the event.
        kind: DocEventKind,
        /// Current document version.
        version: i64,
        /// Whether the daemon buffer has unsaved edits, when reported by the sender.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        dirty: Option<bool>,
        /// Sequential changes, if included. Resynchronize with `doc.open` when needed.
        changes: Option<Vec<Change>>,
        /// Current editing lease holder, if any.
        holder: Option<Holder>,
        /// Known disk hash, or none on a disk event reporting deletion.
        disk_hash: Option<String>,
        /// Why the disk file cannot be loaded, when reported by the sender.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        disk_status: Option<DocDiskStatus>,
        /// New absolute document path on a rename event.
        new_path: Option<String>,
    },
    /// A batch of matches from a text search.
    #[serde(rename = "search_hits")]
    SearchHits {
        /// Identifier of the text search.
        id: u64,
        /// Matches in this batch.
        hits: Vec<SearchHit>,
        /// Whether this is the last batch.
        done: bool,
        /// Whether additional matches were omitted.
        truncated: bool,
        /// Whether cancellation or a scan error prevented full coverage.
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        incomplete: bool,
        /// Terminal status and diagnostics, available on the last batch.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        end: Option<SearchEnd>,
    },
    /// A language server notification or replyable request.
    #[serde(rename = "lsp")]
    Lsp {
        /// Server language ID.
        lang: String,
        /// Absolute workspace root.
        root: String,
        /// Original LSP method.
        method: String,
        /// Original LSP parameters.
        params: serde_json::Value,
        /// Connection-local reply token for server requests.
        #[serde(skip_serializing_if = "Option::is_none")]
        token: Option<String>,
    },
    /// Agent session or response card changed.
    Agent {
        /// Terminal whose agent metadata changed.
        id: TermId,
    },
    /// The shared layout changed.
    Layout {
        /// Newly committed revision.
        rev: u64,
    },
    /// State at subscription time or after missing events.
    Snapshot {
        /// Current terminal registry in identifier order.
        terms: Vec<TermInfo>,
    },
    /// The subscriber fell behind and a new snapshot follows.
    Missed,
    /// A program started.
    Created {
        /// Terminal that started.
        id: TermId,
    },
    /// The current agent display changed.
    Status {
        /// Terminal whose status changed.
        id: TermId,
        /// New status, or null if cleared.
        status: Option<AgentState>,
        /// Latest report sequence at the time of the event.
        seq: u64,
    },
    /// Size ownership or geometry changed.
    Size {
        /// Terminal whose size changed.
        id: TermId,
        /// New size ownership.
        size: TermSize,
        /// Width in columns.
        cols: u16,
        /// Height in rows.
        rows: u16,
    },
    /// An index pass over session logs finished.
    #[serde(rename = "usage_indexed")]
    UsageIndexed,
    /// A provider's known rate limits changed.
    Usage {
        /// Provider whose limits changed.
        provider: crate::usage::UsageProvider,
    },
    /// An agent CLI update started or finished.
    #[serde(rename = "agent_update")]
    AgentUpdate {
        /// Agent being updated.
        agent: crate::agent_update::UpdateAgent,
        /// Whether the update is still running.
        running: bool,
    },
    /// Sleep prevention mode or state changed.
    Power {
        /// Selected mode.
        mode: crate::power::PowerMode,
        /// Whether idle system sleep is prevented right now.
        active: bool,
    },
    /// An external change invalidated one or more Files directory listings.
    #[serde(rename = "fs_changed")]
    FsChanged {
        /// Canonical Files root.
        root: String,
        /// Canonical directories to re-read when the batch has complete coverage.
        paths: Vec<String>,
        /// The client must re-read the root and every expanded directory.
        overflow: bool,
    },
    /// The Git watcher lost coverage; the client should allow manual refresh.
    #[serde(rename = "git_watch_incomplete")]
    GitWatchIncomplete {
        /// Canonical Git worktree root.
        root: String,
    },
    /// A Git write or an external change invalidated a worktree's status.
    #[serde(rename = "git_changed")]
    GitChanged {
        /// Worktree root.
        root: String,
    },
    /// A git job finished; read it with `git.job`.
    #[serde(rename = "git_job")]
    GitJob {
        /// Job number.
        job: u64,
        /// Worktree root.
        root: String,
    },
    /// A ticket changed.
    Ticket {
        /// Ticket that changed.
        id: i64,
    },
    /// A user inbox item was added or changed.
    Inbox {
        /// Item that changed.
        id: i64,
    },
    /// A scheduled job run changed.
    Job {
        /// Job whose run changed.
        id: i64,
        /// Run that changed.
        run: i64,
        /// Run status name.
        status: String,
    },
    /// A bot was created, changed or archived.
    Bot {
        /// Bot that changed.
        name: String,
    },
    /// A program exited.
    Exited {
        /// Terminal that exited.
        id: TermId,
        /// Exit code if available.
        exit_code: Option<i32>,
        /// Exit signal if available.
        exit_signal: Option<i32>,
    },
    /// A wiki batch became ready for review, was applied or was rejected.
    Wiki {
        /// Event kind: `batch_ready`, `applied` or `rejected`.
        kind: String,
        /// Batch the event concerns, if any.
        batch: Option<i64>,
    },
    /// The host roster or a host's synchronization status changed.
    #[serde(rename = "hosts.changed")]
    HostsChanged,
    /// One or more local wiki refs moved during synchronization.
    #[serde(rename = "wiki.synced")]
    WikiSynced {
        /// Full names of the refs that moved.
        refs: Vec<String>,
    },
}

/// A holder connected to the active daemon.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HolderInfo {
    /// Operating system PID.
    pub pid: u32,
    /// Build identifier advertised by the holder.
    pub build_id: String,
    /// Whether the holder refuses new terminals.
    pub draining: bool,
    /// Number of active terminals assigned to the holder.
    pub terms: u32,
}

/// Active daemon generation and connected holders.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DaemonInfoResult {
    /// Build identifier advertised by the daemon.
    pub build_id: String,
    /// Daemon process ID.
    pub pid: u32,
    /// Persisted session generation of this daemon.
    pub generation: u64,
    /// Currently connected holders.
    pub holders: Vec<HolderInfo>,
}

/// Fixed wire result for [`DAEMON_INFO`], including the daemon's protocol.
///
/// The JSON object contains `protocol`, `build_id`, `pid`, `generation`, and
/// `holders`. Those fields and the fields of each [`HolderInfo`] are stable
/// across protocol versions. `protocol` identifies the version used after hello.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct UnversionedDaemonInfoResult {
    /// Protocol version spoken by the daemon.
    pub protocol: u32,
    /// Daemon identity, generation, and connected holders.
    #[serde(flatten)]
    pub daemon: DaemonInfoResult,
}

/// Memory counters for one process, in kibibytes.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemSample {
    /// Resident set size.
    pub rss_kib: u64,
    /// Physical footprint, when supplied by the platform.
    pub footprint_kib: Option<u64>,
    /// Proportional set size, when supplied by the platform.
    pub pss_kib: Option<u64>,
}

/// Memory counters associated with an operating system process ID.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ProcessMemory {
    /// Operating system process ID.
    pub pid: u32,
    /// Memory counters for this process.
    #[serde(flatten)]
    pub sample: MemSample,
}

/// Memory counters and identity of a connected terminal holder.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct HolderMemory {
    /// Process ID and memory counters for this holder.
    #[serde(flatten)]
    pub process: ProcessMemory,
    /// Build identifier advertised by this holder.
    pub build: String,
}

/// Memory counters and totals for the daemon and its connected holders.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DaemonMemoryResult {
    /// Memory sample for the current daemon.
    pub core: ProcessMemory,
    /// One memory sample per connected holder, in PID order.
    pub holders: Vec<HolderMemory>,
    /// Sum of physical footprints, when available for every sampled process.
    pub total_footprint_kib: Option<u64>,
    /// Sum of proportional set sizes, when available for every sampled process.
    pub total_pss_kib: Option<u64>,
}
