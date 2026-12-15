//! Ticket, agenda, scheduled job, Inbox and notify commands.

use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::process::{Command, Output};

use krill_protocol::bots::{
    AgendaListResult, AgendaResult, BotResult, InboxListResult, InboxResult, JobResult,
    JobRunsResult, TicketListResult, TicketResult, WireEventKind,
};
use serde_json::Value;

use super::fixture::{Fixture, json, json_result, text, until};

/// Runs `krill` as the user: outside any Krill terminal and with the test's bots folder.
pub(super) fn krill(f: &Fixture) -> Command {
    let mut cli = f.cli();
    let _ = cli
        .env_remove("KRILL_TERMINAL_ID")
        .env_remove("KRILL_JOB_ID")
        .env_remove("KRILL_BOTS_DIR");
    cli
}

fn run(f: &Fixture, args: &[&str]) -> String {
    text(krill(f).args(args).output().unwrap())
}

/// Returns the `--json` error code of a command that must fail.
pub(super) fn error_code(output: &Output) -> String {
    assert_eq!(output.status.code(), Some(1), "{output:?}");
    let response: Value = json(&String::from_utf8_lossy(&output.stdout));
    assert_eq!(response.get("ok"), Some(&Value::Bool(false)));
    response
        .pointer("/error/code")
        .and_then(Value::as_str)
        .unwrap()
        .to_owned()
}

/// Installs a stand-in `claude` that reports idle and stays open, and returns its `PATH`.
pub(super) fn fake_claude(f: &Fixture) -> String {
    let dir = f.home.join("bot-bin");
    fs::create_dir_all(&dir).unwrap();
    let script = dir.join("claude");
    fs::write(
        &script,
        "#!/bin/sh\nprintf '\\033]7501;state=idle\\007'\nexec /bin/cat\n",
    )
    .unwrap();
    fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
    format!("{}:/usr/bin:/bin", dir.display())
}

/// Creates a bot whose environment snapshot finds the stand-in agent.
pub(super) fn create_bot(f: &Fixture, path: &str, args: &[&str]) {
    let _created = text(
        krill(f)
            .env("PATH", path)
            .args(["bot", "create"])
            .args(args)
            .output()
            .unwrap(),
    );
}

#[test]
fn ticket_create_assign_comment_flow() {
    let f = Fixture::new();
    let created: TicketResult = json_result(&run(
        &f,
        &[
            "ticket",
            "create",
            "--title",
            "빌드 고치기",
            "--body",
            "CI가 깨졌다",
            "--priority",
            "high",
            "--json",
        ],
    ));
    let id = created.ticket.id.to_string();
    assert_eq!(created.ticket.created_by, "me");

    let assigned = run(&f, &["ticket", "assign", &id, "me"]);
    assert!(assigned.contains("Next: "), "{assigned}");
    let _comment = run(&f, &["ticket", "comment", &id, "먼저 로그를 보자"]);

    let shown: TicketResult = json_result(&run(&f, &["ticket", "show", &id, "--json"]));
    assert_eq!(shown.ticket.assignee.as_deref(), Some("me"));
    let kinds: Vec<_> = shown.events.iter().map(|event| event.kind).collect();
    assert_eq!(
        kinds,
        [
            WireEventKind::Status,
            WireEventKind::Assign,
            WireEventKind::Comment
        ]
    );
    assert_eq!(
        shown.events.last().unwrap().body.as_deref(),
        Some("먼저 로그를 보자")
    );

    let human = run(&f, &["ticket", "show", &id]);
    assert!(human.contains("빌드 고치기"), "{human}");
    assert!(human.contains("먼저 로그를 보자"), "{human}");

    // Assigning a bot wakes it, so it runs the stand-in agent rather than a real one.
    create_bot(&f, &fake_claude(&f), &["helper"]);
    let other: TicketResult = json_result(&run(
        &f,
        &[
            "ticket",
            "create",
            "--title",
            "남의 일",
            "--assignee",
            "helper",
            "--json",
        ],
    ));
    let mine: TicketListResult = json_result(&run(&f, &["ticket", "list", "--mine", "--json"]));
    let ids: Vec<_> = mine.tickets.iter().map(|ticket| ticket.id).collect();
    assert_eq!(ids, [created.ticket.id]);
    let _done = run(&f, &["ticket", "update", &id, "--status", "done"]);
    let open: TicketListResult = json_result(&run(&f, &["ticket", "list", "--json"]));
    let ids: Vec<_> = open.tickets.iter().map(|ticket| ticket.id).collect();
    assert_eq!(ids, [other.ticket.id]);
}

