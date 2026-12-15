//! Bot registry, memory, ticket, agenda, job, and Inbox RPC methods and payloads.
//!
//! Wire types mirror the daemon-side domain types field for field. Enums
//! serialize as `snake_case` strings, parties as `"me"` or a bot name, and times
//! as Unix milliseconds.

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::evidence::Evidence;
use crate::orch::RequestKey;

/// RPC method for bot create.
pub const BOT_CREATE: &str = "bots.bot_create";
/// RPC method for bot list.
pub const BOT_LIST: &str = "bots.bot_list";
/// RPC method for bot show.
pub const BOT_SHOW: &str = "bots.bot_show";
/// RPC method for bot update.
pub const BOT_SET: &str = "bots.bot_set";
/// RPC method for bot archive.
pub const BOT_ARCHIVE: &str = "bots.bot_archive";
/// RPC method for bot Home Chat open.
pub const BOT_OPEN: &str = "bots.bot_open";
/// RPC method for bot message send.
pub const BOT_SEND: &str = "bots.bot_send";
/// RPC method for reading a bot's memory.
pub const BOT_MEMORY_SHOW: &str = "bots.memory_show";
/// RPC method for appending a bot work entry.
pub const BOT_MEMORY_LOG: &str = "bots.memory_log";
/// RPC method for proposing a change to a bot's rules.
pub const BOT_MEMORY_PROPOSE: &str = "bots.memory_propose";
/// RPC method for reviewing bot memory proposals.
pub const BOT_MEMORY_DECIDE: &str = "bots.memory_decide";
/// RPC method for searching a bot's prior work.
pub const BOT_RECALL: &str = "bots.recall";

/// Error code for a disallowed bot memory or recall request.
pub const BOT_MEMORY_FORBIDDEN: &str = "bot_memory_forbidden";
/// Error code for a malformed bot memory document.
pub const BOT_MEMORY_BROKEN: &str = "bot_memory_broken";
/// Error code for exceeding a bot memory size limit.
pub const BOT_MEMORY_TOO_LONG: &str = "bot_memory_too_long";
/// RPC method for ticket create.
pub const TICKET_CREATE: &str = "bots.ticket_create";
/// RPC method for ticket list.
pub const TICKET_LIST: &str = "bots.ticket_list";
/// RPC method for ticket show.
pub const TICKET_SHOW: &str = "bots.ticket_show";
/// RPC method for ticket update.
pub const TICKET_UPDATE: &str = "bots.ticket_update";
/// RPC method for ticket assign.
pub const TICKET_ASSIGN: &str = "bots.ticket_assign";
/// RPC method for ticket watch.
pub const TICKET_WATCH: &str = "bots.ticket_watch";
/// RPC method for ticket unwatch.
pub const TICKET_UNWATCH: &str = "bots.ticket_unwatch";
/// RPC method for ticket comment.
pub const TICKET_COMMENT: &str = "bots.ticket_comment";
/// RPC method for ticket orchestration run link.
pub const TICKET_LINK_RUN: &str = "bots.ticket_link_run";
/// RPC method for confirming a done ticket as the user.
pub const TICKET_CONFIRM: &str = "bots.ticket_confirm";
/// RPC method for agenda add.
pub const AGENDA_ADD: &str = "bots.agenda_add";
/// RPC method for agenda list.
pub const AGENDA_LIST: &str = "bots.agenda_list";
/// RPC method for agenda show.
pub const AGENDA_SHOW: &str = "bots.agenda_show";
/// RPC method for agenda update.
pub const AGENDA_UPDATE: &str = "bots.agenda_update";
/// RPC method for agenda remove.
pub const AGENDA_RM: &str = "bots.agenda_rm";
/// RPC method for job create.
pub const JOB_CREATE: &str = "bots.job_create";
/// RPC method for job list.
pub const JOB_LIST: &str = "bots.job_list";
/// RPC method for job show.
pub const JOB_SHOW: &str = "bots.job_show";
/// RPC method for job pause.
pub const JOB_PAUSE: &str = "bots.job_pause";
/// RPC method for job resume.
pub const JOB_RESUME: &str = "bots.job_resume";
/// RPC method for job run now.
pub const JOB_RUN: &str = "bots.job_run";
/// RPC method for job remove.
pub const JOB_RM: &str = "bots.job_rm";
/// RPC method for job run history.
pub const JOB_RUNS: &str = "bots.job_runs";
/// RPC method for job pause all.
pub const JOB_PAUSE_ALL: &str = "bots.job_pause_all";
/// RPC method for inbox list.
pub const INBOX_LIST: &str = "bots.inbox_list";
/// RPC method for inbox show.
pub const INBOX_SHOW: &str = "bots.inbox_show";
/// RPC method for inbox done.
pub const INBOX_DONE: &str = "bots.inbox_done";
/// RPC method for inbox resend.
pub const INBOX_RESEND: &str = "bots.inbox_resend";
/// RPC method for user notification.
pub const NOTIFY: &str = "bots.notify";

