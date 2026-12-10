use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, mpsc};
use std::thread;

use krill_core::bots::memory::store;
use krill_core::store::{StoreError, Transaction};
use krill_protocol::bots::Recall;
use krill_protocol::errors;
use krill_protocol::rpc::{Request, RpcError};
use serde_json::Value;

use super::{invalid, params, read, rpc_error, store_error, target, to_value};
use crate::bots::recall::{self, Query, Relocated, SESSION_CAP, Source};
use crate::runtime::diagnostic;
use crate::server::deferred::DeferredReply;
use crate::server::methods::{CallContext, Reply};
use crate::server::{Server, reject};
use crate::store_handle::StoreHandle;

const MAX_RECALLS: usize = 2;
static ACTIVE: AtomicUsize = AtomicUsize::new(0);

struct Slot;

impl Slot {
    fn acquire() -> Result<Self, RpcError> {
        ACTIVE
            .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |count| {
                (count < MAX_RECALLS).then_some(count + 1)
            })
            .map(|_| Self)
            .map_err(|_| {
                rpc_error(
                    -32005,
                    "다른 검색이 진행 중입니다. 잠시 뒤 다시 시도하세요.",
                )
            })
    }
}

impl Drop for Slot {
    fn drop(&mut self) {
        let _previous = ACTIVE.fetch_sub(1, Ordering::Relaxed);
    }
}

pub(in crate::server::methods) fn dispatch<'a>(
    server: &Server,
    context: &CallContext<'_>,
    request: Request,
) -> Reply<'a> {
    let result = start(server, context, request);
    Reply {
        deferred: result.is_ok(),
        result: result.map(|()| Value::Null),
        channel: None,
        stop: false,
    }
}

fn start(server: &Server, context: &CallContext<'_>, request: Request) -> Result<(), RpcError> {
    let args: Recall = params(request.params)?;
    let (_, bot) = target(server, args.key.caller.terminal, args.bot.as_deref(), false)?;
    let query = Query::new(
        &args.query,
        args.limit,
        args.since_ms,
        args.session,
        args.around_ms,
    )
    .ok_or_else(|| store_error(invalid("검색어나 문맥을 볼 세션과 시각을 지정하세요.")))?;
    let slot = Slot::acquire()?;
    let sources = read(server, |tx| sources(tx, bot.id, &query))?;
    let db = Arc::clone(&server.store);
    let lock = Arc::clone(&server.bot_memory);
    let deferred = context
        .sink
        .defer(request.id)
        .ok_or_else(|| rpc_error(-32005, "too_many"))?;
    let (send, receive) = mpsc::channel::<DeferredReply>();
    let worker = thread::Builder::new()
        .name("bot-recall".into())
        .spawn(move || {
            let _slot = slot;
            if let Ok(reply) = receive.recv() {
                let searched = recall::recall(&bot.home, &lock, &sources, &query);
                persist(&db, bot.id, &searched.relocated);
                reply.send(to_value(searched.result).map_err(store_error));
            }
        });
    match worker {
        Ok(_) => {
            if let Err(failed) = send.send(deferred) {
                failed.0.send(Err(worker_error()));
            }
        }
        Err(error) => {
            diagnostic(format_args!("cannot start bot recall: {error}"));
            deferred.send(Err(worker_error()));
        }
    }
    Ok(())
}

fn worker_error() -> RpcError {
    store_error(reject(
        errors::COMMAND_FAILED,
        "봇 메모리 검색을 시작하지 못했습니다.",
    ))
}

fn sources(tx: &Transaction<'_>, bot_id: i64, query: &Query) -> Result<Vec<Source>, StoreError> {
    let sessions = if let Some(session) = &query.session {
        store::get_session(tx, bot_id, session)?
            .into_iter()
            .collect()
    } else {
        store::recent_sessions(tx, bot_id, query.since, SESSION_CAP + 1)?
    };
    sessions.into_iter().map(|session| {
        let name: Option<String> = if let Some(run) = session.job_run_id {
            tx.query_row(
                "SELECT (SELECT jobs.name FROM job_runs JOIN jobs ON jobs.id = job_runs.job_id WHERE job_runs.id = ?1)",
                [run],
                |row| row.get(0),
            )?
        } else {
            None
        };
        Ok(Source::new(session, name.as_deref()))
    }).collect()
}

fn persist(db: &StoreHandle, bot_id: i64, moved: &[Relocated]) {
    if moved.is_empty() {
        return;
    }
    let saved = db.with(|db| {
        db.write(|tx| {
            for entry in moved {
                store::relocate_transcript(tx, bot_id, entry.id, &entry.previous, &entry.path)?;
            }
            Ok(())
        })
    });
    if let Err(error) = saved {
        diagnostic(format_args!(
            "cannot save relocated transcripts for bot {bot_id}: {error}"
        ));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recall_rejects_a_third_concurrent_search() {
        let first = Slot::acquire().unwrap();
        let second = Slot::acquire().unwrap();
        assert!(matches!(
            Slot::acquire(),
            Err(error) if error.code == -32005
                && error.message == "다른 검색이 진행 중입니다. 잠시 뒤 다시 시도하세요."
        ));
        drop(first);
        let replacement = Slot::acquire().unwrap();
        assert!(Slot::acquire().is_err());
        drop((second, replacement));
    }
}
