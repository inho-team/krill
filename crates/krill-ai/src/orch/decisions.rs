//! User decisions and the tasks they pause.

use std::collections::{BTreeMap, HashSet, btree_map::Entry};

use krill_protocol::{
    errors,
    orch::{
        DecisionAnswer, DecisionAnswerValue, DecisionDraft, DecisionItem, DecisionPick,
        DecisionState, DecisionView, MessageType,
    },
};
use rusqlite::{
    OptionalExtension, Row, Transaction,
    types::{FromSql, FromSqlError, FromSqlResult, ValueRef},
};

use super::messages::{self, Address, NewMessage};
use super::tasks::{self, Task, TaskStatus};
use super::{collect, invalid, json, missing, runs};
use crate::bots::inbox::{self, InboxKind, NewInbox};
use crate::transcript::MAX_TEXT;
use krill_core::store::StoreError;

const COLUMNS: &str = "id, run_id, status, title, items, answers, inbox_id, message_seq, created_at, updated_at, version";
const MAX_ITEMS: usize = 20;
const MAX_OPTIONS: usize = 6;

/// Lifecycle of a decision bundle.
#[derive(Clone, Copy, Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionStatus {
    /// The user can still answer.
    Open,
    /// The user answered every item.
    Answered,
    /// The coordinator withdrew the bundle.
    Cancelled,
}

impl DecisionStatus {
    fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Answered => "answered",
            Self::Cancelled => "cancelled",
        }
    }
}

impl FromSql for DecisionStatus {
    fn column_result(value: ValueRef<'_>) -> FromSqlResult<Self> {
        match value.as_str()? {
            "open" => Ok(Self::Open),
            "answered" => Ok(Self::Answered),
            "cancelled" => Ok(Self::Cancelled),
            _ => Err(FromSqlError::InvalidType),
        }
    }
}

/// A user's answer to one item.
#[derive(Clone, Debug, PartialEq, Eq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Answer {
    /// The option key the user selected.
    Choice(String),
    /// The user's free-form answer.
    Text(String),
}

