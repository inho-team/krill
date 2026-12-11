//! Scheduled job runner: claiming, launching, watching and finishing job sessions.

use std::fs;
use std::path::Path;
use std::thread;
use std::time::Duration;

use krill_core::store::Store;
use krill_protocol::rpc::RpcError;
use serde_json::{Value, json};

use super::super::wait_for;
use super::{Launcher, PERSON, inbox_items, next_event, unix_ms, user_key};

const HOUR: i64 = 60 * 60 * 1000;

fn job_call(
    client: &mut super::Client,
    caller: u64,
    (method, id): (&str, &str),
    mut params: Value,
) -> Result<Value, RpcError> {
    let _key = params.as_object_mut().unwrap().insert(
        "key".into(),
        json!({"caller": {"terminal": caller}, "request_id": id}),
    );
    client.request(&format!("bots.{method}"), params)
}

fn create_params(bot: &str, name: &str, notify: &str) -> Value {
    json!({"bot": bot, "name": name, "schedule": "every 60m", "prompt": "check the build",
        "cwd": null, "catch_up": true, "notify": notify})
}

/// Creates an hourly job for `alpha` as the person and returns its id.
fn create_job(fixture: &mut Launcher, name: &str, notify: &str) -> i64 {
    let created = job_call(
        &mut fixture.client,
        0,
        ("job_create", &format!("create-job-{name}")),
        create_params("alpha", name, notify),
    )
    .unwrap();
    created.pointer("/job/id").and_then(Value::as_i64).unwrap()
}

pub(super) fn store(fixture: &Launcher) -> Store {
    Store::open(&fixture.daemon.paths.db()).unwrap()
}

/// Moves a job's next occurrence to `at` and makes the daemon re-read due times.
pub(super) fn make_due(fixture: &mut Launcher, job: i64, at: i64) {
    store(fixture)
        .write(|tx| {
            let _rows = tx.execute("UPDATE jobs SET next_run_at = ?2 WHERE id = ?1", (job, at))?;
            Ok(())
        })
        .unwrap();
    let key = format!("due-{job}-{at}");
    let _resumed = job_call(
        &mut fixture.client,
        0,
        ("job_resume", &key),
        json!({"id": job}),
    )
    .unwrap();
}

/// Returns `(status, terminal, summary)` for each run of a job, newest first.
pub(super) fn runs(fixture: &mut Launcher, job: i64) -> Vec<(String, Option<u64>, Option<String>)> {
    let listed = fixture
        .client
        .call("bots.job_runs", json!({"id": job, "limit": null}));
    listed
        .get("runs")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .map(|run| {
            (
                run.get("status")
                    .and_then(Value::as_str)
                    .unwrap()
                    .to_owned(),
                run.get("terminal").and_then(Value::as_u64),
                run.get("summary")
                    .and_then(Value::as_str)
                    .map(str::to_owned),
            )
        })
        .collect()
}

pub(super) fn statuses(fixture: &mut Launcher, job: i64) -> Vec<String> {
    runs(fixture, job)
        .into_iter()
        .map(|(status, _, _)| status)
        .collect()
}

fn report(fixture: &mut Launcher, terminal: u64, body: &str) {
    let _reported = fixture
        .client
        .call("status.report", json!({"id": terminal, "body": body}));
}

/// Points the terminal's agent session at a transcript whose last assistant text is `text`.
fn transcript(fixture: &mut Launcher, terminal: u64, text: &str) {
    let path = fixture.daemon.home.join(format!("job-{terminal}.jsonl"));
    let lines = [
        json!({"type": "user", "message": {"role": "user", "content": "check the build"}}),
        json!({"type": "assistant", "message": {"role": "assistant",
            "content": [{"type": "text", "text": text}]}}),
    ];
    let body = lines
        .iter()
        .fold(String::new(), |body, line| body + &line.to_string() + "\n");
    fs::write(&path, body).unwrap();
    let _report = fixture.client.call(
        "agent.session.report",
        json!({"id": terminal, "session": {"agent": "claude",
            "session_id": format!("job-{terminal}"), "transcript": path}}),
    );
}

fn exited(fixture: &mut Launcher, terminal: u64) -> bool {
    let listed = fixture.client.call("ls", json!({}));
    listed
        .get("terms")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .find(|info| info.get("id").and_then(Value::as_u64) == Some(terminal))
        .is_none_or(|info| info.get("state") == Some(&json!("exited")))
}

