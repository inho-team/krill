//! Orchestration RPC methods and request payloads.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::api::{AgentKind, RunParams, TermId};

/// RPC method for orchestration run create.
pub const RUN_CREATE: &str = "orch.run_create";
/// RPC method for orchestration run current.
pub const RUN_CURRENT: &str = "orch.run_current";
/// RPC method for orchestration run list.
pub const RUN_LIST: &str = "orch.run_list";
/// RPC method for orchestration task create.
pub const TASK_CREATE: &str = "orch.task_create";
/// RPC method for orchestration task list.
pub const TASK_LIST: &str = "orch.task_list";
/// RPC method for orchestration task update.
pub const TASK_UPDATE: &str = "orch.task_update";
/// RPC method for orchestration worker prepare.
pub const WORKER_PREPARE: &str = "orch.worker_prepare";
/// RPC method for orchestration worker spawn.
pub const WORKER_SPAWN: &str = "orch.worker_spawn";
/// RPC method for orchestration send.
pub const SEND: &str = "orch.send";
/// RPC method for orchestration check.
pub const CHECK: &str = "orch.check";
/// RPC method for orchestration peek.
pub const PEEK: &str = "orch.peek";
/// RPC method for orchestration inbox.
pub const INBOX: &str = "orch.inbox";
/// RPC method for orchestration ask.
pub const ASK: &str = "orch.ask";
/// RPC method for orchestration reply.
pub const REPLY: &str = "orch.reply";
/// RPC method for orchestration worker show.
pub const WORKER_SHOW: &str = "orch.worker_show";
/// RPC method for orchestration worker read.
pub const WORKER_READ: &str = "orch.worker_read";
/// RPC method for orchestration worker stop.
pub const WORKER_STOP: &str = "orch.worker_stop";
/// RPC method for orchestration request show.
pub const REQUEST_SHOW: &str = "orch.request_show";

/// Default check wait duration in milliseconds.
pub const DEFAULT_WAIT_MS: u64 = 120_000;

/// Wire payload for orchestration `Caller`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Caller {
    /// Caller terminal.
    pub terminal: TermId,
}

/// Wire payload for orchestration `RequestKey`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RequestKey {
    /// Mutation caller.
    pub caller: Caller,
    /// Client-generated idempotency key.
    pub request_id: String,
}

/// Wire payload for orchestration `RunCreate`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct RunCreate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Coordinator objective.
    pub objective: String,
}

/// Wire payload for orchestration `TaskCreate`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TaskCreate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Run override.
    pub run_id: Option<i64>,
    /// Display title.
    pub title: Option<String>,
    /// Task instructions.
    pub spec: String,
    /// Task prerequisites.
    pub deps: Vec<i64>,
}

/// Wire payload for orchestration `TaskList`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TaskList {
    /// Caller used to discover its run.
    pub caller: Caller,
    /// Run override.
    pub run_id: Option<i64>,
    /// Select only ready tasks.
    pub ready: bool,
}

/// Wire payload for orchestration `TaskUpdate`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TaskUpdate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Task override, or use the active dispatch.
    pub id: Option<i64>,
    /// New task status.
    pub status: Option<String>,
    /// Progress note.
    pub note: Option<String>,
}

/// Wire payload for orchestration `WorkerPrepare`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct WorkerPrepare {
    /// Mutation identity.
    pub key: RequestKey,
    /// Worker agent.
    pub agent: AgentKind,
    /// Existing task, if supplied.
    pub task_id: Option<i64>,
    /// Run override.
    pub run_id: Option<i64>,
    /// Failed attempt to retry.
    pub retry_of: Option<i64>,
    /// Worker instructions.
    pub spec: Option<String>,
    /// Keep the terminal open after settlement.
    pub keep_open: bool,
    /// Worktree placement selector included in the prepare receipt.
    pub placement: String,
    /// Model override included in the prepare receipt.
    pub model: Option<String>,
    /// Effective extra agent arguments included in the prepare receipt.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub agent_args: Vec<String>,
}

