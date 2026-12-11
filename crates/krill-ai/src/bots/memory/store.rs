//! Transactional storage for bot memory metadata and its pending work log queue.

use krill_protocol::errors::INVALID_PARAMS;
use rusqlite::{OptionalExtension, Row, Transaction};

use super::Section;
use krill_core::store::StoreError;

const SESSION_COLUMNS: &str =
    "id, bot_id, agent, session_id, transcript, kind, job_run_id, started_at, last_seen_at";
const PROPOSAL_COLUMNS: &str = r#"id, bot_id, section, op, "index", target_text, text, status, reason, created_at, decided_at"#;
const PROPOSAL_SECTIONS: &[(&str, Section)] =
    &[("pref", Section::Pref), ("process", Section::Process)];

/// Where an agent session ran.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SessionKind {
    /// An interactive Home Chat.
    Home,
    /// A scheduled job session.
    Job,
}

impl SessionKind {
    const VALUES: &'static [(&'static str, Self)] = &[("home", Self::Home), ("job", Self::Job)];

    fn as_str(self) -> &'static str {
        match self {
            Self::Home => "home",
            Self::Job => "job",
        }
    }
}

/// A known agent session for one bot.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct BotSession {
    /// Database identifier.
    pub id: i64,
    /// Identifier of the owning bot.
    pub bot_id: i64,
    /// Agent that owns the transcript.
    pub agent: String,
    /// Session identifier supplied by the agent.
    pub session_id: String,
    /// Path to the transcript when available.
    pub transcript: Option<String>,
    /// Whether the session ran Home Chat or a scheduled job.
    pub kind: SessionKind,
    /// Related job run when still available.
    pub job_run_id: Option<i64>,
    /// First time the session was recorded, in Unix milliseconds.
    pub started_at: i64,
    /// Most recent report, in Unix milliseconds.
    pub last_seen_at: i64,
}

/// Fields supplied when reporting an agent session.
#[derive(Clone, Copy, Debug)]
pub struct NewSession<'a> {
    /// Identifier of the owning bot.
    pub bot_id: i64,
    /// Agent that owns the transcript.
    pub agent: &'a str,
    /// Session identifier supplied by the agent.
    pub session_id: &'a str,
    /// Path to the transcript when available.
    pub transcript: Option<&'a str>,
    /// Whether the session ran Home Chat or a scheduled job.
    pub kind: SessionKind,
    /// Related job run when still available.
    pub job_run_id: Option<i64>,
}

/// A proposed edit to a rule item.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProposalOp {
    /// Insert a new item.
    Add,
    /// Replace an existing item.
    Replace,
    /// Remove an existing item.
    Remove,
}

impl ProposalOp {
    const VALUES: &'static [(&'static str, Self)] = &[
        ("add", Self::Add),
        ("replace", Self::Replace),
        ("remove", Self::Remove),
    ];

    fn as_str(self) -> &'static str {
        match self {
            Self::Add => "add",
            Self::Replace => "replace",
            Self::Remove => "remove",
        }
    }
}

/// Review state of a proposal.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProposalStatus {
    /// Waiting for approval.
    Pending,
    /// Applied after approval.
    Approved,
    /// Dismissed by the user.
    Rejected,
    /// Approval could not be applied.
    Conflict,
}

impl ProposalStatus {
    const VALUES: &'static [(&'static str, Self)] = &[
        ("pending", Self::Pending),
        ("approved", Self::Approved),
        ("rejected", Self::Rejected),
        ("conflict", Self::Conflict),
    ];

    fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Approved => "approved",
            Self::Rejected => "rejected",
            Self::Conflict => "conflict",
        }
    }
}

/// A stored proposal and its review state.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Proposal {
    /// Database identifier.
    pub id: i64,
    /// Identifier of the bot whose rules would change.
    pub bot_id: i64,
    /// Rule section to edit.
    pub section: Section,
    /// Proposed edit.
    pub op: ProposalOp,
    /// One-based index for replacing or removing an item.
    pub index: Option<i64>,
    /// Expected text of the original item.
    pub target_text: Option<String>,
    /// New item text for an addition or replacement.
    pub text: Option<String>,
    /// Current review state.
    pub status: ProposalStatus,
    /// Reason the proposal could not be applied, when recorded.
    pub reason: Option<String>,
    /// Creation timestamp in Unix milliseconds.
    pub created_at: i64,
    /// Decision timestamp in Unix milliseconds.
    pub decided_at: Option<i64>,
}

