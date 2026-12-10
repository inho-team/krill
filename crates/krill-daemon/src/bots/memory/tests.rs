use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use krill_core::bots::inbox;
use krill_core::bots::memory::store;
use krill_core::bots::registry::{self, Bot, BotAgent, BotRole, NewBot};
use krill_protocol::paths::SessionPaths;

use super::{commit, prepare_flush, prepare_log};
use crate::store_handle::StoreHandle;

const HEADINGS: &str = "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n";
const STAMP: &str = "2026-12-10 14:02";
static NEXT: AtomicU64 = AtomicU64::new(0);

struct Temp(PathBuf);

impl Drop for Temp {
    fn drop(&mut self) {
        drop(fs::remove_dir_all(&self.0));
    }
}

fn fixture() -> (Temp, StoreHandle, Bot) {
    let temp = Temp(std::env::temp_dir().join(format!(
        "krill-memory-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    )));
    let paths = SessionPaths::at(temp.0.clone(), "memory");
    fs::create_dir_all(paths.db().parent().unwrap()).unwrap();
    let home = temp.0.join("web");
    fs::create_dir(&home).unwrap();
    fs::write(home.join("MEMORY.md"), "# 업무 선호도\n# 작업 기록\n").unwrap();
    let db = StoreHandle::new(&paths);
    let bot = db
        .with(|db| {
            db.write(|tx| {
                registry::create(
                    tx,
                    &NewBot {
                        name: "web",
                        display_name: "Web",
                        role: BotRole::Member,
                        agent: BotAgent::Claude,
                        model: None,
                        home: &home,
                        env: None,
                    },
                    1,
                )
            })
        })
        .unwrap();
    (temp, db, bot)
}

fn auto(db: &StoreHandle, bot: &Bot, text: &str) {
    let (edit, _) = prepare_log(db, bot, STAMP, text, true, 2).unwrap();
    let _updated = commit(db, &edit).unwrap();
}

#[test]
fn broken_file_refuses_commands_and_queues_auto_lines() {
    let (_temp, db, bot) = fixture();
    let path = bot.home.join("MEMORY.md");
    for line in ["one", "two", "three"] {
        auto(&db, &bot, line);
    }
    db.with(|db| {
        db.tx(|tx| {
            let items = inbox::list(tx, false)?;
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].kind, inbox::InboxKind::BotMemoryBroken);
            assert!(items[0].body.contains('3'));
            Ok(())
        })
    })
    .unwrap();
    assert_eq!(
        fs::read_to_string(&path).unwrap(),
        "# 업무 선호도\n# 작업 기록\n"
    );
    fs::write(&path, HEADINGS).unwrap();
    let edit = prepare_flush(&db, &bot, 3).unwrap().unwrap();
    let _updated = commit(&db, &edit).unwrap();
    let recorded = fs::read_to_string(path).unwrap();
    let entries: Vec<_> = recorded
        .lines()
        .filter_map(|line| line.strip_prefix("- 2026-12-10 14:02 "))
        .collect();
    assert_eq!(entries, ["one", "two", "three"]);
    db.with(|db| {
        db.write(|tx| {
            assert!(store::queue_drain(tx, bot.id)?.is_empty());
            assert!(inbox::list(tx, false)?.is_empty());
            assert!(inbox::list(tx, true)?[0].done_at.is_some());
            Ok(())
        })
    })
    .unwrap();
}

#[test]
fn queue_overflow_spills_to_archive_in_order() {
    let (_temp, db, bot) = fixture();
    for index in 0..505 {
        auto(&db, &bot, &index.to_string());
    }
    let archive = bot.home.join("memory/log-2026-12.md");
    let body = fs::read_to_string(&archive).unwrap();
    let lines: Vec<_> = body
        .lines()
        .map(|line| line.split_whitespace().last().unwrap())
        .collect();
    assert_eq!(lines, ["0", "1", "2", "3", "4"]);

    let path = bot.home.join("MEMORY.md");
    fs::write(&path, HEADINGS).unwrap();
    let edit = prepare_flush(&db, &bot, 3).unwrap().unwrap();
    let _updated = commit(&db, &edit).unwrap();
    let archive = fs::read_to_string(archive).unwrap();
    let memory = fs::read_to_string(path).unwrap();
    let entries: Vec<_> = archive
        .lines()
        .chain(memory.lines())
        .filter_map(|line| line.strip_prefix("- 2026-12-10 14:02 "))
        .map(|line| line.parse::<usize>().unwrap())
        .collect();
    assert_eq!(entries, (0..505).collect::<Vec<_>>());
}