/// A nullable field update: leave unchanged, clear, or set.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub enum Patch<T> {
    /// Leave the field unchanged (field absent on the wire).
    #[default]
    Keep,
    /// Clear the field (explicit null on the wire).
    Clear,
    /// Replace the field.
    Set(T),
}

impl<T> Patch<T> {
    /// Returns whether the field is left unchanged.
    pub const fn is_keep(&self) -> bool {
        matches!(self, Self::Keep)
    }
}

impl<T: Serialize> Serialize for Patch<T> {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Keep | Self::Clear => serializer.serialize_none(),
            Self::Set(value) => value.serialize(serializer),
        }
    }
}

impl<'de, T: Deserialize<'de>> Deserialize<'de> for Patch<T> {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Ok(Option::<T>::deserialize(deserializer)?.map_or(Self::Clear, Self::Set))
    }
}

/// Wire name of the human party.
pub const PARTY_ME: &str = "me";

/// A bot's role.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireBotRole {
    /// The single coordinating bot.
    Secretary,
    /// An ordinary bot.
    Member,
}

/// The agent program a bot runs.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireBotAgent {
    /// Claude.
    Claude,
    /// Codex.
    Codex,
}

/// Ticket lifecycle status.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireTicketStatus {
    /// Not started.
    Open,
    /// Being worked on.
    InProgress,
    /// Waiting on something.
    Blocked,
    /// Finished.
    Done,
    /// Abandoned.
    Cancelled,
}

/// Ticket priority.
#[derive(Clone, Copy, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WirePriority {
    /// Low.
    Low,
    /// Normal.
    #[default]
    Normal,
    /// High.
    High,
}

/// Kind of a ticket history entry.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireEventKind {
    /// A comment.
    Comment,
    /// A status change.
    Status,
    /// An assignee change.
    Assign,
    /// A watcher change.
    Watch,
    /// A title, body or other edit.
    Edit,
}

/// Agenda entry kind.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireAgendaKind {
    /// A calendar event.
    Event,
    /// A deadline.
    Deadline,
    /// A reminder.
    Reminder,
}

/// When a finished job notifies the user.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireNotify {
    /// After every run.
    Always,
    /// Only after a failed run.
    OnFailure,
    /// Never.
    Never,
}

/// Status of one job run.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireRunStatus {
    /// Finished successfully.
    Ok,
    /// Finished with a failure.
    Failed,
    /// Skipped.
    Skipped,
    /// The scheduled time passed without a run.
    Missed,
    /// Still running.
    Running,
}

/// Kind of a user inbox item.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireInboxKind {
    /// A bot notification.
    Notify,
    /// A ticket became blocked.
    TicketBlocked,
    /// A ticket was handed to the user.
    TicketToMe,
    /// An agenda reminder.
    Reminder,
    /// A job run failed.
    JobFailed,
    /// A job was disabled after repeated failures.
    JobDisabled,
    /// A job could not run.
    JobBlocked,
    /// A bot-to-bot message exceeded the hop limit.
    HopRefused,
    /// Required environment variables are missing.
    EnvMissing,
    /// A wiki change batch waits for review.
    WikiBatch,
    /// Some changes of an applied wiki batch conflicted.
    WikiConflict,
    /// Bot memory proposals are waiting for review.
    BotMemory,
    /// A malformed bot memory document is holding queued work entries.
    BotMemoryBroken,
    /// A decision bundle is awaiting answers.
    Decision,
}

/// A bot as seen on the wire.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireBot {
    /// Bot identifier.
    pub id: i64,
    /// Unique registry name.
    pub name: String,
    /// Display name.
    pub display_name: String,
    /// Role.
    pub role: WireBotRole,
    /// Agent program.
    pub agent: WireBotAgent,
    /// Model override.
    pub model: Option<String>,
    /// Home folder.
    pub home: PathBuf,
    /// Home Chat terminal, if running.
    pub home_terminal: Option<i64>,
    /// Home Chat session identifier.
    pub home_session: Option<String>,
    /// Sorted names of the variables in the environment snapshot, empty when none is saved.
    ///
    /// Values never leave the daemon because a snapshot can hold secrets.
    #[serde(default)]
    pub env_names: Vec<String>,
    /// Creation time in Unix milliseconds.
    pub created_at: i64,
    /// Archive time in Unix milliseconds.
    pub archived_at: Option<i64>,
}