/// Fields used to submit a new pending proposal.
#[derive(Clone, Copy, Debug)]
pub struct NewProposal<'a> {
    /// Identifier of the bot whose rules would change.
    pub bot_id: i64,
    /// Rule section to edit.
    pub section: Section,
    /// Proposed edit.
    pub op: ProposalOp,
    /// One-based index for replacing or removing an item.
    pub index: Option<i64>,
    /// Expected text of the original item.
    pub target_text: Option<&'a str>,
    /// New item text for an addition or replacement.
    pub text: Option<&'a str>,
}

fn read_enum<T: Copy>(row: &Row<'_>, index: usize, variants: &[(&str, T)]) -> rusqlite::Result<T> {
    let value: &str = row.get_ref(index)?.as_str()?;
    variants
        .iter()
        .find_map(|&(name, variant)| (name == value).then_some(variant))
        .ok_or_else(|| {
            rusqlite::Error::InvalidColumnType(index, value.to_owned(), rusqlite::types::Type::Text)
        })
}

fn read_session(row: &Row<'_>) -> rusqlite::Result<BotSession> {
    Ok(BotSession {
        id: row.get(0)?,
        bot_id: row.get(1)?,
        agent: row.get(2)?,
        session_id: row.get(3)?,
        transcript: row.get(4)?,
        kind: read_enum(row, 5, SessionKind::VALUES)?,
        job_run_id: row.get(6)?,
        started_at: row.get(7)?,
        last_seen_at: row.get(8)?,
    })
}

fn read_proposal(row: &Row<'_>) -> rusqlite::Result<Proposal> {
    Ok(Proposal {
        id: row.get(0)?,
        bot_id: row.get(1)?,
        section: read_enum(row, 2, PROPOSAL_SECTIONS)?,
        op: read_enum(row, 3, ProposalOp::VALUES)?,
        index: row.get(4)?,
        target_text: row.get(5)?,
        text: row.get(6)?,
        status: read_enum(row, 7, ProposalStatus::VALUES)?,
        reason: row.get(8)?,
        created_at: row.get(9)?,
        decided_at: row.get(10)?,
    })
}

fn invalid(message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code: INVALID_PARAMS,
        message: message.into(),
    }
}

/// Records an agent session or updates its last report time and fills a missing transcript path.
///
/// # Errors
///
/// Returns a database error if the session cannot be written.
pub fn upsert_session(
    tx: &Transaction<'_>,
    new: &NewSession<'_>,
    now: i64,
) -> Result<BotSession, StoreError> {
    Ok(tx.query_row(
        &format!(
            "INSERT INTO bot_sessions (bot_id, agent, session_id, transcript, kind, job_run_id,
                                       started_at, last_seen_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)
             ON CONFLICT(bot_id, session_id) DO UPDATE SET
                last_seen_at = excluded.last_seen_at,
                transcript = COALESCE(bot_sessions.transcript, excluded.transcript)
             RETURNING {SESSION_COLUMNS}"
        ),
        (
            new.bot_id,
            new.agent,
            new.session_id,
            new.transcript,
            new.kind.as_str(),
            new.job_run_id,
            now,
        ),
        read_session,
    )?)
}

/// Lists a bot's most recently seen sessions at or after the optional lower time bound.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn recent_sessions(
    tx: &Transaction<'_>,
    bot_id: i64,
    since: Option<i64>,
    limit: usize,
) -> Result<Vec<BotSession>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {SESSION_COLUMNS} FROM bot_sessions
         WHERE bot_id = ?1 AND last_seen_at >= ?2
         ORDER BY last_seen_at DESC, id DESC LIMIT ?3"
    ))?;
    let limit = i64::try_from(limit).unwrap_or(i64::MAX);
    Ok(query
        .query_map((bot_id, since.unwrap_or(i64::MIN), limit), read_session)?
        .collect::<Result<_, _>>()?)
}

