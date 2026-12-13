//! Orchestration RPC methods and request payloads.

use std::collections::BTreeMap;
use std::path::PathBuf;
use std::str::FromStr;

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
/// RPC method for replaying an existing orchestration receipt without reserving a key.
pub const REQUEST_REPLAY: &str = "orch.request_replay";

/// Original method and parameters of a receipt to replay.
#[derive(Debug, Deserialize, Serialize)]
pub struct RequestReplay {
    /// Original orchestration method.
    pub method: String,
    /// Original request parameters.
    pub request: serde_json::Value,
}
/// RPC method for listing or editing the run contract.
pub const RUN_CONTRACT: &str = "orch.run_contract";
/// RPC method for a coordinator to take over a task.
pub const TASK_TAKEOVER: &str = "orch.task_takeover";
/// RPC method for opening, appending to, or cancelling a decision.
pub const DECIDE: &str = "orch.decide";
/// RPC method for recording answers to a decision.
pub const DECISION_ANSWER: &str = "orch.decision_answer";
/// RPC method for reading one decision and its answers.
pub const DECISION_SHOW: &str = "orch.decision_show";
/// RPC method for listing decisions.
pub const DECISION_LIST: &str = "orch.decision_list";

/// Default check wait duration in milliseconds.
pub const DEFAULT_WAIT_MS: u64 = 120_000;

/// Work categories with fixed grades for slot selection.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskKind {
    /// Routine scaffolding.
    Boilerplate,
    /// Test authoring.
    Test,
    /// User interface work.
    Ui,
    /// Business or application logic.
    Logic,
    /// Defect diagnosis and repair.
    Bugfix,
}

impl TaskKind {
    /// Returns the fixed grade associated with this category.
    pub const fn grade(self) -> u8 {
        match self {
            Self::Boilerplate | Self::Test => 1,
            Self::Ui => 2,
            Self::Logic | Self::Bugfix => 3,
        }
    }

    /// Returns the protocol name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Boilerplate => "boilerplate",
            Self::Test => "test",
            Self::Ui => "ui",
            Self::Logic => "logic",
            Self::Bugfix => "bugfix",
        }
    }
}

impl FromStr for TaskKind {
    type Err = ();

    fn from_str(name: &str) -> Result<Self, Self::Err> {
        [
            Self::Boilerplate,
            Self::Test,
            Self::Ui,
            Self::Logic,
            Self::Bugfix,
        ]
        .into_iter()
        .find(|kind| kind.as_str() == name)
        .ok_or(())
    }
}

/// Task-specific limits and completion commands.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(default)]
pub struct Fence {
    /// Worktree-relative globs allowing changes.
    pub allow: Vec<String>,
    /// Worktree-relative globs forbidding changes.
    pub deny: Vec<String>,
    /// Commands run in order after the path checks pass.
    pub done_cmds: Vec<String>,
    /// Optional verification time limit in seconds.
    pub verify_timeout_secs: Option<u32>,
}

impl Fence {
    /// Returns whether an allow list or completion commands enable verification.
    pub fn is_active(&self) -> bool {
        !self.allow.is_empty() || !self.done_cmds.is_empty()
    }
}

/// Fence settings captured when a task is created.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
pub struct FenceSnapshot {
    /// Effective task fence.
    pub fence: Fence,
    /// Protected paths from repository configuration.
    pub protected: Vec<String>,
    /// Additional globs identifying test files.
    pub test_patterns: Vec<String>,
    /// Additional globs identifying package files.
    pub package_patterns: Vec<String>,
}

/// Reason a worker needs coordinator intervention.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EscalationReason {
    /// Verification failed.
    FenceViolation,
    /// The task has failed repeatedly.
    RepeatedFailure,
    /// A blocker prevents further work.
    Blocked,
    /// The worker cannot resolve a question.
    QuestionUnanswerable,
}

impl EscalationReason {
    /// Returns the protocol name.
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::FenceViolation => "fence_violation",
            Self::RepeatedFailure => "repeated_failure",
            Self::Blocked => "blocked",
            Self::QuestionUnanswerable => "question_unanswerable",
        }
    }
}

/// An offered answer to one decision item.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DecisionOption {
    /// Key used to select this answer.
    pub key: String,
    /// Display label.
    pub label: String,
    /// Optional consequence of selecting this answer.
    pub tradeoff: Option<String>,
}

/// One question in a decision bundle.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DecisionItem {
    /// Question for the user.
    pub question: String,
    /// Background for answering the question.
    pub context: Option<String>,
    /// Offered answers, if any.
    #[serde(default)]
    pub options: Vec<DecisionOption>,
    /// Key of the recommended answer, if any.
    pub recommended: Option<String>,
    /// Task identifiers waiting for this answer.
    #[serde(default)]
    pub tasks: Vec<i64>,
    /// Sequence of the worker question that prompted this item.
    pub question_seq: Option<i64>,
}