/// A persisted bundle of user questions in a run.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
pub struct Decision {
    /// Database identifier.
    pub id: i64,
    /// Run requesting the decision.
    pub run_id: i64,
    /// Current lifecycle state.
    pub status: DecisionStatus,
    /// Title shown in the Inbox.
    pub title: String,
    /// Questions in presentation order.
    pub items: Vec<DecisionItem>,
    /// Answers keyed by one-based item number.
    pub answers: BTreeMap<u32, Answer>,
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

impl From<DecisionStatus> for DecisionState {
    fn from(status: DecisionStatus) -> Self {
        match status {
            DecisionStatus::Open => Self::Open,
            DecisionStatus::Answered => Self::Answered,
            DecisionStatus::Cancelled => Self::Cancelled,
        }
    }
}

impl From<Answer> for DecisionAnswerValue {
    fn from(answer: Answer) -> Self {
        match answer {
            Answer::Choice(key) => Self::Choice(key),
            Answer::Text(text) => Self::Text(text),
        }
    }
}

impl From<Decision> for DecisionView {
    fn from(decision: Decision) -> Self {
        Self {
            id: decision.id,
            run_id: decision.run_id,
            status: decision.status.into(),
            title: decision.title,
            items: decision.items,
            answers: decision
                .answers
                .into_iter()
                .map(|(number, answer)| (number, answer.into()))
                .collect(),
            inbox_id: decision.inbox_id,
            message_seq: decision.message_seq,
            created_at: decision.created_at,
            updated_at: decision.updated_at,
            version: decision.version,
        }
    }
}

/// The result of saving one or more answers.
#[derive(Debug, PartialEq, Eq)]
pub enum AnswerOutcome {
    /// Some items still need answers.
    Partial(Decision),
    /// Every item has an answer and the coordinator received a message.
    Completed {
        /// The finished bundle.
        decision: Decision,
        /// Coordinator answer message sequence.
        coordinator_message: i64,
    },
}

fn read(row: &Row<'_>) -> rusqlite::Result<Decision> {
    Ok(Decision {
        id: row.get(0)?,
        run_id: row.get(1)?,
        status: row.get(2)?,
        title: row.get(3)?,
        items: json(row, 4)?,
        answers: json(row, 5)?,
        inbox_id: row.get(6)?,
        message_seq: row.get(7)?,
        created_at: row.get(8)?,
        updated_at: row.get(9)?,
        version: row.get(10)?,
    })
}

fn valid_text(text: &str, field: &str) -> Result<(), StoreError> {
    if text.len() > MAX_TEXT {
        return Err(invalid(format!("{field} exceeds {MAX_TEXT} bytes")));
    }
    Ok(())
}

fn valid_count(count: usize) -> Result<(), StoreError> {
    if !(1..=MAX_ITEMS).contains(&count) {
        return Err(invalid(format!(
            "a decision must have between 1 and {MAX_ITEMS} items"
        )));
    }
    Ok(())
}

fn validate_item(item: &DecisionItem) -> Result<(), StoreError> {
    valid_text(&item.question, "question")?;
    valid_text(item.context.as_deref().unwrap_or_default(), "context")?;
    if item.options.len() > MAX_OPTIONS {
        return Err(invalid(format!(
            "a decision item may have at most {MAX_OPTIONS} options"
        )));
    }
    let mut keys = HashSet::new();
    for option in &item.options {
        valid_text(&option.key, "option key")?;
        valid_text(&option.label, "option label")?;
        valid_text(
            option.tradeoff.as_deref().unwrap_or_default(),
            "option tradeoff",
        )?;
        if !keys.insert(option.key.as_str()) {
            return Err(invalid(format!(
                "duplicate decision option key {}",
                option.key
            )));
        }
    }
    if let Some(key) = &item.recommended {
        valid_text(key, "recommended option key")?;
        if !keys.contains(key.as_str()) {
            return Err(invalid(format!(
                "recommended decision option {key} does not exist"
            )));
        }
    }
    Ok(())
}

/// Validates the sizes and choices of a new decision bundle.
///
/// # Errors
///
/// Rejects invalid item counts, oversized text, duplicate option keys, and unknown recommendations.
pub fn validate(draft: &DecisionDraft) -> Result<(), StoreError> {
    valid_text(&draft.title, "title")?;
    valid_count(draft.items.len())?;
    draft.items.iter().try_for_each(validate_item)
}

/// Reads a decision by identifier, if it exists.
///
/// # Errors
///
/// Returns a storage error if lookup fails.
pub fn get(tx: &Transaction<'_>, id: i64) -> Result<Option<Decision>, StoreError> {
    Ok(tx
        .query_row(
            &format!("SELECT {COLUMNS} FROM decisions WHERE id = ?1"),
            [id],
            read,
        )
        .optional()?)
}

fn open(tx: &Transaction<'_>, id: i64) -> Result<Decision, StoreError> {
    let decision = get(tx, id)?.ok_or_else(|| missing("decision", id))?;
    require_open(&decision)?;
    Ok(decision)
}

fn require_open(decision: &Decision) -> Result<(), StoreError> {
    if decision.status != DecisionStatus::Open {
        return Err(StoreError::Orchestration {
            code: errors::DECISION_CLOSED,
            message: format!("decision {} is closed", decision.id),
        });
    }
    Ok(())
}

fn summary(items: &[DecisionItem]) -> String {
    (1..)
        .zip(items)
        .map(|(number, item)| format!("{number}. {}", item.question))
        .collect::<Vec<_>>()
        .join("\n")
}

/// Opens a decision, pauses its tasks, and records the Inbox and coordinator mail.
///
/// # Errors
///
/// Rejects a second open decision for the run, invalid draft or task links, or a storage failure.
pub fn create(
    tx: &Transaction<'_>,
    run_id: i64,
    draft: &DecisionDraft,
    now: i64,
) -> Result<Decision, StoreError> {
    let _run = runs::get(tx, run_id)?.ok_or_else(|| missing("run", run_id))?;
    let existing: Option<i64> = tx
        .query_row(
            "SELECT id FROM decisions WHERE run_id = ?1 AND status = 'open'",
            [run_id],
            |row| row.get(0),
        )
        .optional()?;
    if let Some(id) = existing {
        return Err(StoreError::Orchestration {
            code: errors::DECISION_OPEN,
            message: format!("decision {id} is already open for run {run_id}"),
        });
    }
    validate(draft)?;
    let links = bindings(tx, run_id, None, &draft.items, 1)?;
    let mut decision = tx.query_row(
        &format!(
            "INSERT INTO decisions (run_id, status, title, items, created_at, updated_at)
                 VALUES (?1, 'open', ?2, ?3, ?4, ?4) RETURNING {COLUMNS}"
        ),
        (
            run_id,
            &draft.title,
            serde_json::to_string(&draft.items)?,
            now,
        ),
        read,
    )?;
    pause(tx, decision.id, &links, now)?;
    attach_inbox_and_mail(tx, &mut decision, now)?;
    Ok(decision)
}

fn attach_inbox_and_mail(
    tx: &Transaction<'_>,
    decision: &mut Decision,
    now: i64,
) -> Result<(), StoreError> {
    let body = summary(&decision.items);
    let item = inbox::push(
        tx,
        &NewInbox {
            kind: InboxKind::Decision,
            title: &decision.title,
            body: &body,
            ticket_id: None,
            job_id: None,
            agenda_id: None,
            message_id: None,
            bot: None,
            decision_id: Some(decision.id),
        },
        now,
    )?;
    let payload = serde_json::json!({"decision_id": decision.id, "inbox_id": item.id});
    let seq = messages::insert(
        tx,
        &NewMessage {
            sender: Address::Run(decision.run_id),
            recipient: Address::Run(decision.run_id),
            run_id: Some(decision.run_id),
            kind: MessageType::Decision.as_str(),
            subject: &decision.title,
            body: &body,
            thread: None,
            payload: Some(&payload),
            hop: 0,
            wake: false,
        },
        now,
    )?;
    let _changed = tx.execute(
        "UPDATE decisions SET inbox_id = ?2, message_seq = ?3 WHERE id = ?1",
        (decision.id, item.id, seq),
    )?;
    decision.inbox_id = Some(item.id);
    decision.message_seq = Some(seq);
    Ok(())
}

/// Appends questions to an open decision and updates its existing Inbox entry.
///
/// # Errors
///
/// Rejects missing or closed decisions, invalid items or task links, or storage failures.
pub fn append(
    tx: &Transaction<'_>,
    id: i64,
    items: &[DecisionItem],
    now: i64,
) -> Result<Decision, StoreError> {
    let mut decision = open(tx, id)?;
    valid_count(items.len())?;
    valid_count(decision.items.len() + items.len())?;
    items.iter().try_for_each(validate_item)?;
    let start =
        u32::try_from(decision.items.len() + 1).map_err(|_| invalid("invalid item count"))?;
    let links = bindings(tx, decision.run_id, Some(id), items, start)?;
    pause(tx, id, &links, now)?;
    decision.items.extend_from_slice(items);
    let inbox_id = decision
        .inbox_id
        .ok_or_else(|| invalid(format!("decision {id} has no Inbox item")))?;
    inbox::update_body(tx, inbox_id, &summary(&decision.items))?;
    let _changed = tx.execute(
        "UPDATE decisions SET items = ?2, updated_at = ?3, version = version + 1 WHERE id = ?1",
        (id, serde_json::to_string(&decision.items)?, now),
    )?;
    decision.updated_at = now;
    decision.version += 1;
    Ok(decision)
}

type TaskLinks = BTreeMap<i64, (Task, Vec<u32>)>;

fn bindings(
    tx: &Transaction<'_>,
    run_id: i64,
    decision_id: Option<i64>,
    items: &[DecisionItem],
    start: u32,
) -> Result<TaskLinks, StoreError> {
    let mut links = BTreeMap::new();
    for (index, item) in (start..).zip(items) {
        if let Some(seq) = item.question_seq {
            validate_question(tx, run_id, seq)?;
        }
        for task_id in item.tasks.iter().copied() {
            let (_, indices) = match links.entry(task_id) {
                Entry::Occupied(entry) => entry.into_mut(),
                Entry::Vacant(entry) => {
                    entry.insert((linkable_task(tx, run_id, task_id, decision_id)?, Vec::new()))
                }
            };
            if indices.last() != Some(&index) {
                indices.push(index);
            }
        }
    }
    Ok(links)
}

fn validate_question(tx: &Transaction<'_>, run_id: i64, sequence: i64) -> Result<(), StoreError> {
    let question = messages::get(tx, sequence)?;
    if !question.is_some_and(|mail| {
        mail.run_id == Some(run_id) && mail.kind == MessageType::Question.as_str()
    }) {
        return Err(invalid(format!(
            "message {sequence} is not a question in run {run_id}"
        )));
    }
    Ok(())
}

fn linkable_task(
    tx: &Transaction<'_>,
    run_id: i64,
    task_id: i64,
    decision_id: Option<i64>,
) -> Result<Task, StoreError> {
    let task = tasks::get(tx, task_id)?
        .filter(|task| task.run_id == run_id)
        .ok_or_else(|| invalid(format!("task {task_id} does not belong to run {run_id}")))?;
    let linkable = match task.status {
        TaskStatus::Ready | TaskStatus::Pending | TaskStatus::Dispatched => true,
        TaskStatus::WaitingUser => tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM decision_tasks WHERE decision_id = ?1 AND task_id = ?2)",
            (decision_id, task_id),
            |row| row.get(0),
        )?,
        _ => false,
    };
    if !linkable {
        return Err(invalid(format!(
            "task {task_id} cannot wait for this decision"
        )));
    }
    Ok(task)
}