#[test]
fn times_use_configured_zone() {
    const ZONE: &str = "Pacific/Kiritimati";
    let f = Fixture::new();
    fs::write(
        f.home.join("config.toml"),
        format!("[user]\ntimezone = \"{ZONE}\"\n"),
    )
    .unwrap();
    let with_utc = |args: &[&str]| text(krill(&f).env("TZ", "UTC").args(args).output().unwrap());
    let created: TicketResult = json_result(&with_utc(&[
        "ticket",
        "create",
        "--title",
        "시간대",
        "--due",
        "today 10:00",
        "--json",
    ]));
    let zone = jiff::tz::TimeZone::get(ZONE).unwrap();
    let today = jiff::Timestamp::now()
        .to_zoned_datetime(zone.clone())
        .date();
    let expected = today
        .at(10, 0, 0, 0)
        .to_zoned_datetime(zone)
        .unwrap()
        .timestamp()
        .as_millisecond();
    assert_eq!(created.ticket.due_at, Some(expected));
    let shown = with_utc(&["ticket", "show", &created.ticket.id.to_string()]);
    assert!(shown.contains(&format!("due={today} 10:00")), "{shown}");
}

#[test]
fn agenda_update_moves_reminders_with_start() {
    let f = Fixture::new();
    let added: AgendaResult = json_result(&run(
        &f,
        &[
            "agenda",
            "add",
            "--title",
            "회의",
            "--at",
            "tomorrow 10:00",
            "--remind",
            "-15m",
            "--json",
        ],
    ));
    let id = added.item.id.unwrap().to_string();
    let moved: AgendaResult = json_result(&run(
        &f,
        &["agenda", "update", &id, "--at", "tomorrow 11:00", "--json"],
    ));
    assert_eq!(moved.item.starts_at, added.item.starts_at + 60 * 60 * 1000);
    assert_eq!(
        moved.item.reminders,
        [moved.item.starts_at - 15 * 60 * 1000]
    );
}

#[test]
fn agenda_today_lists_ticket_deadline() {
    let f = Fixture::new();
    let ticket: TicketResult = json_result(&run(
        &f,
        &[
            "ticket",
            "create",
            "--title",
            "보고서",
            "--due",
            "today 23:00",
            "--json",
        ],
    ));
    let added = run(
        &f,
        &[
            "agenda",
            "add",
            "--title",
            "회의",
            "--at",
            "today 10:00",
            "--remind",
            "-15m",
            "--json",
        ],
    );
    let added: AgendaResult = json_result(&added);
    assert_eq!(
        added.item.reminders,
        [added.item.starts_at - 15 * 60 * 1000]
    );

    let listed: AgendaListResult = json_result(&run(&f, &["agenda", "list", "--today", "--json"]));
    let titles: Vec<_> = listed
        .items
        .iter()
        .map(|item| item.title.as_str())
        .collect();
    assert_eq!(titles, ["회의", "보고서"]);
    let deadline = listed.items.last().unwrap();
    assert_eq!(deadline.ticket_id, Some(ticket.ticket.id));
    assert_eq!(Some(deadline.starts_at), ticket.ticket.due_at);

    let human = run(&f, &["agenda", "list", "--today"]);
    assert!(human.contains("보고서"), "{human}");
    assert!(human.contains("Next: "), "{human}");
}

#[test]
fn agenda_rejects_bad_time_without_daemon() {
    let f = Fixture::new();
    let output = krill(&f)
        .args(["agenda", "add", "--title", "회의", "--at", "someday"])
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(2));
    assert!(!f.paths.root.exists());
}