/// Looks up a specific session owned by this bot, including older sessions.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn get_session(
    tx: &Transaction<'_>,
    bot_id: i64,
    session: &str,
) -> Result<Option<BotSession>, StoreError> {
    Ok(tx
        .query_row(
            &format!(
                "SELECT {SESSION_COLUMNS} FROM bot_sessions WHERE bot_id = ?1 AND session_id = ?2"
            ),
            (bot_id, session),
            read_session,
        )
        .optional()?)
}

/// Replaces a transcript path if it still matches the path previously recorded.
///
/// # Errors
///
/// Returns a database error if the update fails.
pub fn relocate_transcript(
    tx: &Transaction<'_>,
    bot_id: i64,
    id: i64,
    previous: &str,
    path: &str,
) -> Result<(), StoreError> {
    tx.execute(
        "UPDATE bot_sessions SET transcript = ?1 WHERE bot_id = ?2 AND id = ?3 AND transcript = ?4",
        (path, bot_id, id, previous),
    )
    .map(drop)?;
    Ok(())
}

/// Stores a pending change to a bot's preferences or processes.
///
/// # Errors
///
/// Returns an error for the work log section or when the database rejects the proposal.
pub fn insert_proposal(
    tx: &Transaction<'_>,
    new: &NewProposal<'_>,
    now: i64,
) -> Result<Proposal, StoreError> {
    let section = PROPOSAL_SECTIONS
        .iter()
        .find_map(|&(name, section)| (section == new.section).then_some(name))
        .ok_or_else(|| invalid("작업 기록 절은 변경 제안의 대상이 될 수 없습니다."))?;
    Ok(tx.query_row(
        &format!(
            r#"INSERT INTO bot_memory_proposals (bot_id, section, op, "index", target_text, text, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7) RETURNING {PROPOSAL_COLUMNS}"#
        ),
        (new.bot_id, section, new.op.as_str(), new.index, new.target_text, new.text, now),
        read_proposal,
    )?)
}

/// Lists pending proposals in submission order, optionally filtering by bot.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn pending_proposals(
    tx: &Transaction<'_>,
    bot_id: Option<i64>,
) -> Result<Vec<Proposal>, StoreError> {
    let mut query = tx.prepare(&format!(
        "SELECT {PROPOSAL_COLUMNS} FROM bot_memory_proposals
         WHERE status = 'pending' AND (?1 IS NULL OR bot_id = ?1) ORDER BY id"
    ))?;
    Ok(query
        .query_map([bot_id], read_proposal)?
        .collect::<Result<_, _>>()?)
}

/// Records the final review status of a pending proposal.
///
/// # Errors
///
/// Returns an error if the status is pending, the proposal is absent or already decided,
/// or the database rejects the update.
pub fn decide_proposal(
    tx: &Transaction<'_>,
    id: i64,
    status: ProposalStatus,
    reason: Option<&str>,
    now: i64,
) -> Result<Proposal, StoreError> {
    if status == ProposalStatus::Pending {
        return Err(invalid(
            "메모리 제안에는 승인, 거절 또는 충돌 상태를 기록해야 합니다.",
        ));
    }
    tx.query_row(
        &format!(
            "UPDATE bot_memory_proposals SET status = ?2, reason = ?3, decided_at = ?4
             WHERE id = ?1 AND status = 'pending' RETURNING {PROPOSAL_COLUMNS}"
        ),
        (id, status.as_str(), reason, now),
        read_proposal,
    )
    .optional()?
    .ok_or_else(|| invalid(format!("대기 중인 {id}번 메모리 제안이 없습니다.")))
}

/// Returns the hash of the last document written by Krill, if any.
///
/// # Errors
///
/// Returns a database error if the query fails.
pub fn last_hash(tx: &Transaction<'_>, bot_id: i64) -> Result<Option<String>, StoreError> {
    Ok(tx
        .query_row(
            "SELECT last_hash FROM bot_memory_state WHERE bot_id = ?1",
            [bot_id],
            |row| row.get(0),
        )
        .optional()?)
}

/// Records the hash of the last document written by Krill.
///
/// # Errors
///
/// Returns a database error if the hash cannot be stored.
pub fn set_last_hash(tx: &Transaction<'_>, bot_id: i64, hash: &str) -> Result<(), StoreError> {
    tx.execute(
        "INSERT INTO bot_memory_state (bot_id, last_hash) VALUES (?1, ?2)
         ON CONFLICT(bot_id) DO UPDATE SET last_hash = excluded.last_hash",
        (bot_id, hash),
    )
    .map(drop)?;
    Ok(())
}