/// Returns the quiet notes waiting for a bot that has no Home Chat yet, oldest first.
fn bot_notes(fixture: &Launcher, bot: &str) -> Vec<String> {
    store(fixture)
        .tx(|tx| {
            let mut query = tx.prepare(
                "SELECT body FROM messages WHERE recipient = ?1 AND wake = 0
                 ORDER BY sequence",
            )?;
            let bodies = query
                .query_map([format!("bot:{bot}")], |row| row.get(0))?
                .collect::<Result<_, _>>()?;
            Ok(bodies)
        })
        .unwrap()
}

fn write_config(home: &Path, text: &str) {
    fs::write(home.join("config.toml"), text).unwrap();
}

#[test]
fn wake_after_sleep_runs_once() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "hourly", "on_failure");
    // Six hourly occurrences passed while asleep: one runs, five are recorded as missed.
    make_due(&mut fixture, job, unix_ms() - 6 * HOUR + 60_000);
    wait_for(|| fixture.launches() == 1);
    wait_for(|| runs(&mut fixture, job).iter().any(|run| run.1.is_some()));
    thread::sleep(Duration::from_millis(1500));
    assert_eq!(fixture.launches(), 1);
    let listed = runs(&mut fixture, job);
    assert_eq!(listed.len(), 2, "{listed:?}");
    assert_eq!(listed[0], ("running".into(), Some(terminal), None));
    assert_eq!(
        listed[1],
        ("missed".into(), None, Some("5 missed runs".into()))
    );
    let args = fs::read_to_string(&fixture.log).unwrap();
    assert!(args.contains("--label job:alpha:hourly"), "{args}");
    assert!(args.contains("--prompt-file"), "{args}");
}

#[test]
fn previous_run_still_running_is_skipped() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let job = create_job(&mut fixture, "hourly", "on_failure");
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status) VALUES (?1, 0, 'running')",
                [job],
            )?;
            Ok(())
        })
        .unwrap();
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| statuses(&mut fixture, job).contains(&"skipped".to_owned()));
    assert_eq!(statuses(&mut fixture, job), ["skipped", "running"]);
    assert_eq!(fixture.launches(), 0);
}

#[test]
fn parallel_limit_queues_extra_runs() {
    let mut fixture = Launcher::start();
    write_config(&fixture.daemon.home, "[jobs]\nmax_parallel = 1\n");
    fixture.create("alpha", "member");
    let (first_terminal, _input, _ready) = fixture.silent_agent("first");
    let first = create_job(&mut fixture, "first", "on_failure");
    let second = create_job(&mut fixture, "second", "on_failure");
    let due = unix_ms() - 1000;
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute("UPDATE jobs SET next_run_at = ?1", [due])?;
            Ok(())
        })
        .unwrap();
    make_due(&mut fixture, first, due);
    wait_for(|| fixture.launches() == 1);
    thread::sleep(Duration::from_millis(1500));
    assert_eq!(fixture.launches(), 1);
    assert_eq!(statuses(&mut fixture, second), ["running"]);
    let (second_terminal, _input, _ready) = fixture.silent_agent("second");
    report(&mut fixture, first_terminal, "state=done");
    wait_for(|| fixture.launches() == 2);
    wait_for(|| statuses(&mut fixture, first) == ["ok"]);
    wait_for(|| runs(&mut fixture, second).first().and_then(|run| run.1) == Some(second_terminal));
}

#[test]
fn archiving_stops_home_chat_and_jobs() {
    let mut fixture = Launcher::start();
    write_config(&fixture.daemon.home, "[jobs]\nmax_parallel = 1\n");
    fixture.create("alpha", "member");
    let (home, _home_input) = fixture.agent_terminal("home");
    assert_eq!(fixture.open("alpha"), home);
    let (running, _input, _ready) = fixture.silent_agent("first");
    let first = create_job(&mut fixture, "first", "on_failure");
    let second = create_job(&mut fixture, "second", "on_failure");
    let due = unix_ms() - 1000;
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute("UPDATE jobs SET next_run_at = ?1", [due])?;
            Ok(())
        })
        .unwrap();
    make_due(&mut fixture, first, due);
    wait_for(|| runs(&mut fixture, first).first().and_then(|run| run.1) == Some(running));
    assert_eq!(statuses(&mut fixture, second), ["running"]);
    let archived = fixture.client.call(
        "bots.bot_archive",
        json!({"key": user_key("archive"), "name": "alpha"}),
    );
    assert!(archived["bot"]["archived_at"].is_number());
    wait_for(|| exited(&mut fixture, home));
    wait_for(|| exited(&mut fixture, running));
    wait_for(|| statuses(&mut fixture, second).first().map(String::as_str) == Some("skipped"));
    wait_for(|| statuses(&mut fixture, first).first().map(String::as_str) != Some("running"));
    assert_eq!(fixture.launches(), 2);
}