fn pause(tx: &Transaction<'_>, id: i64, links: &TaskLinks, now: i64) -> Result<(), StoreError> {
    let mut bind = tx.prepare(
        "INSERT INTO decision_tasks (decision_id, task_id, item_index) VALUES (?1, ?2, ?3)",
    )?;
    for (task_id, (task, indices)) in links {
        if task.status != TaskStatus::WaitingUser {
            let _paused = tasks::set_status(tx, task, TaskStatus::WaitingUser, None, None, now)?;
        }
        for index in indices {
            let _link = bind.execute((id, task_id, index))?;
        }
    }
    Ok(())
}

/// Records answers and resumes paused tasks once the bundle is complete.
///
/// # Errors
///
/// Rejects missing or closed decisions, invalid answers, missing recommendations, or storage failures.
pub fn answer(
    tx: &Transaction<'_>,
    request: &DecisionAnswer,
    now: i64,
) -> Result<AnswerOutcome, StoreError> {
    let version = request
        .expected_version
        .ok_or_else(|| StoreError::Orchestration {
            code: errors::DECISION_VERSION_REQUIRED,
            message: "결정 답변에 화면에서 읽은 버전이 없습니다. 앱/CLI를 업데이트하세요.".into(),
        })?;
    let mut decision = get(tx, request.id)?.ok_or_else(|| missing("decision", request.id))?;
    if version != decision.version {
        return Err(StoreError::Orchestration {
            code: errors::DECISION_CONFLICT,
            message: format!(
                "Decision {} changed. Reload the bundle before answering.",
                request.id
            ),
        });
    }
    require_open(&decision)?;
    apply_picks(&mut decision, request)?;
    let _changed = tx.execute(
        "UPDATE decisions SET answers = ?2, updated_at = ?3, version = version + 1 WHERE id = ?1",
        (decision.id, serde_json::to_string(&decision.answers)?, now),
    )?;
    decision.updated_at = now;
    decision.version += 1;
    if decision.answers.len() < decision.items.len() {
        return Ok(AnswerOutcome::Partial(decision));
    }
    close(tx, &mut decision, DecisionStatus::Answered, now)?;
    let coordinator_message = send_answer(tx, &decision, now)?;
    Ok(AnswerOutcome::Completed {
        decision,
        coordinator_message,
    })
}