/// A ticket as seen on the wire.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireTicket {
    /// Ticket identifier.
    pub id: i64,
    /// Title.
    pub title: String,
    /// Body.
    pub body: String,
    /// Status.
    pub status: WireTicketStatus,
    /// Assignee party.
    pub assignee: Option<String>,
    /// Creator party.
    pub created_by: String,
    /// Due time in Unix milliseconds.
    pub due_at: Option<i64>,
    /// Priority.
    pub priority: WirePriority,
    /// Why the ticket is blocked.
    pub blocked_reason: Option<String>,
    /// Watching parties.
    pub watchers: Vec<String>,
    /// Creation time in Unix milliseconds.
    pub created_at: i64,
    /// Last update time in Unix milliseconds.
    pub updated_at: i64,
    /// Close time in Unix milliseconds.
    pub closed_at: Option<i64>,
    /// How the completion was confirmed; absent unless done, and absent
    /// from daemons older than this field.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Evidence>,
}

/// One ticket history entry.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireTicketEvent {
    /// Event identifier.
    pub id: i64,
    /// Owning ticket.
    pub ticket_id: i64,
    /// Time in Unix milliseconds.
    pub at: i64,
    /// Acting party.
    pub actor: String,
    /// Entry kind.
    pub kind: WireEventKind,
    /// Comment text or detail.
    pub body: Option<String>,
    /// Previous value.
    pub from: Option<String>,
    /// New value.
    pub to: Option<String>,
}

/// An agenda entry as seen on the wire.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireAgendaItem {
    /// Entry identifier.
    pub id: Option<i64>,
    /// Title.
    pub title: String,
    /// Kind.
    pub kind: WireAgendaKind,
    /// Start time in Unix milliseconds.
    pub starts_at: i64,
    /// End time in Unix milliseconds.
    pub ends_at: Option<i64>,
    /// Whether the entry spans whole days.
    pub all_day: bool,
    /// Absolute reminder times in Unix milliseconds.
    pub reminders: Vec<i64>,
    /// Linked ticket.
    pub ticket_id: Option<i64>,
    /// Free-form note.
    pub note: Option<String>,
    /// Creator party.
    pub created_by: String,
    /// Origin of the entry.
    pub source: String,
}

/// A scheduled job as seen on the wire.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireJob {
    /// Job identifier.
    pub id: i64,
    /// Owning bot name.
    pub bot: String,
    /// Job name.
    pub name: String,
    /// Schedule as written by the creator.
    pub schedule_text: String,
    /// Prompt sent to the bot.
    pub prompt: String,
    /// Working directory override.
    pub cwd: Option<String>,
    /// Whether the job is scheduled.
    pub enabled: bool,
    /// Next run time in Unix milliseconds.
    pub next_run_at: Option<i64>,
    /// Last run time in Unix milliseconds.
    pub last_run_at: Option<i64>,
    /// Status of the last run.
    pub last_status: Option<WireRunStatus>,
    /// Consecutive failures.
    pub failure_streak: u32,
    /// Whether missed runs are made up.
    pub catch_up: bool,
    /// Notification policy.
    pub notify: WireNotify,
    /// Creator party.
    pub created_by: String,
}

/// One job run record.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireJobRun {
    /// Run identifier.
    pub id: i64,
    /// Owning job.
    pub job_id: i64,
    /// Start time in Unix milliseconds.
    pub started_at: i64,
    /// End time in Unix milliseconds.
    pub ended_at: Option<i64>,
    /// Run status.
    pub status: WireRunStatus,
    /// Terminal that executed the run.
    pub terminal: Option<i64>,
    /// Outcome summary.
    pub summary: Option<String>,
    /// The launch could not be verified after an interruption.
    #[serde(default)]
    pub launch_uncertain: bool,
}

/// A user inbox item as seen on the wire.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct WireInboxItem {
    /// Item identifier.
    pub id: i64,
    /// Kind.
    pub kind: WireInboxKind,
    /// Title.
    pub title: String,
    /// Body.
    pub body: String,
    /// Related ticket.
    pub ticket_id: Option<i64>,
    /// Related job.
    pub job_id: Option<i64>,
    /// Related agenda entry.
    pub agenda_id: Option<i64>,
    /// Related message.
    pub message_id: Option<i64>,
    /// Related bot name.
    pub bot: Option<String>,
    /// Identifier of the wiki batch announced by this item, when present.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wiki_batch: Option<i64>,
    /// Local replica edit that can be resolved, when present.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wiki_edit_id: Option<String>,
    /// Creation time in Unix milliseconds.
    pub created_at: i64,
    /// Completion time in Unix milliseconds.
    pub done_at: Option<i64>,
    /// Related decision bundle.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decision_id: Option<i64>,
}

/// Request for `bots.bot_create`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotCreate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Registry name.
    pub name: String,
    /// Display name, defaulting to the name.
    pub display_name: Option<String>,
    /// Role, defaulting to member.
    pub role: Option<WireBotRole>,
    /// Agent program.
    pub agent: WireBotAgent,
    /// Model override.
    pub model: Option<String>,
    /// Initial SOUL.md text written by the daemon.
    pub soul: Option<String>,
    /// Environment snapshot.
    pub env: Option<Vec<(String, String)>>,
}