fn run_for_work_log(summary: &str) -> Launcher {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _, _) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "report", "never");
    let events = super::super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    transcript(&mut fixture, terminal, summary);
    report(&mut fixture, terminal, "state=done");
    wait_for_job_completion(&mut fixture, events, job);
    let finished = runs(&mut fixture, job);
    assert_eq!(
        finished.first().and_then(|run| run.2.as_deref()),
        Some(summary)
    );
    fixture
}

fn wait_for_job_completion(fixture: &mut Launcher, events: u32, job: i64) {
    loop {
        let event = next_event(&mut fixture.client, events, "job");
        if event.get("id").and_then(Value::as_i64) == Some(job)
            && event.get("status").and_then(Value::as_str) != Some("running")
        {
            assert_eq!(event.get("status").and_then(Value::as_str), Some("ok"));
            return;
        }
    }
}

#[test]
fn job_summary_lands_in_work_log() {
    let fixture = run_for_work_log("Build is green.\nSecond line is detail.");
    let log = fs::read_to_string(fixture.daemon.home.join("bots/alpha/MEMORY.md")).unwrap();
    assert_eq!(
        log.lines().last().and_then(|line| line.get(19..)),
        Some("[job report] Build is green."),
    );
}

#[test]
fn silent_job_leaves_no_work_log() {
    let fixture = run_for_work_log("[SILENT]");
    let log = fs::read_to_string(fixture.daemon.home.join("bots/alpha/MEMORY.md")).unwrap();
    assert_eq!(log, "");
}

#[test]
fn job_session_is_recorded_with_run() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _, _) = fixture.silent_agent("job");
    let events = super::super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let session_id = format!("job-{terminal}");
    let _early_report = fixture.client.call(
        "agent.session.report",
        json!({
            "id": terminal, "session": {"agent": "claude", "session_id": session_id}
        }),
    );
    let job = create_job(&mut fixture, "session", "never");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    wait_for(|| !super::known_bot_sessions(&fixture, "alpha").is_empty());
    let started = super::known_bot_sessions(&fixture, "alpha").pop().unwrap();
    let run_id = store(&fixture)
        .tx(|tx| {
            Ok(
                tx.query_row("SELECT id FROM job_runs WHERE job_id = ?1", [job], |row| {
                    row.get(0)
                })?,
            )
        })
        .unwrap();
    assert_eq!(started.job_run_id, Some(run_id));
    assert_eq!(started.session_id, session_id);
    assert_eq!(
        started.kind,
        krill_ai::bots::memory::store::SessionKind::Job
    );
    assert!(started.transcript.is_none());

    transcript(&mut fixture, terminal, "[SILENT]");
    let reported = super::known_bot_sessions(&fixture, "alpha").pop().unwrap();
    let path = fixture.daemon.home.join(format!("job-{terminal}.jsonl"));
    assert_eq!(reported.transcript.as_deref(), path.to_str());
    wait_for(|| unix_ms() > reported.last_seen_at);
    report(&mut fixture, terminal, "state=done");
    wait_for_job_completion(&mut fixture, events, job);
    let sessions = super::known_bot_sessions(&fixture, "alpha");
    assert_eq!(sessions.len(), 1);
    let ended = sessions.first().unwrap();
    assert_eq!(ended.id, started.id);
    assert_eq!(ended.started_at, started.started_at);
    assert_eq!(ended.job_run_id, Some(run_id));
    assert!(ended.last_seen_at > reported.last_seen_at);
    assert_eq!(ended.transcript.as_deref(), path.to_str());
}

#[test]
fn silent_result_is_not_posted() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "quiet", "always");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    transcript(&mut fixture, terminal, "[SILENT]");
    report(&mut fixture, terminal, "state=done");
    wait_for(|| statuses(&mut fixture, job) == ["ok"]);
    assert_eq!(runs(&mut fixture, job)[0].2.as_deref(), Some("[SILENT]"));
    assert_eq!(bot_notes(&fixture, "alpha"), Vec::<String>::new());
    assert_eq!(inbox_items(&mut fixture.client, true), Vec::<Value>::new());
}