/// A decision bundle before it is persisted.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DecisionDraft {
    /// Bundle title.
    pub title: String,
    /// Questions in display order.
    pub items: Vec<DecisionItem>,
}

/// An answer to one item in a decision bundle.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum DecisionPick {
    /// Select an offered answer.
    Choice {
        /// One-based item number.
        item: u32,
        /// Selected option key.
        key: String,
    },
    /// Provide a free-form answer.
    Text {
        /// One-based item number.
        item: u32,
        /// User's answer.
        text: String,
    },
}

/// Request to list or edit the contract paths for a run.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct RunContract {
    /// Mutation identity.
    pub key: RequestKey,
    /// Run override.
    pub run_id: Option<i64>,
    /// Patterns to add.
    #[serde(default)]
    pub add: Vec<String>,
    /// Patterns to remove.
    #[serde(default)]
    pub remove: Vec<String>,
}

/// Request for the coordinator to take over a task.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct TaskTakeover {
    /// Mutation identity.
    pub key: RequestKey,
    /// Task to take over.
    pub task_id: i64,
    /// Verification directory override.
    pub workdir: Option<PathBuf>,
    /// Coordinator environment for verification commands.
    #[serde(default)]
    pub env: Vec<(String, String)>,
}

/// Request to open, append to, or cancel a decision bundle.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Decide {
    /// Mutation identity.
    pub key: RequestKey,
    /// New questions and title.
    pub draft: Option<DecisionDraft>,
    /// Existing decision to append to.
    pub append_to: Option<i64>,
    /// Existing decision to cancel.
    pub cancel: Option<i64>,
}

/// Request to record answers to a decision bundle.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DecisionAnswer {
    /// Terminal mutation identity when the caller has a terminal.
    pub key: Option<RequestKey>,
    /// Idempotency key for answers without a terminal mutation identity.
    pub request_id: String,
    /// Decision identifier.
    pub id: i64,
    /// Version of the bundle used to compose the answer. Old receipts omit this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_version: Option<i64>,
    /// One-based item numbers explicitly selected for recommendations.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub recommended_items: Vec<u32>,
    /// Apply the recommended options.
    #[serde(default)]
    pub recommended: bool,
    /// Answers chosen by the user.
    #[serde(default)]
    pub picks: Vec<DecisionPick>,
}

/// Lifecycle of a decision bundle on the wire.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionState {
    /// The user can still answer.
    Open,
    /// The user answered every item.
    Answered,
    /// The coordinator withdrew the bundle.
    Cancelled,
}

/// A user's answer to one decision item.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionAnswerValue {
    /// The option key the user selected.
    Choice(String),
    /// The user's free-form answer.
    Text(String),
}

/// A persisted decision bundle as `orch.decision_show` returns it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DecisionView {
    /// Database identifier.
    pub id: i64,
    /// Run requesting the decision.
    pub run_id: i64,
    /// Current lifecycle state.
    pub status: DecisionState,
    /// Title shown in the Inbox.
    pub title: String,
    /// Questions in presentation order.
    pub items: Vec<DecisionItem>,
    /// Answers keyed by one-based item number (strings on the wire).
    pub answers: BTreeMap<u32, DecisionAnswerValue>,
    /// Linked user Inbox entry.
    pub inbox_id: Option<i64>,
    /// Coordinator mail that introduced the bundle.
    pub message_seq: Option<i64>,
    /// Creation time.
    pub created_at: i64,
    /// Most recent update time.
    pub updated_at: i64,
    /// Monotonic version of the questions, answers, and status.
    pub version: i64,
}

/// Result of `orch.decision_show`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DecisionShowResult {
    /// The decision bundle.
    pub decision: DecisionView,
}

/// Result of `orch.decision_answer`.
///
/// Its JSON is a superset of [`DecisionShowResult`], so a reader of that type
/// can decode it.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct DecisionAnswerResult {
    /// The decision bundle after the answer.
    pub decision: DecisionView,
    /// Coordinator answer message sequence, once every item has an answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub coordinator_message: Option<i64>,
    /// Suggested next step for the caller.
    pub next: String,
}

/// Request to read a decision bundle.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DecisionShow {
    /// Calling terminal, when the client has one.
    pub caller: Option<Caller>,
    /// Decision identifier.
    pub id: i64,
}