/// Request for `bots.bot_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotList {
    /// Include archived bots.
    pub include_archived: bool,
}

/// Request naming one bot, for `bots.bot_show`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotName {
    /// Bot name.
    pub name: String,
}

/// Request for `bots.bot_set`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotSet {
    /// Mutation identity.
    pub key: RequestKey,
    /// Bot name.
    pub name: String,
    /// New display name.
    pub display_name: Option<String>,
    /// New agent program.
    pub agent: Option<WireBotAgent>,
    /// New model.
    pub model: Option<String>,
    /// New SOUL.md text written by the daemon.
    pub soul: Option<String>,
    /// New environment snapshot.
    pub env: Option<Vec<(String, String)>>,
}

/// Request for `bots.bot_archive`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotArchive {
    /// Mutation identity.
    pub key: RequestKey,
    /// Bot name.
    pub name: String,
}

/// Request for `bots.bot_open`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotOpen {
    /// Mutation identity.
    pub key: RequestKey,
    /// Bot name.
    pub name: String,
}

/// Request for `bots.bot_send`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotSend {
    /// Mutation identity.
    pub key: RequestKey,
    /// Recipient bot name.
    pub to: String,
    /// Message text.
    pub body: String,
}

/// Result carrying one bot.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotResult {
    /// The bot.
    pub bot: WireBot,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.bot_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotListResult {
    /// Bots in name order.
    pub bots: Vec<WireBot>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.bot_send`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct BotSendResult {
    /// Stored message sequence, or `0` when the hop limit refused the message.
    pub message_id: i64,
    /// Hop count of the message.
    pub hop: u32,
    /// Inbox item recording a message refused by the hop limit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inbox_id: Option<i64>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Request for `bots.ticket_create`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketCreate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Title.
    pub title: String,
    /// Body.
    pub body: Option<String>,
    /// Assignee party.
    pub assignee: Option<String>,
    /// Due time in Unix milliseconds.
    pub due_at: Option<i64>,
    /// Priority.
    pub priority: Option<WirePriority>,
    /// Watching parties.
    pub watchers: Vec<String>,
}

/// Request for `bots.ticket_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketList {
    /// Only this status.
    pub status: Option<WireTicketStatus>,
    /// Only this assignee.
    pub assignee: Option<String>,
    /// Only this watcher.
    pub watcher: Option<String>,
    /// Include done and cancelled tickets.
    pub include_closed: bool,
}

/// Request naming one ticket, for `bots.ticket_show`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketId {
    /// Ticket identifier.
    pub id: i64,
}

/// Request for `bots.ticket_update`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketUpdate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Ticket identifier.
    pub id: i64,
    /// New title.
    pub title: Option<String>,
    /// New body.
    pub body: Option<String>,
    /// New status.
    pub status: Option<WireTicketStatus>,
    /// Why the ticket is blocked.
    pub blocked_reason: Option<String>,
    /// New due time; `Clear` removes it.
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub due_at: Patch<i64>,
    /// New priority.
    pub priority: Option<WirePriority>,
}

/// Request for `bots.ticket_assign`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketAssign {
    /// Mutation identity.
    pub key: RequestKey,
    /// Ticket identifier.
    pub id: i64,
    /// New assignee; none unassigns.
    pub assignee: Option<String>,
}

/// Request for `bots.ticket_watch` and `bots.ticket_unwatch`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketWatch {
    /// Mutation identity.
    pub key: RequestKey,
    /// Ticket identifier.
    pub id: i64,
    /// Watcher, defaulting to the caller.
    pub party: Option<String>,
}

/// Request for `bots.ticket_comment`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketComment {
    /// Mutation identity.
    pub key: RequestKey,
    /// Ticket identifier.
    pub id: i64,
    /// Comment text.
    pub body: String,
}

/// Request for `bots.ticket_confirm`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketConfirm {
    /// Mutation identity.
    pub key: RequestKey,
    /// Ticket identifier.
    pub id: i64,
}

/// Request for `bots.ticket_link_run`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketLinkRun {
    /// Mutation identity.
    pub key: RequestKey,
    /// Ticket identifier.
    pub id: i64,
    /// Orchestration run to link.
    pub run_id: i64,
}

/// Result carrying one ticket, with history in show.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketResult {
    /// The ticket.
    pub ticket: WireTicket,
    /// History, filled by show.
    pub events: Vec<WireTicketEvent>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.ticket_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct TicketListResult {
    /// Matching tickets.
    pub tickets: Vec<WireTicket>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Request for `bots.agenda_add`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaAdd {
    /// Mutation identity.
    pub key: RequestKey,
    /// Title.
    pub title: String,
    /// Kind, defaulting to event.
    pub kind: Option<WireAgendaKind>,
    /// Start time in Unix milliseconds.
    pub starts_at: i64,
    /// End time in Unix milliseconds.
    pub ends_at: Option<i64>,
    /// Whole-day entry.
    pub all_day: bool,
    /// Absolute reminder times in Unix milliseconds.
    pub reminders: Vec<i64>,
    /// Linked ticket.
    pub ticket_id: Option<i64>,
    /// Note.
    pub note: Option<String>,
}

/// Request for `bots.agenda_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaList {
    /// Range start in Unix milliseconds.
    pub from: i64,
    /// Range end in Unix milliseconds.
    pub to: i64,
}