#[test]
fn summary_is_noted_in_home_chat_and_notified() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "report", "always");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    transcript(&mut fixture, terminal, "Build is green.");
    report(&mut fixture, terminal, "state=done");
    wait_for(|| statuses(&mut fixture, job) == ["ok"]);
    assert_eq!(
        runs(&mut fixture, job)[0].2.as_deref(),
        Some("Build is green.")
    );
    let notes = bot_notes(&fixture, "alpha");
    assert_eq!(notes.len(), 1);
    assert!(notes[0].contains("Build is green."), "{notes:?}");
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "notify");
    assert_eq!(items[0]["job_id"], job);
}

#[test]
fn restart_marks_untracked_launch_uncertain() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let job = create_job(&mut fixture, "hourly", "never");
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status) VALUES (?1, 0, 'running')",
                [job],
            )?;
            Ok(())
        })
        .unwrap();
    let dead_job = create_job(&mut fixture, "dead", "never");
    let dead = fixture.daemon.run(&mut fixture.client, "exit 0");
    let dead = dead.as_u64().unwrap();
    wait_for(|| exited(&mut fixture, dead));
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status, terminal)
                 VALUES (?1, 0, 'running', ?2)",
                (dead_job, i64::try_from(dead).unwrap()),
            )?;
            Ok(())
        })
        .unwrap();
    fixture.restart();
    // A legacy row can have launched before its terminal was persisted.
    assert_eq!(
        runs(&mut fixture, job),
        [(
            "failed".into(),
            None,
            Some("daemon restarted before launch could be verified".into())
        )]
    );
    let shown = fixture
        .client
        .call("bots.job_show", json!({"key": user_key("s"), "id": job}));
    assert_eq!(shown["job"]["failure_streak"], 0);
    let wire = fixture
        .client
        .call("bots.job_runs", json!({"id": job, "limit": 10}));
    assert_eq!(wire["runs"][0]["launch_uncertain"], true);
    assert_eq!(
        runs(&mut fixture, dead_job),
        [("failed".into(), Some(dead), Some("daemon restarted".into()))]
    );
    assert_eq!(inbox_items(&mut fixture.client, true), Vec::<Value>::new());
}

#[test]
fn shutdown_skips_queued_runs() {
    let mut fixture = Launcher::start();
    write_config(&fixture.daemon.home, "[jobs]\nmax_parallel = 1\n");
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("first");
    let first = create_job(&mut fixture, "first", "on_failure");
    let second = create_job(&mut fixture, "second", "on_failure");
    let due = unix_ms() - 1000;
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute("UPDATE jobs SET next_run_at = ?1", [due])?;
            Ok(())
        })
        .unwrap();
    make_due(&mut fixture, first, due);
    wait_for(|| runs(&mut fixture, first).first().and_then(|run| run.1) == Some(terminal));
    assert_eq!(statuses(&mut fixture, second), ["running"]);
    fixture.restart();
    assert_eq!(
        runs(&mut fixture, second),
        [("skipped".into(), None, Some("daemon stopping".into()))]
    );
    // The started run survives the restart and is watched again.
    assert_eq!(statuses(&mut fixture, first), ["running"]);
    assert_eq!(inbox_items(&mut fixture.client, true), Vec::<Value>::new());
}

#[test]
fn job_session_cannot_create_jobs() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    fixture.create("beta", "member");
    let job = create_job(&mut fixture, "hourly", "never");
    let (job_terminal, _input) = fixture.agent_terminal("job");
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status, terminal)
                 VALUES (?1, 0, 'running', ?2)",
                (job, i64::try_from(job_terminal).unwrap()),
            )?;
            Ok(())
        })
        .unwrap();
    let error = job_call(
        &mut fixture.client,
        job_terminal,
        ("job_create", "nested"),
        create_params("alpha", "nested", "never"),
    )
    .unwrap_err();
    assert_eq!(error.message, "job_forbidden");

    let (home, _input) = fixture.agent_terminal("beta");
    assert_eq!(fixture.open("beta"), home);
    let error = job_call(
        &mut fixture.client,
        home,
        ("job_create", "other"),
        create_params("alpha", "other", "never"),
    )
    .unwrap_err();
    assert_eq!(error.message, "job_forbidden");
    let own = job_call(
        &mut fixture.client,
        home,
        ("job_create", "own"),
        json!({"bot": null, "name": "own", "schedule": "every 2h", "prompt": "p",
            "cwd": null, "catch_up": false, "notify": null}),
    )
    .unwrap();
    assert_eq!(own["job"]["bot"], "beta");
    assert_eq!(own["job"]["created_by"], "beta");
    let error = job_call(
        &mut fixture.client,
        home,
        ("job_pause", "pause"),
        json!({"id": job}),
    )
    .unwrap_err();
    assert_eq!(error.message, "job_forbidden");
}

