//! Hop counting for bot-to-bot mail, so reply loops stop at a fixed depth.

use rusqlite::{OptionalExtension, Transaction};

use super::registry;
use krill_core::store::StoreError;

/// The largest hop count a message may carry and still be delivered.
pub const HOP_LIMIT: u32 = 4;

/// Returns the hop count for a message sent from `sender_terminal`.
///
/// A human, a CLI call outside any terminal, or a non-bot terminal starts a chain at `0`.
/// A bot's Home Chat continues the chain: its hop is one more than the last message
/// delivered to (or read by) that terminal. A bot terminal that has received nothing is
/// speaking unprompted and starts at `1`.
///
/// # Errors
///
/// Returns a database error if a lookup fails.
pub fn next_hop(tx: &Transaction<'_>, sender_terminal: Option<i64>) -> Result<u32, StoreError> {
    let Some(terminal) = sender_terminal else {
        return Ok(0);
    };
    if registry::by_home_terminal(tx, terminal)?.is_none() {
        return Ok(0);
    }
    let last: Option<u32> = tx
        .query_row(
            "SELECT hop FROM messages
             WHERE recipient_terminal_id = ?1 AND (delivered_at IS NOT NULL OR read = 1)
             ORDER BY sequence DESC LIMIT 1",
            [terminal],
            |row| row.get(0),
        )
        .optional()?;
    Ok(last.map_or(1, |hop| hop.saturating_add(1)))
}

/// Returns whether a message with this hop count may still be sent.
#[must_use]
pub fn admit(hop: u32) -> bool {
    hop <= HOP_LIMIT
}

#[cfg(test)]
mod tests {
    use std::path::Path;
    use std::sync::atomic::{AtomicUsize, Ordering};

    use super::*;
    use crate::bots::registry::{BotAgent, BotRole, NewBot, create, set_home_terminal};
    use crate::orch::messages::{Address, NewMessage, insert, mark_pointer_delivered};
    use krill_core::store::Store;

    static NEXT: AtomicUsize = AtomicUsize::new(0);

    struct TempDb(std::path::PathBuf);

    impl Drop for TempDb {
        fn drop(&mut self) {
            drop(std::fs::remove_dir_all(&self.0));
        }
    }

    fn setup() -> (TempDb, Store) {
        let dir = std::env::temp_dir().join(format!(
            "krill-hop-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Store::open(&dir.join("session.db")).unwrap();
        (TempDb(dir), store)
    }

    fn add_bot(tx: &Transaction<'_>, terminal: i64) {
        let bot = NewBot {
            name: "web",
            display_name: "web",
            role: BotRole::Member,
            agent: BotAgent::Claude,
            model: None,
            home: Path::new("/home/krill"),
            env: None,
        };
        drop(create(tx, &bot, 1).unwrap());
        set_home_terminal(tx, "web", Some(terminal)).unwrap();
    }

    #[test]
    fn hop_increments_from_last_delivered() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                add_bot(tx, 7);
                assert_eq!(next_hop(tx, Some(7))?, 1);
                let message = NewMessage {
                    sender: Address::Terminal(9),
                    recipient: Address::Bot("web".into()),
                    run_id: None,
                    kind: "note",
                    subject: "s",
                    body: "b",
                    thread: None,
                    payload: None,
                    hop: 2,
                    wake: true,
                };
                let sequence = insert(tx, &message, 10)?;
                assert_eq!(next_hop(tx, Some(7))?, 1);
                let _done = mark_pointer_delivered(tx, 7, u64::try_from(sequence).unwrap(), 11)?;
                assert_eq!(next_hop(tx, Some(7))?, 3);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn human_hop_is_zero() {
        let (_dir, mut store) = setup();
        store
            .write(|tx| {
                add_bot(tx, 7);
                assert_eq!(next_hop(tx, None)?, 0);
                assert_eq!(next_hop(tx, Some(99))?, 0);
                Ok(())
            })
            .unwrap();
    }

    #[test]
    fn admit_rejects_over_limit() {
        assert!(!admit(5));
        assert!(admit(4));
        assert!(admit(0));
    }
}
