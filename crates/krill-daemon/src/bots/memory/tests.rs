use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

use krill_ai::bots::inbox;
use krill_ai::bots::memory::store;
use krill_ai::bots::registry::{self, Bot, BotAgent, BotRole, NewBot};
use krill_protocol::paths::SessionPaths;

use super::{append_auto, commit, prepare_flush};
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
    let _updated = append_auto(db, bot, STAMP, text, 2).unwrap();
}

fn assert_one_queued(db: &StoreHandle, bot: &Bot, reason: &str) {
    let queued = super::db::queued(db, bot.id).unwrap();
    assert_eq!(queued, ["- 2026-12-10 14:02 queued work"]);
    db.with(|db| {
        db.tx(|tx| {
            let items = inbox::list(tx, false)?;
            assert_eq!(items.len(), 1);
            assert_eq!(items[0].kind, inbox::InboxKind::BotMemoryBroken);
            assert!(items[0].body.contains(reason), "{}", items[0].body);
            Ok(())
        })
    })
    .unwrap();
}

fn assert_queued_line_flushes(db: &StoreHandle, bot: &Bot) {
    let path = bot.home.join("MEMORY.md");
    fs::write(&path, HEADINGS).unwrap();
    let edit = prepare_flush(db, bot, 3).unwrap().unwrap();
    let _updated = commit(db, &edit).unwrap();
    assert_eq!(
        fs::read_to_string(path).unwrap(),
        format!("{HEADINGS}- {STAMP} queued work\n")
    );
    assert_eq!(super::db::queued(db, bot.id).unwrap(), Vec::<String>::new());
    db.with(|db| {
        db.tx(|tx| {
            assert_eq!(inbox::list(tx, false)?, []);
            Ok(())
        })
    })
    .unwrap();
}

#[test]
fn auto_line_is_queued_when_memory_is_not_utf8() {
    let (_temp, db, bot) = fixture();
    fs::write(bot.home.join("MEMORY.md"), [0xff]).unwrap();
    auto(&db, &bot, "queued work");
    assert_one_queued(&db, &bot, "UTF-8");
    assert_queued_line_flushes(&db, &bot);
}

#[test]
fn auto_line_is_queued_when_memory_path_is_a_directory() {
    let (_temp, db, bot) = fixture();
    let path = bot.home.join("MEMORY.md");
    fs::remove_file(&path).unwrap();
    fs::create_dir(&path).unwrap();
    auto(&db, &bot, "queued work");
    assert_one_queued(&db, &bot, "일반 파일");
    fs::remove_dir(&path).unwrap();
    assert_queued_line_flushes(&db, &bot);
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
            assert_eq!(store::queue_drain(tx, bot.id)?, Vec::<String>::new());
            assert_eq!(inbox::list(tx, false)?, Vec::<inbox::InboxItem>::new());
            assert!(inbox::list(tx, true)?[0].done_at.is_some());
            Ok(())
        })
    })
    .unwrap();
}

#[test]
fn flush_skips_lines_already_in_memory() {
    let (_temp, db, bot) = fixture();
    for line in ["already in memory", "already archived", "pending"] {
        auto(&db, &bot, line);
    }
    let memory = bot.home.join("MEMORY.md");
    let archive = bot.home.join("memory/log-2026-12.md");
    fs::create_dir(archive.parent().unwrap()).unwrap();
    let archived = format!("- {STAMP} already archived\r\n");
    fs::write(&archive, &archived).unwrap();
    fs::write(
        &memory,
        format!("{HEADINGS}- {STAMP} already in memory\n- 2026-12-10 14:01 pending\n"),
    )
    .unwrap();

    let edit = prepare_flush(&db, &bot, 3).unwrap().unwrap();
    let _updated = commit(&db, &edit).unwrap();

    assert_eq!(fs::read_to_string(archive).unwrap(), archived);
    assert_eq!(
        fs::read_to_string(memory).unwrap(),
        format!(
            "{HEADINGS}- {STAMP} already in memory\n- 2026-12-10 14:01 pending\n- {STAMP} pending\n"
        )
    );
    assert_eq!(
        super::db::queued(&db, bot.id).unwrap(),
        Vec::<String>::new()
    );
}

#[test]
fn queue_overflow_spills_to_archive_in_order() {
    let (_temp, db, bot) = fixture();
    let archive = bot.home.join("memory/log-2026-12.md");
    fs::create_dir(archive.parent().unwrap()).unwrap();
    fs::write(&archive, format!("- {STAMP} 0\n")).unwrap();
    for index in 0..505 {
        auto(&db, &bot, &index.to_string());
    }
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