/// Request naming one agenda entry, for `bots.agenda_show`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaId {
    /// Entry identifier.
    pub id: i64,
}

/// Request for `bots.agenda_update`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaUpdate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Entry identifier.
    pub id: i64,
    /// New title.
    pub title: Option<String>,
    /// New kind.
    pub kind: Option<WireAgendaKind>,
    /// New start time.
    pub starts_at: Option<i64>,
    /// New end time; `Clear` removes it.
    #[serde(default, skip_serializing_if = "Patch::is_keep")]
    pub ends_at: Patch<i64>,
    /// New whole-day flag.
    pub all_day: Option<bool>,
    /// New note.
    pub note: Option<String>,
    /// New absolute reminder times in Unix milliseconds.
    pub reminders: Option<Vec<i64>>,
}

/// Request for `bots.agenda_rm`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaRm {
    /// Mutation identity.
    pub key: RequestKey,
    /// Entry identifier.
    pub id: i64,
}

/// Result carrying one agenda entry.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaResult {
    /// The entry.
    pub item: WireAgendaItem,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.agenda_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct AgendaListResult {
    /// Entries in start order.
    pub items: Vec<WireAgendaItem>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Request for `bots.job_create`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobCreate {
    /// Mutation identity.
    pub key: RequestKey,
    /// Owning bot, defaulting to the caller's bot.
    pub bot: Option<String>,
    /// Job name.
    pub name: String,
    /// Schedule text such as `every 5m`, a cron line, `at <time>` or `in <duration>`.
    pub schedule: String,
    /// Prompt sent to the bot.
    pub prompt: String,
    /// Working directory override.
    pub cwd: Option<String>,
    /// Make up missed runs.
    pub catch_up: bool,
    /// Notification policy.
    pub notify: Option<WireNotify>,
}

/// Request for `bots.job_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobList {
    /// Only this bot's jobs.
    pub bot: Option<String>,
}

/// Request naming one job, for show, pause, resume, run and rm.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobId {
    /// Mutation identity.
    pub key: RequestKey,
    /// Job identifier.
    pub id: i64,
}

/// Request for `bots.job_runs`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobRuns {
    /// Job identifier.
    pub id: i64,
    /// Maximum number of runs.
    pub limit: Option<u32>,
}

/// Request for `bots.job_pause_all`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobPauseAll {
    /// Mutation identity.
    pub key: RequestKey,
}

/// Result carrying one job.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobResult {
    /// The job.
    pub job: WireJob,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.job_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobListResult {
    /// Matching jobs.
    pub jobs: Vec<WireJob>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.job_runs`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobRunsResult {
    /// Runs, newest first.
    pub runs: Vec<WireJobRun>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.job_run`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobRunResult {
    /// Started run.
    pub run_id: i64,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.job_pause_all`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct JobPauseAllResult {
    /// Number of jobs paused.
    pub paused: u32,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Request for `bots.inbox_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct InboxList {
    /// Include completed items.
    pub include_done: bool,
}

/// Request naming one inbox item, for show, done and resend.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct InboxId {
    /// Mutation identity.
    pub key: RequestKey,
    /// Item identifier.
    pub id: i64,
}

/// Request for `bots.notify`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Notify {
    /// Mutation identity.
    pub key: RequestKey,
    /// Title.
    pub title: String,
    /// Body.
    pub body: Option<String>,
    /// Related ticket.
    pub ticket_id: Option<i64>,
}

/// Result carrying one inbox item.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct InboxResult {
    /// The item.
    pub item: WireInboxItem,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of `bots.inbox_list`.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct InboxListResult {
    /// Items, newest first.
    pub items: Vec<WireInboxItem>,
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Result of a mutation that returns nothing.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
pub struct Empty {
    /// Suggested follow-up command.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub next: Option<String>,
}

/// Editable memory sections.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireSection {
    /// Work preferences.
    Pref,
    /// Work processes.
    Process,
}

/// A proposed change to a memory item.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireOp {
    /// Insert a new item.
    Add,
    /// Change an existing item.
    Replace,
    /// Delete an existing item.
    Remove,
}

/// A user's decision on a proposal.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireDecision {
    /// Try to apply the proposed edit.
    Approve,
    /// Dismiss the proposal.
    Reject,
}

/// Review state of a stored memory proposal.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WireProposalStatus {
    /// Waiting for review.
    Pending,
    /// Applied after approval.
    Approved,
    /// Dismissed by the reviewer.
    Rejected,
    /// Could not apply after approval.
    Conflict,
}

