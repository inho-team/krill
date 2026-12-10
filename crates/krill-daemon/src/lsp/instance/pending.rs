use std::collections::{BTreeMap, HashMap};
use std::time::Instant;

use crate::{editor::ConnId, server::DeferredReply};

#[derive(Default)]
pub(super) struct Pending {
    entries: HashMap<i64, Entry>,
    keys: BTreeMap<(ConnId, String), i64>,
}

pub(super) struct Entry {
    pub(super) key: (ConnId, String),
    pub(super) reply: DeferredReply,
    pub(super) deadline: Instant,
    pub(super) sent: bool,
    pub(super) prefer_apply_edit: bool,
}

impl Pending {
    pub(super) fn insert(&mut self, id: i64, entry: Entry) {
        let _previous = self.keys.insert(entry.key.clone(), id);
        let _previous = self.entries.insert(id, entry);
    }

    pub(super) fn id(&self, conn: ConnId, request: &str) -> Option<i64> {
        self.keys.get(&(conn, request.to_owned())).copied()
    }

    pub(super) fn remove(&mut self, id: i64) -> Option<Entry> {
        let entry = self.entries.remove(&id)?;
        let _removed = self.keys.remove(&entry.key);
        Some(entry)
    }

    pub(super) fn mark_sent(&mut self, id: i64) -> bool {
        let Some(entry) = self.entries.get_mut(&id) else {
            return false;
        };
        entry.sent = true;
        true
    }

    pub(super) fn for_conn(&self, conn: ConnId) -> Vec<i64> {
        self.keys
            .range((conn, String::new())..)
            .take_while(|((owner, _), _)| *owner == conn)
            .map(|(_, &id)| id)
            .collect()
    }

    pub(super) fn expired(&self, now: Instant) -> Vec<i64> {
        self.entries
            .iter()
            .filter(|(_, entry)| entry.deadline <= now)
            .map(|(&id, _)| id)
            .collect()
    }

    pub(super) fn next_deadline(&self) -> Option<Instant> {
        self.entries.values().map(|entry| entry.deadline).min()
    }

    pub(super) fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    pub(super) fn drain(&mut self) -> impl Iterator<Item = Entry> + '_ {
        self.keys.clear();
        self.entries.drain().map(|(_, entry)| entry)
    }

    pub(super) fn latest_requester(&self) -> Option<ConnId> {
        self.entries
            .iter()
            .filter(|(_, entry)| entry.sent)
            .max_by_key(|(id, entry)| (entry.deadline, entry.prefer_apply_edit, **id))
            .map(|(_, entry)| entry.key.0)
    }
}