#[test]
fn done_status_terminates_after_grace() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let events = super::super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let job = create_job(&mut fixture, "hourly", "never");
    make_due(&mut fixture, job, unix_ms() - 1000);
    let started = next_event(&mut fixture.client, events, "job");
    assert_eq!(started["id"], job);
    assert_eq!(started["status"], "running");
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    report(&mut fixture, terminal, "state=done");
    thread::sleep(Duration::from_millis(300));
    assert!(!exited(&mut fixture, terminal));
    let finished = next_event(&mut fixture.client, events, "job");
    assert_eq!(finished["status"], "ok");
    assert_eq!(finished["run"], started["run"]);
    wait_for(|| exited(&mut fixture, terminal));
    assert_eq!(statuses(&mut fixture, job), ["ok"]);
}

#[test]
fn blocked_job_reaches_inbox_without_stopping() {
    // Inactivity is 3 s; staying blocked for longer must not end the session. The margin
    // leaves time to report `blocked` after the launch under a loaded machine.
    let mut fixture = Launcher::start_with_timings("1000,3000");
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "hourly", "never");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    report(&mut fixture, terminal, "state=blocked");
    wait_for(|| !inbox_items(&mut fixture.client, false).is_empty());
    thread::sleep(Duration::from_millis(4500));
    assert!(!exited(&mut fixture, terminal));
    assert_eq!(statuses(&mut fixture, job), ["running"]);
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "job_blocked");
    report(&mut fixture, terminal, "state=done");
    wait_for(|| statuses(&mut fixture, job) == ["ok"]);
    wait_for(|| exited(&mut fixture, terminal));
}

#[test]
fn inactive_job_fails() {
    let mut fixture = Launcher::start_with_timings("60000,1000");
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "hourly", "on_failure");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| statuses(&mut fixture, job) == ["failed"]);
    let listed = runs(&mut fixture, job);
    assert_eq!(listed[0].1, Some(terminal));
    assert_eq!(
        listed[0].2.as_deref(),
        Some("no output or status change for 1 minute")
    );
    wait_for(|| exited(&mut fixture, terminal));
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "job_failed");
}

#[test]
fn exit_without_done_fails() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let stop = fixture.daemon.home.join("stop-job");
    let script = format!(
        "while [ ! -f '{}' ]; do /bin/sleep 0.05; done",
        stop.display()
    );
    let mut params = fixture.daemon.run_params(&script);
    let _agent = params
        .as_object_mut()
        .unwrap()
        .insert("agent".into(), json!("claude"));
    let terminal = fixture
        .client
        .call("run", params)
        .get("id")
        .and_then(Value::as_u64)
        .unwrap();
    fs::write(&fixture.next_id, terminal.to_string()).unwrap();
    let job = create_job(&mut fixture, "hourly", "never");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    fs::write(&stop, "").unwrap();
    wait_for(|| statuses(&mut fixture, job) == ["failed"]);
    assert_eq!(
        runs(&mut fixture, job)[0].2.as_deref(),
        Some("the agent exited before finishing")
    );
}

#[test]
fn missing_env_fails_run_with_inbox_item() {
    let mut fixture = Launcher::start();
    let _created = fixture.client.call(
        "bots.bot_create",
        json!({"key": user_key("c"), "name": "alpha", "display_name": null, "role": null,
            "agent": "claude", "model": null, "soul": null, "env": null}),
    );
    let job = create_job(&mut fixture, "hourly", "never");
    make_due(&mut fixture, job, unix_ms() - 1000);
    wait_for(|| statuses(&mut fixture, job) == ["failed"]);
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "env_missing");
    assert_eq!(fixture.launches(), 0);
}

#[test]
fn job_rpc_round_trip() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let job = create_job(&mut fixture, "hourly", "on_failure");
    let shown = fixture
        .client
        .call("bots.job_show", json!({"key": user_key("s"), "id": job}));
    assert_eq!(shown["job"]["name"], "hourly");
    assert_eq!(shown["job"]["notify"], "on_failure");
    let listed = fixture
        .client
        .call("bots.job_list", json!({"bot": "alpha"}));
    assert_eq!(listed["jobs"].as_array().unwrap().len(), 1);
    let paused = job_call(
        &mut fixture.client,
        PERSON,
        ("job_pause", "p"),
        json!({"id": job}),
    )
    .unwrap();
    assert_eq!(paused["job"]["enabled"], false);
    let all = job_call(&mut fixture.client, 0, ("job_pause_all", "pa"), json!({})).unwrap();
    assert_eq!(all["paused"], 0);
    let resumed = job_call(
        &mut fixture.client,
        0,
        ("job_resume", "r"),
        json!({"id": job}),
    )
    .unwrap();
    assert_eq!(resumed["job"]["enabled"], true);
    let _removed = job_call(&mut fixture.client, 0, ("job_rm", "rm"), json!({"id": job})).unwrap();
    let error = fixture
        .client
        .request("bots.job_show", json!({"key": user_key("s2"), "id": job}))
        .unwrap_err();
    assert_eq!(error.message, "job_not_found");
}

