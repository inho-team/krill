use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use krill_protocol::errors::{SEARCH_CANCELLED, SEARCH_TOO_MANY};
use krill_protocol::rpc::RpcError;
use serde_json::Value;

use crate::editor::{ConnId, EditorError};
use crate::server::DeferredReply;

use super::MAX_SEARCHES;

#[derive(Default)]
pub(crate) struct QuickSearches {
    active: Arc<Mutex<BTreeMap<ConnId, Slot>>>,
}

struct Slot {
    cancelled: Arc<AtomicBool>,
    latest: Option<Job>,
}

type Scan = Box<dyn FnOnce(&AtomicBool) -> Result<Value, RpcError> + Send>;

struct Job {
    scan: Scan,
    reply: DeferredReply,
}

impl QuickSearches {
    pub(crate) fn submit(&self, conn: ConnId, reply: DeferredReply, scan: Scan) {
        let job = Job { scan, reply };
        let mut active = self.active.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(slot) = active.get_mut(&conn) {
            slot.cancelled.store(true, Ordering::Release);
            if let Some(previous) = slot.latest.replace(job) {
                previous.reply.send(Err(superseded()));
            }
            return;
        }
        if active.len() >= MAX_SEARCHES {
            job.reply.send(Err(EditorError::code(
                SEARCH_TOO_MANY,
                "four ranked file searches are already running",
            )
            .into()));
            return;
        }
        let _prior = active.insert(
            conn,
            Slot {
                cancelled: Arc::new(AtomicBool::new(false)),
                latest: Some(job),
            },
        );
        let slots = Arc::clone(&self.active);
        if let Err(error) = thread::Builder::new()
            .name("editor-quick-open".into())
            .spawn(move || run(&slots, conn))
            && let Some(slot) = active.remove(&conn)
            && let Some(job) = slot.latest
        {
            job.reply.send(Err(EditorError::Io(error).into()));
        }
    }

    pub(crate) fn cancel(&self, conn: ConnId) {
        let mut active = self.active.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(slot) = active.get_mut(&conn) {
            slot.cancelled.store(true, Ordering::Release);
            if let Some(job) = slot.latest.take() {
                job.reply.send(Err(superseded()));
            }
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.active
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .is_empty()
    }
}

fn run(active: &Mutex<BTreeMap<ConnId, Slot>>, conn: ConnId) {
    while let Some((cancelled, Job { scan, reply })) = next(active, conn) {
        let result = scan(&cancelled);
        if cancelled.load(Ordering::Acquire) {
            reply.send(Err(superseded()));
        } else {
            reply.send(result);
        }
    }
}

fn next(active: &Mutex<BTreeMap<ConnId, Slot>>, conn: ConnId) -> Option<(Arc<AtomicBool>, Job)> {
    let mut active = active.lock().unwrap_or_else(PoisonError::into_inner);
    let slot = active.get_mut(&conn)?;
    if let Some(job) = slot.latest.take() {
        slot.cancelled.store(false, Ordering::Release);
        Some((Arc::clone(&slot.cancelled), job))
    } else {
        let _removed = active.remove(&conn);
        None
    }
}

fn superseded() -> RpcError {
    EditorError::code(SEARCH_CANCELLED, "ranked file search was superseded").into()
}