/// Queues an automatic work entry and returns the bot's queue length.
///
/// # Errors
///
/// Returns a database error if the insert or count fails.
pub fn queue_push(
    tx: &Transaction<'_>,
    bot_id: i64,
    line: &str,
    now: i64,
) -> Result<usize, StoreError> {
    tx.execute(
        "INSERT INTO bot_memory_queue (bot_id, line, created_at) VALUES (?1, ?2, ?3)",
        (bot_id, line, now),
    )
    .map(drop)?;
    let count: i64 = tx.query_row(
        "SELECT count(*) FROM bot_memory_queue WHERE bot_id = ?1",
        [bot_id],
        |row| row.get(0),
    )?;
    Ok(usize::try_from(count).map_err(|_| rusqlite::Error::IntegralValueOutOfRange(0, count))?)
}

/// Removes and returns the oldest queued lines in order, leaving up to `keep` lines.
///
/// # Errors
///
/// Returns a database error if the removal fails.
pub fn queue_take_overflow(
    tx: &Transaction<'_>,
    bot_id: i64,
    keep: usize,
) -> Result<Vec<String>, StoreError> {
    let keep = i64::try_from(keep).unwrap_or(i64::MAX);
    let mut query = tx.prepare(
        "DELETE FROM bot_memory_queue WHERE id IN (
             SELECT id FROM bot_memory_queue WHERE bot_id = ?1 ORDER BY id
             LIMIT (SELECT max(0, count(*) - ?2) FROM bot_memory_queue WHERE bot_id = ?1)
         ) RETURNING id, line",
    )?;
    let mut lines: Vec<(i64, String)> = query
        .query_map((bot_id, keep), |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    lines.sort_unstable_by_key(|&(id, _)| id);
    Ok(lines.into_iter().map(|(_, line)| line).collect())
}

/// Removes and returns all of a bot's queued lines in insertion order.
///
/// # Errors
///
/// Returns a database error if the removal fails.
pub fn queue_drain(tx: &Transaction<'_>, bot_id: i64) -> Result<Vec<String>, StoreError> {
    queue_take_overflow(tx, bot_id, 0)
}

