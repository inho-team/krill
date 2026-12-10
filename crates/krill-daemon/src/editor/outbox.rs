//! Connection-specific editor event queues.

use std::collections::{BTreeMap, VecDeque};
use std::io::{self, Write};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, PoisonError, Weak};

use krill_protocol::api::Event;

use crate::platform::Wake;

use super::ConnId;

const MAX_EVENTS: usize = 1024;
const MAX_BYTES: usize = 8 * 1024 * 1024;

type Queues = Mutex<BTreeMap<ConnId, Queue>>;

#[derive(Default)]
pub(crate) struct Outbox {
    queues: Arc<Queues>,
    next: AtomicU64,
}

pub(crate) struct OutboxSub {
    queues: Arc<Queues>,
    conn: ConnId,
    id: u64,
}

pub(crate) struct PausedOutbox {
    queues: Arc<Queues>,
    conn: ConnId,
}

struct Queue {
    wake: Weak<Wake>,
    events: VecDeque<(Arc<Event>, usize)>,
    bytes: usize,
    paused: bool,
    cursor: BTreeMap<u64, Cursor>,
}

struct Cursor {
    index: usize,
    missed: bool,
}

impl Outbox {
    pub(crate) fn register(&self, conn: ConnId, wake: Weak<Wake>) -> OutboxSub {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        let queue = queues.entry(conn).or_insert_with(|| Queue {
            wake,
            events: VecDeque::new(),
            bytes: 0,
            paused: false,
            cursor: BTreeMap::new(),
        });
        let _previous = queue.cursor.insert(
            id,
            Cursor {
                index: queue.events.len(),
                missed: false,
            },
        );
        OutboxSub {
            queues: Arc::clone(&self.queues),
            conn,
            id,
        }
    }

    pub(crate) fn send(&self, conn: ConnId, event: Event) -> bool {
        let size = event_size(&event);
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        queues
            .get_mut(&conn)
            .is_some_and(|queue| queue.push(Arc::new(event), size))
    }

    pub(crate) fn pause(&self, conn: ConnId) -> Option<PausedOutbox> {
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        queues.get_mut(&conn)?.paused = true;
        Some(PausedOutbox {
            queues: Arc::clone(&self.queues),
            conn,
        })
    }

    pub(crate) fn send_all(&self, conns: impl IntoIterator<Item = ConnId>, event: &Event) {
        let size = event_size(event);
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        let mut shared = None;
        for conn in conns {
            if let Some(queue) = queues.get_mut(&conn) {
                let event = shared.get_or_insert_with(|| Arc::new(event.clone()));
                let _sent = queue.push(Arc::clone(event), size);
            }
        }
    }
}

impl Queue {
    fn push(&mut self, event: Arc<Event>, size: usize) -> bool {
        let fits = self.events.len() < MAX_EVENTS && self.bytes.saturating_add(size) <= MAX_BYTES;
        if fits {
            self.bytes += size;
            self.events.push_back((event, size));
        } else {
            self.events.clear();
            self.bytes = 0;
            for cursor in self.cursor.values_mut() {
                cursor.index = 0;
                cursor.missed = true;
            }
        }
        if let Some(wake) = self.wake.upgrade() {
            wake.notify();
        }
        fits
    }

    fn discard_read(&mut self) {
        let count = self
            .cursor
            .values()
            .map(|cursor| cursor.index)
            .min()
            .unwrap_or(0);
        for (_, size) in self.events.drain(..count) {
            self.bytes -= size;
        }
        for cursor in self.cursor.values_mut() {
            cursor.index -= count;
        }
    }
}

impl OutboxSub {
    pub(crate) fn try_recv(&self) -> Option<Event> {
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        let queue = queues.get_mut(&self.conn).filter(|queue| !queue.paused)?;
        let cursor = queue.cursor.get_mut(&self.id)?;
        let event = Arc::clone(&queue.events.get(cursor.index)?.0);
        cursor.index += 1;
        queue.discard_read();
        drop(queues);
        Some(Arc::unwrap_or_clone(event))
    }

    pub(crate) fn missed(&self) -> bool {
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        queues
            .get_mut(&self.conn)
            .filter(|queue| !queue.paused)
            .and_then(|queue| queue.cursor.get_mut(&self.id))
            .is_some_and(|cursor| std::mem::take(&mut cursor.missed))
    }
}

impl Drop for PausedOutbox {
    fn drop(&mut self) {
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        let Some(queue) = queues.get_mut(&self.conn) else {
            return;
        };
        queue.paused = false;
        if let Some(wake) = queue.wake.upgrade() {
            wake.notify();
        }
    }
}

impl Drop for OutboxSub {
    fn drop(&mut self) {
        let mut queues = self.queues.lock().unwrap_or_else(PoisonError::into_inner);
        if let Some(queue) = queues.get_mut(&self.conn) {
            let _removed = queue.cursor.remove(&self.id);
            if queue.cursor.is_empty() {
                let _removed = queues.remove(&self.conn);
            } else {
                queue.discard_read();
            }
        }
    }
}

pub(crate) fn event_size(event: &Event) -> usize {
    let mut count = Size(1);
    serde_json::to_writer(&mut count, event).map_or(usize::MAX, |()| count.0)
}

struct Size(usize);

impl Write for Size {
    fn write(&mut self, bytes: &[u8]) -> io::Result<usize> {
        self.0 = self.0.saturating_add(bytes.len());
        Ok(bytes.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Weak;

    use krill_protocol::api::Event;

    use super::Outbox;
    use crate::editor::ConnId;

    #[test]
    fn send_reaches_only_the_registered_connection() {
        let outbox = Outbox::default();
        let one = outbox.register(ConnId(1), Weak::new());
        let two = outbox.register(ConnId(2), Weak::new());
        assert!(outbox.send(ConnId(1), Event::Missed));
        assert!(matches!(one.try_recv(), Some(Event::Missed)));
        assert!(two.try_recv().is_none());
    }

    #[test]
    fn unregistered_connection_drops_event() {
        assert!(!Outbox::default().send(ConnId(9), Event::Missed));
    }

    #[test]
    fn overflow_marks_missed() {
        let outbox = Outbox::default();
        let sub = outbox.register(ConnId(1), Weak::new());
        for _ in 0..1024 {
            assert!(outbox.send(ConnId(1), Event::Missed));
        }
        assert!(!outbox.send(ConnId(1), Event::Missed));
        assert!(sub.missed());
        assert!(sub.try_recv().is_none());
        assert!(!sub.missed());
        assert!(outbox.send(ConnId(1), Event::Missed));
    }

    #[test]
    fn dropping_sub_unregisters() {
        let outbox = Outbox::default();
        let sub = outbox.register(ConnId(1), Weak::new());
        drop(sub);
        assert!(!outbox.send(ConnId(1), Event::Missed));
    }
}