/// Wire payload for orchestration `PreparedWorker`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct PreparedWorker {
    /// Prepared dispatch identifier.
    pub dispatch_id: i64,
    /// Assigned task identifier.
    pub task_id: i64,
    /// Coordinator run identifier.
    pub run_id: i64,
    /// Prompt for the worker.
    pub preamble: String,
    /// Original working directory of the caller.
    pub cwd: PathBuf,
    /// Managed caller worktree, if any.
    pub worktree: Option<i64>,
}

/// Wire payload for orchestration `WorkerSpawn`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct WorkerSpawn {
    /// The same mutation identity used to prepare.
    pub key: RequestKey,
    /// Prepared dispatch identifier.
    pub dispatch_id: i64,
    /// Prepared terminal launch arguments.
    pub run: RunParams,
}

/// Wire payload for orchestration `Send`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Send {
    /// Mutation identity.
    pub key: RequestKey,
    /// Recipient address, or the worker coordinator.
    pub to: Option<String>,
    /// Message type.
    pub kind: MessageType,
    /// Short message subject.
    pub subject: String,
    /// Message body.
    pub body: String,
    /// Task identity for a worker report.
    pub task_id: Option<i64>,
    /// Dispatch identity for a worker report.
    pub dispatch_id: Option<i64>,
    /// Required outcome for worker completion.
    pub outcome: Option<WorkerOutcome>,
}

/// Wire payload for orchestration `Ask`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Ask {
    /// Mutation identity.
    pub key: RequestKey,
    /// Question body.
    pub question: String,
    /// Coordinator address override.
    pub to: Option<String>,
}

/// Wire payload for orchestration `Reply`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Reply {
    /// Mutation identity.
    pub key: RequestKey,
    /// Sequence of the question.
    pub id: i64,
    /// Answer body.
    pub body: String,
}

/// Wire payload for orchestration `Check`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Check {
    /// Mutation identity for recovering a consumed batch.
    pub key: RequestKey,
    /// Types to match, or all when empty.
    pub types: Vec<MessageType>,
    /// Maximum batch size.
    pub limit: u32,
    /// Optional wait time in milliseconds.
    pub wait_ms: Option<u64>,
}

/// Wire payload for orchestration `Peek`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Peek {
    /// Mailbox owner.
    pub caller: Caller,
    /// Types to match, or all when empty.
    pub types: Vec<MessageType>,
    /// Maximum batch size.
    pub limit: u32,
    /// Optional wait time in milliseconds.
    pub wait_ms: Option<u64>,
}

/// Wire payload for orchestration `Inbox`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Inbox {
    /// Mailbox address.
    pub recipient: String,
    /// Sequence cursor.
    pub after: i64,
    /// Maximum batch size.
    pub limit: u32,
}

/// Wire payload for orchestration `WorkerId`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct WorkerId {
    /// Dispatch identifier.
    pub id: i64,
}

/// Wire payload for orchestration `WorkerRead`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct WorkerRead {
    /// Dispatch identifier.
    pub id: i64,
    /// Optional terminal byte cursor.
    pub cursor: Option<u64>,
    /// Optional maximum number of lines.
    pub limit: Option<u32>,
}

/// Wire payload for orchestration `WorkerStop`.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct WorkerStop {
    /// Mutation identity.
    pub key: RequestKey,
    /// Dispatch identifier.
    pub id: i64,
}

/// Supported orchestration `MessageType`.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum MessageType {
    /// Status.
    Status,
    /// Escalation.
    Escalation,
    /// Worker Done.
    WorkerDone,
    /// Question.
    Question,
    /// Answer.
    Answer,
    /// Note.
    Note,
}

impl MessageType {
    /// Returns the protocol name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Status => "status",
            Self::Escalation => "escalation",
            Self::WorkerDone => "worker_done",
            Self::Question => "question",
            Self::Answer => "answer",
            Self::Note => "note",
        }
    }
}

/// Supported orchestration `WorkerOutcome`.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkerOutcome {
    /// Succeeded.
    Succeeded,
    /// Failed.
    Failed,
}

impl WorkerOutcome {
    /// Returns the protocol name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
        }
    }
}
