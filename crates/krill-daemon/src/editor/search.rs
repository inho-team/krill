//! Owns daemon-wide asynchronous search slots and cancellation.

use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, PoisonError};
use std::thread;

use krill_core::search::{self, TextQuery};
use krill_protocol::api::Event;
use krill_protocol::errors::SEARCH_TOO_MANY;

use crate::runtime::diagnostic;

use super::{ConnId, EditorError, Outbox};

pub(crate) const MAX_SEARCHES: usize = 4;

#[derive(Default)]
pub(crate) struct Searches {
    state: Arc<Mutex<State>>,
}

#[derive(Default)]
struct State {
    next: u64,
    active: BTreeMap<u64, Active>,
}

struct Active {
    conn: ConnId,
    cancelled: Arc<AtomicBool>,
}

impl Searches {
    pub(crate) fn start(
        &self,
        conn: ConnId,
        query: TextQuery,
        outbox: Arc<Outbox>,
    ) -> Result<u64, EditorError> {
        let cancelled = Arc::new(AtomicBool::new(false));
        let id = {
            let mut state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
            if state.active.len() >= MAX_SEARCHES {
                return Err(EditorError::code(
                    SEARCH_TOO_MANY,
                    "four editor searches are already running",
                ));
            }
            state.next = state.next.wrapping_add(1);
            let id = state.next;
            let _previous = state.active.insert(
                id,
                Active {
                    conn,
                    cancelled: Arc::clone(&cancelled),
                },
            );
            id
        };
        let slot = Slot {
            id,
            state: Arc::clone(&self.state),
        };
        let _thread = thread::Builder::new()
            .name("editor-search".into())
            .spawn(move || {
                let _slot = slot;
                run(id, conn, &query, &outbox, &cancelled);
            })?;
        Ok(id)
    }

    pub(crate) fn cancel(&self, conn: ConnId, id: u64) -> Result<(), EditorError> {
        let state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        let active = state
            .active
            .get(&id)
            .filter(|active| active.conn == conn)
            .ok_or(EditorError::NotFound)?;
        active.cancelled.store(true, Ordering::Release);
        Ok(())
    }

    pub(crate) fn cancel_conn(&self, conn: ConnId) {
        let state = self.state.lock().unwrap_or_else(PoisonError::into_inner);
        for active in state.active.values().filter(|active| active.conn == conn) {
            active.cancelled.store(true, Ordering::Release);
        }
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .active
            .is_empty()
    }
}

struct Slot {
    id: u64,
    state: Arc<Mutex<State>>,
}

impl Drop for Slot {
    fn drop(&mut self) {
        let _removed = self
            .state
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .active
            .remove(&self.id);
    }
}

fn run(id: u64, conn: ConnId, query: &TextQuery, outbox: &Outbox, cancelled: &AtomicBool) {
    let mut delivered = true;
    let result = search::text(query, cancelled, &mut |hits| {
        delivered = outbox.send(
            conn,
            Event::SearchHits {
                id,
                hits,
                done: false,
                truncated: false,
                incomplete: false,
            },
        );
        delivered
    });
    let (truncated, incomplete) = match result {
        Ok(end) => (end.truncated, end.incomplete || end.cancelled),
        Err(error) => {
            diagnostic(format_args!("cannot complete editor search: {error:?}"));
            (false, true)
        }
    };
    if delivered {
        let _sent = outbox.send(
            conn,
            Event::SearchHits {
                id,
                hits: Vec::new(),
                done: true,
                truncated,
                incomplete,
            },
        );
    }
}