/// Request to list a run's decisions.
#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct DecisionList {
    /// Caller used to discover its run.
    pub caller: Caller,
    /// Run override.
    pub run_id: Option<i64>,
    /// Include answered and cancelled decisions.
    #[serde(default)]
    pub include_closed: bool,
    /// Return decisions with IDs lower than this cursor.
    pub before: Option<i64>,
    /// Page size, defaulting to 50 and capped at 200.
    pub limit: Option<u32>,
}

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
    /// The request must use an existing receipt.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub replay_only: bool,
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
    /// Optional work category.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<TaskKind>,
    /// Optional task fence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fence: Option<Fence>,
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
    /// Optional work category.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<TaskKind>,
    /// Selected slot name.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot: Option<String>,
    /// Selected slot's position in the slot order.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub slot_index: Option<u32>,
    /// Whether this retry moves to a higher slot.
    #[serde(default, skip_serializing_if = "is_default")]
    pub promote: bool,
    /// Whether a repeated failure may recommend the next higher slot.
    #[serde(default, skip_serializing_if = "is_default")]
    pub promote_allowed: bool,
    /// Optional fence for an inline task.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fence: Option<Fence>,
}

fn is_default<T: Default + PartialEq>(value: &T) -> bool {
    *value == T::default()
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
    /// Commit from which a fenced worktree starts.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_commit: Option<String>,
    /// Sample of uncommitted paths left in the coordinator's worktree.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub skipped_uncommitted: Vec<PathBuf>,
    /// Total uncommitted paths left in the coordinator's worktree.
    #[serde(default, skip_serializing_if = "is_default")]
    pub skipped_total: u32,
    /// Whether the worker is subject to fence verification.
    #[serde(default, skip_serializing_if = "is_default")]
    pub fenced: bool,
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
    /// Optional reason for escalating to the coordinator.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<EscalationReason>,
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
    /// Decision bundle recorded in the coordinator's mailbox.
    Decision,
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
            Self::Decision => "decision",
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

#[cfg(test)]
mod tests {
    use super::{
        DecisionAnswerResult, DecisionAnswerValue, DecisionShowResult, DecisionState, Fence,
        TaskKind, WorkerPrepare,
    };

    #[test]
    fn task_kind_grades_are_fixed() {
        for (name, kind, grade) in [
            ("boilerplate", TaskKind::Boilerplate, 1),
            ("test", TaskKind::Test, 1),
            ("ui", TaskKind::Ui, 2),
            ("logic", TaskKind::Logic, 3),
            ("bugfix", TaskKind::Bugfix, 3),
        ] {
            assert_eq!(kind.grade(), grade);
            assert_eq!(kind.as_str(), name);
            assert_eq!(name.parse(), Ok(kind));
            assert_eq!(serde_json::to_value(kind).unwrap(), name);
        }
        assert!("dto".parse::<TaskKind>().is_err());
    }

    #[test]
    fn worker_prepare_without_tier_fields_serializes_as_before() {
        let legacy = serde_json::json!({
            "key": { "caller": { "terminal": 1 }, "request_id": "prepare" },
            "agent": "claude",
            "task_id": null,
            "run_id": null,
            "retry_of": null,
            "spec": "test",
            "keep_open": false,
            "placement": "current",
            "model": null
        });
        let request: WorkerPrepare = serde_json::from_value(legacy.clone()).unwrap();
        assert_eq!(serde_json::to_value(request).unwrap(), legacy);
    }

    #[test]
    fn decision_show_result_reads_an_answer_result() {
        let answer = serde_json::json!({
            "decision": {
                "id": 1, "run_id": 2, "status": "answered", "title": "T",
                "items": [], "answers": {"1": {"choice": "a"}, "2": {"text": "b"}},
                "inbox_id": null, "message_seq": null,
                "created_at": 3, "updated_at": 4, "version": 5
            },
            "coordinator_message": 9,
            "next": "done"
        });
        let shown: DecisionShowResult = serde_json::from_value(answer.clone()).unwrap();
        assert_eq!(shown.decision.status, DecisionState::Answered);
        assert_eq!(
            shown.decision.answers.get(&2),
            Some(&DecisionAnswerValue::Text("b".into()))
        );
        let full: DecisionAnswerResult = serde_json::from_value(answer.clone()).unwrap();
        assert_eq!(full.coordinator_message, Some(9));
        assert_eq!(serde_json::to_value(full).unwrap(), answer);
    }

    #[test]
    fn fence_is_active_only_with_allow_or_commands() {
        assert!(!Fence::default().is_active());
        assert!(
            !Fence {
                deny: vec!["a".into()],
                ..Fence::default()
            }
            .is_active()
        );
        assert!(
            Fence {
                allow: vec!["src/**".into()],
                ..Fence::default()
            }
            .is_active()
        );
        assert!(
            Fence {
                done_cmds: vec!["cargo test".into()],
                ..Fence::default()
            }
            .is_active()
        );
    }
}