#[test]
fn run_now_launches_paused_job() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("job");
    let job = create_job(&mut fixture, "hourly", "never");
    let _paused = job_call(
        &mut fixture.client,
        0,
        ("job_pause", "p"),
        json!({"id": job}),
    )
    .unwrap();
    let started = job_call(
        &mut fixture.client,
        0,
        ("job_run", "run"),
        json!({"id": job}),
    )
    .unwrap();
    assert!(started["run_id"].as_i64().unwrap() > 0);
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    let error = job_call(
        &mut fixture.client,
        0,
        ("job_run", "again"),
        json!({"id": job}),
    )
    .unwrap_err();
    assert_eq!(error.message, "job_running");
}

/// Returns `(name, id)` for each job of a bot, in id order.
pub(super) fn bot_jobs(fixture: &mut Launcher, bot: &str) -> Vec<(String, i64)> {
    let listed = fixture.client.call("bots.job_list", json!({"bot": bot}));
    listed
        .get("jobs")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .map(|job| {
            (
                job.get("name").and_then(Value::as_str).unwrap().to_owned(),
                job.get("id").and_then(Value::as_i64).unwrap(),
            )
        })
        .collect()
}

#[test]
fn creating_secretary_adds_three_jobs() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    fixture.create("alpha", "member");
    assert_eq!(bot_jobs(&mut fixture, "alpha"), []);
    let jobs = bot_jobs(&mut fixture, "sec");
    let names: Vec<&str> = jobs.iter().map(|(name, _)| name.as_str()).collect();
    assert_eq!(names, ["look-around", "briefing", "wiki-curate"]);
    let look = fixture.client.call(
        "bots.job_show",
        json!({"key": user_key("l"), "id": jobs[0].1}),
    );
    assert_eq!(look["job"]["schedule_text"], "every 60m");
    assert_eq!(look["job"]["notify"], "on_failure");
    assert_eq!(look["job"]["created_by"], "me");
    assert!(look["job"]["next_run_at"].is_number());
    let brief = fixture.client.call(
        "bots.job_show",
        json!({"key": user_key("b"), "id": jobs[1].1}),
    );
    assert_eq!(brief["job"]["schedule_text"], "30 8 * * *");
    assert_eq!(brief["job"]["notify"], "never");
}

#[test]
fn secretary_look_around_writes_material_then_skips_unchanged() {
    let mut fixture = Launcher::start();
    // No quiet time, so the test does not depend on the hour it runs at.
    write_config(
        &fixture.daemon.home,
        "[user]\nquiet_hours = \"00:00-00:00\"\n",
    );
    fixture.create("sec", "secretary");
    let (terminal, _input, _ready) = fixture.silent_agent("look");
    let look = bot_jobs(&mut fixture, "sec")[0].1;
    make_due(&mut fixture, look, unix_ms() - 1000);
    wait_for(|| runs(&mut fixture, look).first().and_then(|run| run.1) == Some(terminal));
    let home = fixture.daemon.home.join("bots").join("sec");
    let material = fs::read_to_string(home.join("look-around.md")).unwrap();
    assert!(material.contains("## Unassigned tickets"), "{material}");
    assert!(material.contains("## Changed tickets"), "{material}");
    assert!(home.join(".look-around.digest").exists());
    let args = fs::read_to_string(&fixture.log).unwrap();
    assert!(args.contains("--label job:sec:look-around"), "{args}");
    report(&mut fixture, terminal, "state=done");
    wait_for(|| statuses(&mut fixture, look) == ["ok"]);

    make_due(&mut fixture, look, unix_ms() - 1000);
    // The new run is listed as running before the skip is recorded, so wait for the skip.
    wait_for(|| statuses(&mut fixture, look) == ["skipped", "ok"]);
    let listed = runs(&mut fixture, look);
    assert_eq!(listed[0].0, "skipped", "{listed:?}");
    assert_eq!(
        listed[0].2.as_deref(),
        Some("nothing changed since the last look-around")
    );
    assert_eq!(fixture.launches(), 1);
    assert_eq!(inbox_items(&mut fixture.client, true), Vec::<Value>::new());
}