#[cfg(test)]
mod tests {
    use super::{
        NewProposal, NewSession, ProposalOp, ProposalStatus, Section, SessionKind, decide_proposal,
        insert_proposal, last_hash, pending_proposals, queue_drain, queue_push,
        queue_take_overflow, recent_sessions, set_last_hash, upsert_session,
    };
    use crate::bots::inbox::{self, InboxKind, NewInbox};
    use krill_core::store::{Store, StoreError};
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicUsize, Ordering};

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn with_bot<T>(test: impl FnOnce(&rusqlite::Transaction<'_>) -> Result<T, StoreError>) -> T {
        let dir = TempDb(std::env::temp_dir().join(format!(
            "krill-memory-store-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        )));
        std::fs::create_dir_all(&dir.0).unwrap();
        let mut store = Store::open(&dir.0.join("session.db")).unwrap();
        store
            .write(|tx| {
                tx.execute_batch(
                    "INSERT INTO bots (name, display_name, role, agent, home, created_at)
                 VALUES ('web', 'Web', 'member', 'claude', '/web', 0),
                        ('api', 'API', 'member', 'codex', '/api', 0);",
                )?;
                test(tx)
            })
            .unwrap()
    }

    #[test]
    fn upsert_session_updates_last_seen() {
        with_bot(|tx| {
            let new = NewSession {
                bot_id: 1,
                agent: "claude",
                session_id: "s1",
                transcript: None,
                kind: SessionKind::Home,
                job_run_id: None,
            };
            let first = upsert_session(tx, &new, 100)?;
            let updated = upsert_session(
                tx,
                &NewSession {
                    transcript: Some("/s1.jsonl"),
                    ..new
                },
                200,
            )?;
            let latest = upsert_session(
                tx,
                &NewSession {
                    agent: "codex",
                    transcript: Some("/other.jsonl"),
                    kind: SessionKind::Job,
                    ..new
                },
                300,
            )?;
            assert_eq!(first.id, latest.id);
            assert_eq!(updated.transcript.as_deref(), Some("/s1.jsonl"));
            assert_eq!(latest.transcript, updated.transcript);
            assert_eq!(latest.started_at, 100);
            assert_eq!(latest.last_seen_at, 300);
            assert_eq!(latest.agent, "claude");
            assert_eq!(latest.kind, SessionKind::Home);
            let _unused = upsert_session(
                tx,
                &NewSession {
                    session_id: "s2",
                    ..new
                },
                400,
            )?;
            let _unused = upsert_session(tx, &NewSession { bot_id: 2, ..new }, 500)?;
            let sessions = recent_sessions(tx, 1, None, 2)?;
            assert_eq!(
                sessions
                    .iter()
                    .map(|session| session.session_id.as_str())
                    .collect::<Vec<_>>(),
                ["s2", "s1"]
            );
            assert_eq!(recent_sessions(tx, 1, Some(400), 2)?.len(), 1);
            assert_eq!(recent_sessions(tx, 1, None, 1)?.len(), 1);
            Ok(())
        });
    }

    #[test]
    fn queue_overflow_returns_oldest_first() {
        with_bot(|tx| {
            let _ = queue_push(tx, 2, "other bot", 9)?;
            for index in 0..510_usize {
                assert_eq!(queue_push(tx, 1, &index.to_string(), 10)?, index + 1);
            }
            assert_eq!(
                queue_take_overflow(tx, 1, 500)?,
                (0..10).map(|i| i.to_string()).collect::<Vec<_>>()
            );
            assert_eq!(queue_take_overflow(tx, 1, 500)?, Vec::<String>::new());
            assert_eq!(
                queue_drain(tx, 1)?,
                (10..510).map(|i| i.to_string()).collect::<Vec<_>>()
            );
            assert_eq!(queue_drain(tx, 1)?, Vec::<String>::new());
            assert_eq!(queue_drain(tx, 2)?, ["other bot"]);
            Ok(())
        });
    }

    #[test]
    fn inbox_accepts_bot_memory_kinds() {
        with_bot(|tx| {
            for (kind, stored) in [
                (InboxKind::BotMemory, "bot_memory"),
                (InboxKind::BotMemoryBroken, "bot_memory_broken"),
            ] {
                let item = inbox::push(
                    tx,
                    &NewInbox {
                        kind,
                        title: "Memory",
                        body: "",
                        ticket_id: None,
                        job_id: None,
                        agenda_id: None,
                        message_id: None,
                        bot: Some("web"),
                        decision_id: None,
                    },
                    10,
                )?;
                assert_eq!(kind.as_str(), stored);
                assert_eq!(inbox::get(tx, item.id)?.unwrap().kind, kind);
            }
            Ok(())
        });
    }

    #[test]
    fn proposal_decisions_and_hashes_are_persisted() {
        with_bot(|tx| {
            let new = NewProposal {
                bot_id: 1,
                section: Section::Process,
                op: ProposalOp::Replace,
                index: Some(2),
                target_text: Some("old"),
                text: Some("new"),
            };
            let first = insert_proposal(tx, &new, 20)?;
            let second = insert_proposal(tx, &NewProposal { bot_id: 2, ..new }, 21)?;
            assert_eq!(
                pending_proposals(tx, Some(1))?,
                std::slice::from_ref(&first)
            );
            assert_eq!(pending_proposals(tx, None)?.len(), 2);
            let conflict =
                decide_proposal(tx, first.id, ProposalStatus::Conflict, Some("changed"), 30)?;
            assert_eq!(conflict.status, ProposalStatus::Conflict);
            assert_eq!(conflict.reason.as_deref(), Some("changed"));
            assert_eq!(conflict.decided_at, Some(30));
            assert_eq!(conflict.index, Some(2));
            assert_eq!(conflict.target_text.as_deref(), Some("old"));
            assert_eq!(pending_proposals(tx, None)?, [second]);
            assert_eq!(last_hash(tx, 1)?, None);
            set_last_hash(tx, 1, "first")?;
            set_last_hash(tx, 1, "second")?;
            assert_eq!(last_hash(tx, 1)?.as_deref(), Some("second"));
            assert_eq!(last_hash(tx, 2)?, None);
            Ok(())
        });
    }
}