fn apply_picks(decision: &mut Decision, request: &DecisionAnswer) -> Result<(), StoreError> {
    let numbers = &request.recommended_items;
    if request.recommended == numbers.is_empty()
        || request.picks.len() > MAX_ITEMS
        || numbers.len() > MAX_ITEMS
        || (numbers.is_empty() && request.picks.is_empty())
    {
        return Err(invalid("select decision items to answer"));
    }
    for pick in &request.picks {
        let (number, answer) = read_pick(&decision.items, pick)?;
        let _previous = decision.answers.insert(number, answer);
    }
    for &number in numbers {
        let item = item_at(&decision.items, number)?;
        if let Entry::Vacant(entry) = decision.answers.entry(number) {
            let key = item
                .recommended
                .as_ref()
                .ok_or_else(|| invalid(format!("no recommended answer for item {number}")))?;
            let _answer = entry.insert(Answer::Choice(key.clone()));
        }
    }
    Ok(())
}

fn read_pick(items: &[DecisionItem], pick: &DecisionPick) -> Result<(u32, Answer), StoreError> {
    let number = match *pick {
        DecisionPick::Choice { item, .. } | DecisionPick::Text { item, .. } => item,
    };
    let item = item_at(items, number)?;
    let answer = match pick {
        DecisionPick::Choice { key, .. } => {
            valid_text(key, "answer option key")?;
            if !item.options.iter().any(|option| option.key == *key) {
                return Err(invalid(format!("unknown option {key} for item {number}")));
            }
            Answer::Choice(key.clone())
        }
        DecisionPick::Text { text, .. } => {
            valid_text(text, "answer")?;
            Answer::Text(text.clone())
        }
    };
    Ok((number, answer))
}

fn item_at(items: &[DecisionItem], number: u32) -> Result<&DecisionItem, StoreError> {
    number
        .checked_sub(1)
        .and_then(|index| usize::try_from(index).ok())
        .and_then(|index| items.get(index))
        .ok_or_else(|| invalid(format!("unknown decision item {number}")))
}

