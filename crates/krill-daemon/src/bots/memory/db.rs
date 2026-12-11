use krill_core::bots::inbox::{self, InboxKind, NewInbox};
use krill_core::bots::memory::store;
use krill_core::bots::registry::{self, Bot};
use krill_core::store::{StoreError, Transaction};

use super::{Changes, InboxChange, QUEUE_KEEP, Queue};
use crate::store_handle::StoreHandle;

pub(super) fn queued_bots(db: &StoreHandle) -> Result<Vec<Bot>, StoreError> {
    db.with(|db| db.tx(|tx| {
        let mut query = tx.prepare(
            "SELECT DISTINCT bots.name FROM bot_memory_queue JOIN bots ON bots.id = bot_memory_queue.bot_id",
        )?;
        let names = query.query_map([], |row| row.get::<_, String>(0))?;
        let mut bots = Vec::new();
        for name in names {
            if let Some(bot) = registry::get(tx, &name?)? {
                bots.push(bot);
            }
        }
        Ok(bots)
    }))
}

pub(super) fn queued(db: &StoreHandle, bot_id: i64) -> Result<Vec<String>, StoreError> {
    db.with(|db| {
        db.tx(|tx| {
            let mut query =
                tx.prepare("SELECT line FROM bot_memory_queue WHERE bot_id = ?1 ORDER BY id")?;
            Ok(query
                .query_map([bot_id], |row| row.get(0))?
                .collect::<Result<_, _>>()?)
        })
    })
}

pub(super) fn finish(
    changes: &Changes<'_>,
    tx: &Transaction<'_>,
) -> Result<Vec<InboxChange>, StoreError> {
    let mut ids = Vec::new();
    if let Some((before, after)) = &changes.hash {
        let bot = &changes.bot.name;
        let stored = store::last_hash(tx, changes.bot.id)?;
        if stored.is_some_and(|hash| hash != *before) {
            let title = format!("봇 {bot}의 MEMORY.md가 krill 밖에서 바뀌었습니다.");
            ids.push(InboxChange::Created(push(
                tx,
                InboxKind::Notify,
                Some(bot),
                &title,
                "",
                changes.now,
            )?));
        }
        store::set_last_hash(tx, changes.bot.id, after)?;
    }
    if let Some(id) = finish_queue(changes, tx)? {
        ids.push(id);
    }
    Ok(ids)
}

fn finish_queue(
    changes: &Changes<'_>,
    tx: &Transaction<'_>,
) -> Result<Option<InboxChange>, StoreError> {
    let bot = changes.bot;
    let body = match &changes.queue {
        Queue::Keep => return Ok(None),
        Queue::Drain => {
            drop(store::queue_drain(tx, bot.id)?);
            None
        }
        Queue::Add { line, reason, trim } => {
            let mut count = store::queue_push(tx, bot.id, line, changes.now)?;
            if *trim {
                count -= store::queue_take_overflow(tx, bot.id, QUEUE_KEEP)?.len();
            }
            Some(format!(
                "봇 {}의 작업 기록 {count}줄이 대기 중입니다. {reason}",
                bot.name
            ))
        }
    };
    sync_item(
        tx,
        InboxKind::BotMemoryBroken,
        Some(&bot.name),
        "봇 메모리 파일을 고쳐 주세요",
        body.as_deref(),
        changes.now,
    )
}

pub(crate) fn sync_proposal_item(
    tx: &Transaction<'_>,
    now: i64,
) -> Result<Option<InboxChange>, StoreError> {
    let count: i64 = tx.query_row(
        "SELECT count(*) FROM bot_memory_proposals WHERE status = 'pending'",
        [],
        |row| row.get(0),
    )?;
    let body = format!("봇 메모리 변경 제안 {count}건이 승인 대기 중입니다.");
    sync_item(
        tx,
        InboxKind::BotMemory,
        None,
        "봇 메모리 변경 제안",
        (count > 0).then_some(body.as_str()),
        now,
    )
}

fn sync_item(
    tx: &Transaction<'_>,
    kind: InboxKind,
    bot: Option<&str>,
    title: &str,
    body: Option<&str>,
    now: i64,
) -> Result<Option<InboxChange>, StoreError> {
    let mut query = tx.prepare(
        "SELECT id FROM inbox WHERE kind = ?1 AND bot IS ?2 AND done_at IS NULL ORDER BY id DESC LIMIT 1",
    )?;
    let open: Option<i64> = query
        .query_map((kind.as_str(), bot), |row| row.get(0))?
        .next()
        .transpose()?;
    match (open, body) {
        (Some(id), Some(body)) => {
            tx.execute("UPDATE inbox SET body = ?1 WHERE id = ?2", (body, id))
                .map(drop)?;
            Ok(Some(InboxChange::Updated(id)))
        }
        (Some(id), None) => {
            let _item = inbox::done(tx, id, now)?;
            Ok(Some(InboxChange::Updated(id)))
        }
        (None, Some(body)) => {
            push(tx, kind, bot, title, body, now).map(|id| Some(InboxChange::Created(id)))
        }
        (None, None) => Ok(None),
    }
}

fn push(
    tx: &Transaction<'_>,
    kind: InboxKind,
    bot: Option<&str>,
    title: &str,
    body: &str,
    now: i64,
) -> Result<i64, StoreError> {
    Ok(inbox::push(
        tx,
        &NewInbox {
            kind,
            title,
            body,
            ticket_id: None,
            job_id: None,
            agenda_id: None,
            message_id: None,
            bot,
            decision_id: None,
        },
        now,
    )?
    .id)
}