/// Arguments for reading a bot's memory.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryShow {
    /// Request identity.
    pub key: RequestKey,
    /// Bot name when supplied by the caller.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot: Option<String>,
}

/// The memory document and its outstanding proposals.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryShowResult {
    /// Bot name.
    pub bot: String,
    /// Current Markdown document.
    pub text: String,
    /// Outstanding proposals.
    pub pending: Vec<WireProposal>,
    /// Reason the document cannot be edited.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub broken: Option<String>,
}

/// Arguments for appending a work entry.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryLog {
    /// Mutation identity.
    pub key: RequestKey,
    /// Bot name when supplied by the caller.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot: Option<String>,
    /// Entry body.
    pub text: String,
}

/// Result of appending a work entry.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryLogResult {
    /// The complete stamped entry.
    pub line: String,
    /// Number of entries moved to monthly archives.
    pub archived: u32,
}

/// Arguments for proposing a change to a bot's rules.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryPropose {
    /// Mutation identity.
    pub key: RequestKey,
    /// Bot name when supplied by the caller.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot: Option<String>,
    /// Rule section to edit.
    pub section: WireSection,
    /// Proposed edit.
    pub op: WireOp,
    /// One-based index for replacing or removing an existing item.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
    /// New item text for an addition or replacement.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
}

/// Result of submitting a memory proposal.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryProposeResult {
    /// Whether the caller's edit took effect immediately.
    pub applied: bool,
    /// The saved proposal if approval is required.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proposal: Option<WireProposal>,
}

/// A stored proposal and its review state.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct WireProposal {
    /// Proposal identifier.
    pub id: i64,
    /// Identifier of the bot whose memory would change.
    pub bot_id: i64,
    /// Rule section to edit.
    pub section: WireSection,
    /// Proposed edit.
    pub op: WireOp,
    /// One-based index of the original item.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub index: Option<u32>,
    /// Expected text of the original item.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_text: Option<String>,
    /// New item text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// Review state.
    pub status: WireProposalStatus,
    /// Reason an edit could not be applied.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// Creation timestamp in Unix milliseconds.
    pub created_at: i64,
    /// Decision timestamp in Unix milliseconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub decided_at: Option<i64>,
}

/// Arguments for reviewing outstanding memory proposals.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryDecide {
    /// Mutation identity.
    pub key: RequestKey,
    /// Proposal identifiers with their decisions, in review order.
    pub decisions: Vec<(i64, WireDecision)>,
}

/// Result of reviewing memory proposals.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct MemoryDecideResult {
    /// The resolved proposals.
    pub proposals: Vec<WireProposal>,
}

/// Arguments for searching prior work or opening the context of a match.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct Recall {
    /// Request identity.
    pub key: RequestKey,
    /// Bot name when supplied by the caller.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bot: Option<String>,
    /// Search terms.
    pub query: String,
    /// Maximum number of hits requested.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub limit: Option<u32>,
    /// Earliest timestamp to search, in Unix milliseconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub since_ms: Option<i64>,
    /// Session to read when looking around a match.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    /// Unix millisecond timestamp around which to read.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub around_ms: Option<i64>,
}

/// Entries found by recall and the coverage of the search.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RecallResult {
    /// Search results.
    pub hits: Vec<RecallHit>,
    /// Sessions whose transcripts are unavailable.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expired: Option<ExpiredSummary>,
    /// Whether the search stopped at a read limit.
    pub truncated: bool,
}

/// One match from a prior work entry or transcript.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct RecallHit {
    /// Timestamp in Unix milliseconds.
    pub at: i64,
    /// Source label: `home`, `job <name>`, or `log`.
    pub kind: String,
    /// Agent session identifier for a transcript hit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub session: Option<String>,
    /// Matching text and nearby context.
    pub excerpt: String,
}