fn send_answer(tx: &Transaction<'_>, decision: &Decision, now: i64) -> Result<i64, StoreError> {
    let payload = serde_json::to_value(&decision.answers)?;
    messages::insert(
        tx,
        &NewMessage {
            sender: Address::User,
            recipient: Address::Run(decision.run_id),
            run_id: Some(decision.run_id),
            kind: MessageType::Answer.as_str(),
            subject: &decision.title,
            body: "The user answered the decision.",
            thread: decision.message_seq,
            payload: Some(&payload),
            hop: 0,
            wake: true,
        },
        now,
    )
}

/// Cancels an open decision, restoring its paused tasks and marking its Inbox entry done.
///
/// # Errors
///
/// Rejects missing or closed decisions, or returns a storage failure.
pub fn cancel(tx: &Transaction<'_>, id: i64, now: i64) -> Result<Decision, StoreError> {
    let mut decision = open(tx, id)?;
    close(tx, &mut decision, DecisionStatus::Cancelled, now)?;
    Ok(decision)
}

fn close(
    tx: &Transaction<'_>,
    decision: &mut Decision,
    status: DecisionStatus,
    now: i64,
) -> Result<(), StoreError> {
    let mut query = tx.prepare(
        "SELECT DISTINCT t.id FROM tasks t JOIN decision_tasks d ON d.task_id = t.id
          WHERE d.decision_id = ?1 AND t.status = 'waiting_user'",
    )?;
    for task_id in collect(&mut query, [decision.id], |row| row.get::<_, i64>(0))? {
        let task = tasks::get(tx, task_id)?.ok_or_else(|| missing("task", task_id))?;
        let previous = task
            .resume_status
            .ok_or_else(|| invalid(format!("task {task_id} has no resume status")))?;
        let _restored = tasks::set_status(tx, &task, previous, None, None, now)?;
    }
    if let Some(inbox) = decision.inbox_id {
        let _finished = inbox::done(tx, inbox, now)?;
    }
    let version_bump = i64::from(status == DecisionStatus::Cancelled);
    let _changed = tx.execute(
        "UPDATE decisions SET status = ?2, updated_at = ?3, version = version + ?4 WHERE id = ?1",
        (decision.id, status.as_str(), now, version_bump),
    )?;
    decision.version += version_bump;
    decision.status = status;
    decision.updated_at = now;
    Ok(())
}

/// Lists decisions in a run, most recent first.
///
/// # Errors
///
/// Returns a storage error if the query fails.
pub fn list(
    tx: &Transaction<'_>,
    run_id: i64,
    include_closed: bool,
) -> Result<Vec<Decision>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {COLUMNS} FROM decisions WHERE run_id = ?1
                   AND (?2 OR status = 'open') ORDER BY id DESC"
    ))?;
    collect(&mut query, (run_id, include_closed), read)
}

/// A decision row for the coordinator's list, with a shortened title and no answers.
#[derive(Debug, serde::Serialize)]
pub struct DecisionSummary {
    /// Database identifier, also used as a page cursor.
    pub id: i64,
    run_id: i64,
    status: DecisionStatus,
    title: String,
    item_count: u32,
    created_at: i64,
    closed_at: Option<i64>,
}

/// Reads one page of decision summaries, most recent first and older than the cursor.
///
/// # Errors
///
/// Returns a storage error if the query fails.
pub fn summaries(
    tx: &Transaction<'_>,
    run_id: i64,
    include_closed: bool,
    before: Option<i64>,
    limit: u32,
) -> Result<Vec<DecisionSummary>, StoreError> {
    let mut query = tx.prepare(
        "SELECT id, run_id, status,
                COALESCE(NULLIF(title, ''), json_extract(items, '$[0].question'), ''),
                json_array_length(items), created_at,
                CASE WHEN status <> 'open' THEN updated_at END
           FROM decisions
          WHERE run_id = ?1 AND (?2 OR status = 'open') AND (?3 IS NULL OR id < ?3)
          ORDER BY id DESC LIMIT ?4",
    )?;
    collect(&mut query, (run_id, include_closed, before, limit), |row| {
        let title: String = row.get(3)?;
        Ok(DecisionSummary {
            id: row.get(0)?,
            run_id: row.get(1)?,
            status: row.get(2)?,
            title: title.chars().take(160).collect(),
            item_count: row.get(4)?,
            created_at: row.get(5)?,
            closed_at: row.get(6)?,
        })
    })
}

#[cfg(test)]
mod tests;