#[test]
fn job_create_from_job_session_fails() {
    let f = Fixture::new();
    let path = fake_claude(&f);
    create_bot(&f, &path, &["helper"]);
    let created: JobResult = json_result(&run(
        &f,
        &[
            "job",
            "create",
            "--bot",
            "helper",
            "--name",
            "hourly",
            "--schedule",
            "every 60m",
            "--prompt",
            "빌드를 확인해",
            "--json",
        ],
    ));
    let id = created.job.id.to_string();
    let _started = run(&f, &["job", "run", &id]);
    // The daemon knows a job session by the terminal of a running run, not by its environment.
    let mut terminal = None;
    until(|| {
        let runs: JobRunsResult = json_result(&run(&f, &["job", "runs", &id, "--json"]));
        terminal = runs.runs.first().and_then(|run| run.terminal);
        terminal.is_some()
    });
    let terminal = terminal.unwrap().to_string();
    let output = krill(&f)
        .env("KRILL_TERMINAL_ID", &terminal)
        .env("KRILL_JOB_ID", &id)
        .args([
            "job",
            "create",
            "--bot",
            "helper",
            "--name",
            "nested",
            "--schedule",
            "every 60m",
            "--prompt",
            "p",
            "--json",
        ])
        .output()
        .unwrap();
    assert_eq!(error_code(&output), "job_forbidden");
    let listed = run(&f, &["job", "list"]);
    assert!(listed.contains("hourly"), "{listed}");
    assert!(!listed.contains("nested"), "{listed}");
}

#[test]
fn inbox_done_hides() {
    let f = Fixture::new();
    let path = fake_claude(&f);
    create_bot(&f, &path, &["secretary", "--role", "secretary"]);
    let opened: BotResult = json_result(&text(
        krill(&f)
            .env("PATH", &path)
            .args(["bot", "open", "secretary", "--json"])
            .output()
            .unwrap(),
    ));
    let home = opened.bot.home_terminal.unwrap().to_string();
    let notified: InboxResult = json_result(&text(
        krill(&f)
            .env("KRILL_TERMINAL_ID", &home)
            .args([
                "notify",
                "--title",
                "브리핑",
                "--body",
                "오늘 할 일",
                "--json",
            ])
            .output()
            .unwrap(),
    ));
    let id = notified.item.id.to_string();
    let listed: InboxListResult = json_result(&run(&f, &["inbox", "list", "--json"]));
    assert!(listed.items.iter().any(|item| item.id == notified.item.id));
    let human = run(&f, &["inbox", "list"]);
    assert!(human.contains("브리핑"), "{human}");

    let _done = run(&f, &["inbox", "done", &id]);
    let listed: InboxListResult = json_result(&run(&f, &["inbox", "list", "--json"]));
    assert!(listed.items.iter().all(|item| item.id != notified.item.id));
    let all: InboxListResult = json_result(&run(&f, &["inbox", "list", "--all", "--json"]));
    let item = all.items.iter().find(|item| item.id == notified.item.id);
    assert!(item.unwrap().done_at.is_some());
}

#[test]
fn notify_from_shell_is_forbidden() {
    let f = Fixture::new();
    let shell = f.run("exec /bin/cat");
    for caller in [Some(shell.as_str()), None] {
        let mut command = krill(&f);
        let _ = command.args(["notify", "--title", "안녕", "--json"]);
        if let Some(caller) = caller {
            let _ = command.env("KRILL_TERMINAL_ID", caller);
        }
        let output = command.output().unwrap();
        assert_eq!(error_code(&output), "notify_forbidden");
    }
    let listed: InboxListResult = json_result(&run(&f, &["inbox", "list", "--all", "--json"]));
    assert_eq!(listed.items, []);
}

#[test]
fn ticket_evidence_and_confirm() {
    let f = Fixture::new();
    let created: TicketResult =
        json_result(&run(&f, &["ticket", "create", "--title", "근거", "--json"]));
    let id = created.ticket.id.to_string();
    assert!(run(&f, &["ticket", "show", &id]).contains("evidence=-\n"));

    let open_confirm = krill(&f)
        .args(["ticket", "confirm", &id, "--json"])
        .output()
        .unwrap();
    assert_eq!(error_code(&open_confirm), "ticket_invalid");

    let _done = run(&f, &["ticket", "update", &id, "--status", "done"]);
    assert!(run(&f, &["ticket", "show", &id]).contains("evidence=user\n"));
    let list = run(&f, &["ticket", "list", "--all"]);
    let mut lines = list.lines();
    assert_eq!(
        lines.next(),
        Some("번호\t상태\t근거\t우선순위\t담당\t마감\t제목")
    );
    assert!(
        lines.any(|line| line.starts_with(&format!("{id}\tdone\tuser\t"))),
        "{list}"
    );

    let again = krill(&f)
        .args(["ticket", "confirm", &id, "--json"])
        .output()
        .unwrap();
    assert_eq!(error_code(&again), "ticket_invalid");
}