/// Starts a daemon without quiet hours, so tests do not depend on the hour they run at.
fn start_without_quiet_hours() -> Launcher {
    let fixture = Launcher::start();
    write_config(
        &fixture.daemon.home,
        "[user]\nquiet_hours = \"00:00-00:00\"\n",
    );
    fixture
}

/// Runs a job on schedule to `ok` in the given agent terminal.
fn run_to_ok(fixture: &mut Launcher, job: i64, terminal: u64, runs_before: usize) {
    make_due(fixture, job, unix_ms() - 1000);
    wait_for(|| runs(fixture, job).first().and_then(|run| run.1) == Some(terminal));
    report(fixture, terminal, "state=done");
    wait_for(|| statuses(fixture, job).len() == runs_before + 1);
    wait_for(|| statuses(fixture, job).first().map(String::as_str) == Some("ok"));
}

#[test]
fn secretary_manual_look_around_runs_when_unchanged() {
    let mut fixture = start_without_quiet_hours();
    fixture.create("sec", "secretary");
    let look = bot_jobs(&mut fixture, "sec")[0].1;
    let (first, _input, _ready) = fixture.silent_agent("first");
    run_to_ok(&mut fixture, look, first, 0);
    make_due(&mut fixture, look, unix_ms() - 1000);
    wait_for(|| statuses(&mut fixture, look) == ["skipped", "ok"]);
    // Nothing changed, but a run started by hand always starts its session.
    let (second, _input, _ready) = fixture.silent_agent("second");
    let _started = job_call(
        &mut fixture.client,
        0,
        ("job_run", "manual"),
        json!({"id": look}),
    )
    .unwrap();
    wait_for(|| runs(&mut fixture, look).first().and_then(|run| run.1) == Some(second));
    assert_eq!(fixture.launches(), 2);
}

#[test]
fn secretary_failed_launch_saves_no_digest() {
    let mut fixture = start_without_quiet_hours();
    // Without a captured shell environment every launch fails.
    let _created = fixture.client.call(
        "bots.bot_create",
        json!({"key": user_key("c"), "name": "sec", "display_name": null, "role": "secretary",
            "agent": "claude", "model": null, "soul": null, "env": null}),
    );
    let look = bot_jobs(&mut fixture, "sec")[0].1;
    make_due(&mut fixture, look, unix_ms() - 1000);
    wait_for(|| statuses(&mut fixture, look) == ["failed"]);
    let home = fixture.daemon.home.join("bots").join("sec");
    assert!(home.join("look-around.md").exists());
    assert!(!home.join(".look-around.digest").exists());
    // With no saved digest the next run is tried again rather than skipped.
    make_due(&mut fixture, look, unix_ms() - 1000);
    wait_for(|| statuses(&mut fixture, look) == ["failed", "failed"]);
    assert_eq!(fixture.launches(), 0);
}

#[test]
fn secretary_briefing_writes_material_and_never_skips() {
    let mut fixture = start_without_quiet_hours();
    fixture.create("sec", "secretary");
    let brief = bot_jobs(&mut fixture, "sec")[1].1;
    let home = fixture.daemon.home.join("bots").join("sec");
    let (first, _input, _ready) = fixture.silent_agent("first");
    run_to_ok(&mut fixture, brief, first, 0);
    let material = fs::read_to_string(home.join("look-around.md")).unwrap();
    assert!(material.contains("## Agenda"), "{material}");
    assert!(!home.join(".look-around.digest").exists());
    let (second, _input, _ready) = fixture.silent_agent("second");
    run_to_ok(&mut fixture, brief, second, 1);
    assert_eq!(statuses(&mut fixture, brief), ["ok", "ok"]);
    assert_eq!(fixture.launches(), 2);
    let args = fs::read_to_string(&fixture.log).unwrap();
    assert!(args.contains("--label job:sec:briefing"), "{args}");
}

/// Sets `alpha`'s display name and environment as `caller`; returns `(display_name, env_names)`.
fn set_bot(fixture: &mut Launcher, caller: u64, marker: &str) -> (String, Value) {
    let set = job_call(
        &mut fixture.client,
        caller,
        ("bot_set", &format!("set-{marker}")),
        json!({"name": "alpha", "display_name": marker, "agent": null, "model": null,
            "soul": null, "env": [["PATH", "/usr/bin:/bin"], [marker, "1"]]}),
    )
    .unwrap();
    let name = set.pointer("/bot/display_name").and_then(Value::as_str);
    (
        name.unwrap().into(),
        set.pointer("/bot/env_names").unwrap().clone(),
    )
}