/// Summary of sessions whose transcripts are unavailable.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct ExpiredSummary {
    /// Number of unavailable sessions.
    pub sessions: u32,
    /// Unix millisecond timestamp of the most recent unavailable session.
    pub latest_at: i64,
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::orch::Caller;

    fn key() -> RequestKey {
        RequestKey {
            caller: Caller { terminal: 0 },
            request_id: "r1".to_owned(),
            replay_only: false,
        }
    }

    fn round_trip<T: Serialize + for<'de> Deserialize<'de> + PartialEq + std::fmt::Debug>(
        value: &T,
    ) {
        let text = serde_json::to_string(value).unwrap();
        let back: T = serde_json::from_str(&text).unwrap();
        assert_eq!(&back, value);
    }

    #[test]
    fn memory_wire_round_trips() {
        let proposal = WireProposal {
            id: 5,
            bot_id: 2,
            section: WireSection::Process,
            op: WireOp::Replace,
            index: Some(1),
            target_text: Some("old".into()),
            text: Some("new".into()),
            status: WireProposalStatus::Conflict,
            reason: Some("changed".into()),
            created_at: 10,
            decided_at: Some(11),
        };
        round_trip(&proposal);
        round_trip(&MemoryShow {
            key: key(),
            bot: Some("web".into()),
        });
        round_trip(&MemoryShowResult {
            bot: "web".into(),
            text: "# 작업 기록".into(),
            pending: vec![proposal.clone()],
            broken: None,
        });
        round_trip(&MemoryLog {
            key: key(),
            bot: None,
            text: "done".into(),
        });
        round_trip(&MemoryLogResult {
            line: "- 2026-12-10 14:02 done".into(),
            archived: 1,
        });
        round_trip(&MemoryPropose {
            key: key(),
            bot: None,
            section: WireSection::Pref,
            op: WireOp::Add,
            index: None,
            text: Some("new".into()),
        });
        round_trip(&MemoryProposeResult {
            applied: false,
            proposal: Some(proposal.clone()),
        });
        round_trip(&MemoryDecide {
            key: key(),
            decisions: vec![(5, WireDecision::Approve), (6, WireDecision::Reject)],
        });
        round_trip(&MemoryDecideResult {
            proposals: vec![proposal],
        });

        recall_wire_round_trips();

        assert_eq!(serde_json::to_value(WireSection::Pref).unwrap(), "pref");
        assert_eq!(serde_json::to_value(WireOp::Remove).unwrap(), "remove");
        assert_eq!(
            serde_json::to_value(WireDecision::Approve).unwrap(),
            "approve"
        );
        assert_eq!(
            serde_json::to_value(WireDecision::Reject).unwrap(),
            "reject"
        );
        assert_eq!(
            serde_json::to_value(WireProposalStatus::Conflict).unwrap(),
            "conflict"
        );
        assert_eq!(
            serde_json::to_value(WireInboxKind::BotMemory).unwrap(),
            "bot_memory"
        );
        assert_eq!(
            serde_json::to_value(WireInboxKind::BotMemoryBroken).unwrap(),
            "bot_memory_broken"
        );
    }

    fn recall_wire_round_trips() {
        round_trip(&Recall {
            key: key(),
            bot: Some("web".into()),
            query: "tests".into(),
            limit: Some(10),
            since_ms: Some(10),
            session: Some("s1".into()),
            around_ms: Some(30),
        });
        let hit = RecallHit {
            at: 30,
            kind: "home".into(),
            session: Some("s1".into()),
            excerpt: "tests passed".into(),
        };
        let expired = ExpiredSummary {
            sessions: 2,
            latest_at: 21,
        };
        round_trip(&hit);
        round_trip(&expired);
        round_trip(&RecallResult {
            hits: vec![hit],
            expired: Some(expired),
            truncated: true,
        });
    }

    #[test]
    fn payloads_round_trip_json() {
        round_trip(&BotCreate {
            key: key(),
            name: "web".into(),
            display_name: None,
            role: Some(WireBotRole::Secretary),
            agent: WireBotAgent::Codex,
            model: None,
            soul: Some("s".into()),
            env: Some(vec![("A".into(), "b".into())]),
        });
        round_trip(&BotList {
            include_archived: true,
        });
        round_trip(&BotName { name: "web".into() });
        round_trip(&BotSet {
            key: key(),
            name: "web".into(),
            display_name: Some("W".into()),
            agent: None,
            model: None,
            soul: None,
            env: None,
        });
        round_trip(&BotArchive {
            key: key(),
            name: "web".into(),
        });
        round_trip(&BotOpen {
            key: key(),
            name: "web".into(),
        });
        round_trip(&BotSend {
            key: key(),
            to: "web".into(),
            body: "hi".into(),
        });
    }

    #[test]
    fn ticket_without_evidence_deserializes() {
        let old = serde_json::json!({
            "id": 1,
            "title": "t",
            "body": "",
            "status": "done",
            "assignee": null,
            "created_by": "me",
            "due_at": null,
            "priority": "normal",
            "blocked_reason": null,
            "watchers": [],
            "created_at": 1,
            "updated_at": 2,
            "closed_at": 2
        });
        let ticket: WireTicket = serde_json::from_value(old).unwrap();
        assert_eq!(ticket.evidence, None);
        let again = serde_json::to_value(&ticket).unwrap();
        assert!(again.get("evidence").is_none());
        let mut verified = ticket;
        verified.evidence = Some(Evidence::Verified);
        assert_eq!(
            serde_json::to_value(&verified).unwrap()["evidence"],
            "verified"
        );
        round_trip(&verified);
    }

    #[test]
    fn ticket_agenda_payloads_round_trip_json() {
        round_trip(&TicketCreate {
            key: key(),
            title: "t".into(),
            body: None,
            assignee: Some("me".into()),
            due_at: Some(1),
            priority: Some(WirePriority::High),
            watchers: vec![],
        });
        round_trip(&TicketList {
            status: Some(WireTicketStatus::InProgress),
            assignee: None,
            watcher: None,
            include_closed: false,
        });
        round_trip(&TicketId { id: 1 });
        round_trip(&TicketUpdate {
            key: key(),
            id: 1,
            title: None,
            body: None,
            status: Some(WireTicketStatus::Blocked),
            blocked_reason: Some("x".into()),
            due_at: Patch::Clear,
            priority: None,
        });
        round_trip(&TicketAssign {
            key: key(),
            id: 1,
            assignee: None,
        });
        round_trip(&TicketWatch {
            key: key(),
            id: 1,
            party: None,
        });
        round_trip(&TicketComment {
            key: key(),
            id: 1,
            body: "c".into(),
        });
        round_trip(&TicketLinkRun {
            key: key(),
            id: 1,
            run_id: 2,
        });
        round_trip(&TicketConfirm { key: key(), id: 1 });
        round_trip(&AgendaAdd {
            key: key(),
            title: "a".into(),
            kind: Some(WireAgendaKind::Deadline),
            starts_at: 1,
            ends_at: None,
            all_day: false,
            reminders: vec![60_000],
            ticket_id: None,
            note: None,
        });
        round_trip(&AgendaList { from: 0, to: 9 });
        round_trip(&AgendaId { id: 1 });
        round_trip(&AgendaUpdate {
            key: key(),
            id: 1,
            title: None,
            kind: None,
            starts_at: None,
            ends_at: Patch::Set(5),
            all_day: None,
            note: None,
            reminders: None,
        });
        round_trip(&AgendaRm { key: key(), id: 1 });
    }

    #[test]
    fn job_inbox_payloads_round_trip_json() {
        round_trip(&JobCreate {
            key: key(),
            bot: None,
            name: "j".into(),
            schedule: "every 5m".into(),
            prompt: "p".into(),
            cwd: None,
            catch_up: true,
            notify: Some(WireNotify::OnFailure),
        });
        round_trip(&JobList { bot: None });
        round_trip(&JobId { key: key(), id: 1 });
        round_trip(&JobRuns {
            id: 1,
            limit: Some(5),
        });
        round_trip(&JobPauseAll { key: key() });
        round_trip(&InboxList {
            include_done: false,
        });
        round_trip(&InboxId { key: key(), id: 1 });
        round_trip(&Notify {
            key: key(),
            title: "t".into(),
            body: None,
            ticket_id: None,
        });
        round_trip(&Empty {
            next: Some("krill".into()),
        });
    }

    #[test]
    fn inbox_item_wiki_batch_is_optional() {
        let mut json = serde_json::json!({
            "id": 1, "kind": "wiki_batch", "title": "Review", "body": "", "created_at": 100
        });
        let item: WireInboxItem = serde_json::from_value(json.clone()).unwrap();
        let encoded = serde_json::to_value(item).unwrap();
        assert!(encoded.get("wiki_batch").is_none());

        json["wiki_batch"] = 7.into();
        let item: WireInboxItem = serde_json::from_value(json).unwrap();
        assert_eq!(serde_json::to_value(item).unwrap()["wiki_batch"], 7);
    }

    #[test]
    fn enums_use_snake_case_strings() {
        assert_eq!(
            serde_json::to_string(&WireTicketStatus::InProgress).unwrap(),
            "\"in_progress\""
        );
        assert_eq!(
            serde_json::to_string(&WireNotify::OnFailure).unwrap(),
            "\"on_failure\""
        );
        assert_eq!(
            serde_json::to_string(&WireInboxKind::TicketBlocked).unwrap(),
            "\"ticket_blocked\""
        );
        assert_eq!(
            serde_json::to_string(&WireBotRole::Secretary).unwrap(),
            "\"secretary\""
        );
    }

    #[test]
    fn next_is_omitted_when_none() {
        let text = serde_json::to_string(&Empty { next: None }).unwrap();
        assert_eq!(text, "{}");
    }

    #[test]
    fn event_variants_serialize_with_kind_tag() {
        use crate::api::Event;
        let cases = [
            (Event::Ticket { id: 3 }, r#"{"type":"ticket","id":3}"#),
            (Event::Inbox { id: 4 }, r#"{"type":"inbox","id":4}"#),
            (
                Event::Job {
                    id: 5,
                    run: 6,
                    status: "ok".into(),
                },
                r#"{"type":"job","id":5,"run":6,"status":"ok"}"#,
            ),
            (
                Event::Bot { name: "web".into() },
                r#"{"type":"bot","name":"web"}"#,
            ),
        ];
        for (event, text) in cases {
            assert_eq!(serde_json::to_string(&event).unwrap(), text);
            assert_eq!(serde_json::from_str::<Event>(text).unwrap(), event);
        }
    }
}