#[test]
fn agent_sessions_cannot_replace_bot_env() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let job = create_job(&mut fixture, "hourly", "never");
    let (job_terminal, _input) = fixture.agent_terminal("job");
    store(&fixture)
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status, terminal)
                 VALUES (?1, 0, 'running', ?2)",
                (job, i64::try_from(job_terminal).unwrap()),
            )?;
            Ok(())
        })
        .unwrap();
    let (home, _input) = fixture.agent_terminal("alpha");
    assert_eq!(fixture.open("alpha"), home);

    // Agent sessions change other fields, but the snapshot stays the person's.
    for (caller, marker) in [(home, "FROM_HOME"), (job_terminal, "FROM_JOB")] {
        let (name, env) = set_bot(&mut fixture, caller, marker);
        assert_eq!(name, marker);
        assert_eq!(env, json!(["PATH"]));
    }
    for (caller, marker) in [(PERSON, "FROM_TERMINAL"), (0, "FROM_USER")] {
        let (name, env) = set_bot(&mut fixture, caller, marker);
        assert_eq!(name, marker);
        assert_eq!(env, json!([marker, "PATH"]));
    }
}

#[test]
fn job_launcher_receives_the_run_id_before_launch() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (terminal, _input, _ready) = fixture.silent_agent("tagged");
    let job = create_job(&mut fixture, "tagged", "never");
    let cli = fixture.daemon.home.join("fake-krill");
    let env_log = fixture.daemon.home.join("launch-run-id");
    let old = fs::read_to_string(&cli).unwrap();
    fs::write(
        &cli,
        old.replacen(
            "#!/bin/sh\n",
            &format!(
                "#!/bin/sh\nprintf '%s' \"$KRILL_JOB_RUN_ID\" > '{}'\n",
                env_log.display()
            ),
            1,
        ),
    )
    .unwrap();
    let started = job_call(
        &mut fixture.client,
        0,
        ("job_run", "tagged-run"),
        json!({"id": job}),
    )
    .unwrap();
    wait_for(|| runs(&mut fixture, job).first().and_then(|run| run.1) == Some(terminal));
    let id = started["run_id"].as_i64().unwrap();
    assert_eq!(fs::read_to_string(env_log).unwrap(), id.to_string());
}

#[test]
fn restart_relaunches_only_recent_queued_runs() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let recent = create_job(&mut fixture, "recent", "never");
    let expired = create_job(&mut fixture, "expired", "never");
    let (terminal, _input, _ready) = fixture.silent_agent("recent");
    store(&fixture)
        .write(|tx| {
            let _recent = krill_ai::bots::jobs::start_now(tx, recent, unix_ms())?;
            let _old = krill_ai::bots::jobs::start_now(tx, expired, unix_ms() - HOUR)?;
            Ok(())
        })
        .unwrap();
    fixture.restart();
    wait_for(|| runs(&mut fixture, recent).first().and_then(|run| run.1) == Some(terminal));
    assert_eq!(fixture.launches(), 1);
    wait_for(|| statuses(&mut fixture, expired) == ["skipped"]);
}

#[test]
fn restart_adopts_the_terminal_of_a_launch_without_a_recorded_result() {
    use krill_ai::bots::jobs;

    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let job = create_job(&mut fixture, "recover-launch", "never");
    let run = store(&fixture)
        .write(|tx| {
            let claim = jobs::start_now(tx, job, unix_ms())?;
            jobs::begin_launch(tx, claim.run_id)?;
            Ok(claim.run_id)
        })
        .unwrap();
    let mut params = fixture.daemon.run_params("exec /bin/cat");
    params["label"] = json!("job:alpha:recover-launch");
    params["agent"] = json!("claude");
    params["env"] = json!([["KRILL_JOB_RUN_ID", run.to_string()]]);
    let terminal = fixture.client.call("run", params.clone())["id"]
        .as_u64()
        .unwrap();
    let replay = fixture.client.call("run", params);
    assert_eq!(replay["id"], terminal);
    assert_eq!(runs(&mut fixture, job)[0].1, None);
    fixture.restart();
    assert_eq!(runs(&mut fixture, job)[0].1, Some(terminal));
    assert_eq!(fixture.launches(), 0);
}
