use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::thread;

use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{Client, Daemon, json, wait_for};

#[path = "bot_memory.rs"]
mod bot_memory;
#[path = "jobs.rs"]
mod jobs;
#[path = "wiki.rs"]
mod wiki;

fn key(id: &str) -> Value {
    json!({"caller": {"terminal": 1}, "request_id": id})
}

fn start(daemon: &mut Daemon) -> Client {
    daemon.start_configured("rpc-test", |command, home| {
        let _command = command.env("KRILL_BOTS_DIR", home.join("bots"));
    });
    daemon.client()
}

#[test]
fn bot_create_list_show_over_rpc() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let create = json!({"key": key("a"), "name": "web", "display_name": "Web",
        "role": null, "agent": "claude", "model": null,
        "soul": "# Web soul", "env": null});
    let created = client.call("bots.bot_create", create.clone());
    let home = daemon.home.join("bots").join("web");
    assert_eq!(created["bot"]["name"], "web");
    assert_eq!(created["bot"]["role"], "member");
    assert_eq!(created["bot"]["home"], json!(home));
    assert_eq!(
        fs::read_to_string(home.join("SOUL.md")).unwrap(),
        "# Web soul"
    );
    let instructions = fs::read_to_string(home.join("CLAUDE.md")).unwrap();
    assert!(instructions.contains("# Web soul"));
    assert!(home.join("MEMORY.md").exists() && !home.join("USER.md").exists());
    // The same request ID replays the recorded result.
    assert_eq!(client.call("bots.bot_create", create), created);

    let listed = client.call("bots.bot_list", json!({"include_archived": false}));
    assert_eq!(listed["bots"].as_array().unwrap().len(), 1);
    let shown = client.call("bots.bot_show", json!({"name": "web"}));
    assert_eq!(shown["bot"], created["bot"]);
}

#[test]
fn bot_env_values_stay_in_daemon() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let create = json!({"key": key("env"), "name": "web", "display_name": null,
        "role": null, "agent": "claude", "model": null, "soul": null,
        "env": [["ZED", "z"], ["PATH", "/usr/bin"], ["TOKEN", "secret-value-1"]]});
    let created = client.call("bots.bot_create", create.clone());
    assert_eq!(created["bot"]["env_names"], json!(["PATH", "TOKEN", "ZED"]));
    assert!(created["bot"].get("env").is_none());
    // A replay comes from the receipts table, which must not hold the values either.
    let replayed = client.call("bots.bot_create", create);
    let shown = client.call("bots.bot_show", json!({"name": "web"}));
    let listed = client.call("bots.bot_list", json!({"include_archived": true}));
    for result in [&created, &replayed, &shown, &listed] {
        assert!(!result.to_string().contains("secret-value-1"), "{result}");
    }

    let mut store = krill_core::store::Store::open(&daemon.paths.db()).unwrap();
    let (stored, receipts) = store
        .tx(|tx| {
            let bot = krill_ai::bots::registry::get(tx, "web")?.unwrap();
            let receipts: Vec<String> = tx
                .prepare("SELECT result FROM receipts")?
                .query_map([], |row| row.get(0))?
                .collect::<Result<_, _>>()?;
            Ok((bot.env, receipts))
        })
        .unwrap();
    assert!(
        stored
            .unwrap()
            .contains(&("TOKEN".into(), "secret-value-1".into()))
    );
    assert!(receipts.iter().all(|row| !row.contains("secret-value-1")));
}

#[test]
fn bot_set_and_archive_over_rpc() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let home = daemon.home.join("bots").join("web");
    let _created = client.call(
        "bots.bot_create",
        json!({"key": key("a"), "name": "web", "display_name": null,
            "role": null, "agent": "claude", "model": null,
            "soul": null, "env": null}),
    );
    let set = client.call(
        "bots.bot_set",
        json!({"key": key("b"), "name": "web", "display_name": "Website", "agent": "codex",
            "model": null, "soul": "# New soul", "env": null}),
    );
    assert_eq!(set["bot"]["display_name"], "Website");
    assert_eq!(set["bot"]["agent"], "codex");
    assert!(
        fs::read_to_string(home.join("AGENTS.md"))
            .unwrap()
            .contains("# New soul")
    );

    let archived = client.call("bots.bot_archive", json!({"key": key("c"), "name": "web"}));
    assert!(archived["bot"]["archived_at"].is_number());
    assert!(home.exists());
    let listed = client.call("bots.bot_list", json!({"include_archived": false}));
    assert_eq!(listed["bots"].as_array().unwrap(), &Vec::<Value>::new());
    let missing = client
        .request(
            "bots.bot_set",
            json!({"key": key("d"), "name": "web", "display_name": null,
                "agent": null, "model": null, "soul": null, "env": null}),
        )
        .unwrap_err();
    assert_eq!(missing.message, "bot_not_found");
}

#[test]
fn secretary_instructions_and_single_secretary() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let create = |id: &str, name: &str| {
        json!({"key": key(id), "name": name, "display_name": null, "role": "secretary",
            "agent": "claude", "model": null, "soul": null, "env": null})
    };
    let _first = client.call("bots.bot_create", create("a", "sec"));
    let text = fs::read_to_string(daemon.home.join("bots/sec/CLAUDE.md")).unwrap();
    assert!(text.contains("## Secretary duties"));
    let second = client
        .request("bots.bot_create", create("b", "sec2"))
        .unwrap_err();
    assert_eq!(second.message, "secretary_exists");
}

#[test]
fn bot_changes_publish_bot_events() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let events = super::channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let _created = client.call(
        "bots.bot_create",
        json!({"key": key("a"), "name": "web", "display_name": null, "role": null,
            "agent": "claude", "model": null, "soul": null, "env": null}),
    );
    assert_eq!(client.event(events), json!({"type": "bot", "name": "web"}));
    let _archived = client.call("bots.bot_archive", json!({"key": key("b"), "name": "web"}));
    assert_eq!(client.event(events), json!({"type": "bot", "name": "web"}));
}

/// A caller terminal that is no bot's Home Chat, standing for the person.
const PERSON: u64 = 999;

/// A daemon whose bot launcher is a fake `krill` script that logs its arguments and reports
/// the terminal id written to `next-id`.
struct Launcher {
    daemon: Daemon,
    client: Client,
    log: PathBuf,
    next_id: PathBuf,
}

impl Launcher {
    fn start() -> Self {
        Self::start_with_timings("1000,60000")
    }

    /// Starts with job timings `grace_ms,inactivity_ms`, kept across restarts.
    fn start_with_timings(timings: &str) -> Self {
        let mut daemon = Daemon::stopped();
        fs::write(daemon.home.join("job-timings"), timings).unwrap();
        let log = daemon.home.join("launches");
        let next_id = daemon.home.join("next-id");
        let script = daemon.home.join("fake-krill");
        let body = format!(
            "#!/bin/sh\necho \"$*\" >> '{}'\n/bin/sleep 1\nprintf '{{\"ok\":true,\"result\":{{\"id\":%s}}}}\\n' \"$(/bin/cat '{}')\"\n",
            log.display(),
            next_id.display()
        );
        fs::write(&script, body).unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o700)).unwrap();
        let client = Self::serve(&mut daemon);
        Self {
            daemon,
            client,
            log,
            next_id,
        }
    }

    /// Starts the daemon with the fake launcher and the saved job timings.
    fn serve(daemon: &mut Daemon) -> Client {
        let script = daemon.home.join("fake-krill");
        let timings = fs::read_to_string(daemon.home.join("job-timings")).unwrap();
        daemon.start_configured("rpc-test", |command, home| {
            let _command = command
                .env("KRILL_BOTS_DIR", home.join("bots"))
                .env("KRILL_TEST_LAUNCHER", &script)
                .env("KRILL_TEST_JOB_TIMINGS", &timings);
        });
        daemon.client()
    }

    /// Stops the daemon and starts it again in the same home.
    fn restart(&mut self) {
        self.daemon.sigterm();
        self.daemon.wait();
        self.client = Self::serve(&mut self.daemon);
    }

    fn create(&mut self, name: &str, role: &str) {
        let _created = self.client.call(
            "bots.bot_create",
            json!({"key": key(&format!("create-{name}")), "name": name, "display_name": null,
                "role": role, "agent": "claude", "model": null, "soul": null,
                "env": [["PATH", "/usr/bin:/bin"]]}),
        );
    }

    /// Starts an agent terminal that reports a status at once and records its input.
    fn agent_terminal(&mut self, name: &str) -> (u64, PathBuf) {
        let (id, input, ready) = self.silent_agent(name);
        fs::write(ready, "").unwrap();
        (id, input)
    }

    /// Starts an agent terminal that reports its first status only once the returned ready
    /// file exists, and makes it the next launch result.
    fn silent_agent(&mut self, name: &str) -> (u64, PathBuf, PathBuf) {
        let input = self.daemon.home.join(format!("{name}-input"));
        let ready = self.daemon.home.join(format!("{name}-ready"));
        let script = format!(
            "stty raw -echo; (while [ ! -f '{}' ]; do /bin/sleep 0.01; done; \
             printf '\\033]7501;state=idle\\007') & exec cat > '{}'",
            ready.display(),
            input.display()
        );
        let mut params = self.daemon.run_params(&script);
        let _agent = params
            .as_object_mut()
            .unwrap()
            .insert("agent".into(), json!("claude"));
        let id = self
            .client
            .call("run", params)
            .get("id")
            .and_then(Value::as_u64)
            .unwrap();
        wait_for(|| input.exists());
        fs::write(&self.next_id, id.to_string()).unwrap();
        (id, input, ready)
    }

    fn open(&mut self, name: &str) -> u64 {
        let opened = self.client.call(
            "bots.bot_open",
            json!({"key": key(&format!("open-{name}")), "name": name}),
        );
        opened
            .pointer("/bot/home_terminal")
            .and_then(Value::as_u64)
            .unwrap()
    }

    fn launches(&self) -> usize {
        fs::read_to_string(&self.log).map_or(0, |text| text.lines().count())
    }
}

fn send(
    client: &mut Client,
    caller: u64,
    id: &str,
    to: &str,
    body: &str,
) -> Result<Value, RpcError> {
    client.request(
        "bots.bot_send",
        json!({"key": {"caller": {"terminal": caller}, "request_id": id}, "to": to, "body": body}),
    )
}

fn input_contains(path: &Path, text: &str) -> bool {
    fs::read(path).is_ok_and(|bytes| {
        bytes
            .windows(text.len())
            .any(|window| window == text.as_bytes())
    })
}

#[test]
fn concurrent_messages_relaunch_once() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, input) = fixture.agent_terminal("web");
    let senders: Vec<_> = ["first", "second"]
        .into_iter()
        .map(|body| {
            let mut client = fixture.daemon.client();
            thread::spawn(move || send(&mut client, PERSON, body, "web", body).unwrap())
        })
        .collect();
    for sender in senders {
        let _sent = sender.join().unwrap();
    }
    assert_eq!(fixture.launches(), 1);
    let args = fs::read_to_string(&fixture.log).unwrap();
    assert!(
        args.contains("agent launch --agent claude --cwd "),
        "{args}"
    );
    assert!(args.contains("--label bot:web"), "{args}");
    wait_for(|| {
        input_contains(&input, "[from me]\nfirst") && input_contains(&input, "[from me]\nsecond")
    });
    wait_for(|| input_contains(&input, "\x1b[201~\r"));
    let shown = fixture.client.call("bots.bot_show", json!({"name": "web"}));
    assert_eq!(shown["bot"]["home_terminal"].as_u64(), Some(terminal));
}

#[test]
fn member_cannot_message_member() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    fixture.create("api", "member");
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let error = send(&mut fixture.client, terminal, "a", "api", "hi").unwrap_err();
    assert_eq!(error.message, "bot_send_forbidden");
}

fn orch_key(caller: u64, id: &str) -> Value {
    json!({"caller": {"terminal": caller}, "request_id": id})
}

fn orch_send(client: &mut Client, caller: u64, id: &str, to: &str) -> Result<Value, RpcError> {
    client.request(
        "orch.send",
        json!({"key": orch_key(caller, id), "to": to, "kind": "note", "subject": "s",
            "body": "b", "task_id": null, "dispatch_id": null, "outcome": null}),
    )
}

fn assert_bot_send_hint(result: Result<Value, RpcError>) {
    let error = result.unwrap_err();
    assert_eq!(error.message, "invalid_params");
    let detail = error.data.as_ref().and_then(|data| data["detail"].as_str());
    assert!(
        detail.is_some_and(|detail| detail.contains("krill bot send web")),
        "{error:?}"
    );
}

#[test]
fn orchestration_mail_cannot_reach_a_bot() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let client = &mut fixture.client;
    assert_bot_send_hint(orch_send(client, PERSON, "s1", "bot:web"));
    assert_bot_send_hint(orch_send(client, PERSON, "s2", &format!("term:{terminal}")));
    assert_bot_send_hint(client.request(
        "orch.ask",
        json!({"key": orch_key(PERSON, "a1"), "question": "q", "to": format!("term:{terminal}")}),
    ));
    // A question the Home Chat asked over orchestration cannot be answered back into it.
    let asked = client.call(
        "orch.ask",
        json!({"key": orch_key(terminal, "a2"), "question": "q", "to": format!("term:{PERSON}")}),
    );
    let id = asked["sequence"].as_i64().unwrap();
    assert_bot_send_hint(client.request(
        "orch.reply",
        json!({"key": orch_key(PERSON, "r1"), "id": id, "body": "answer"}),
    ));
    let sent = orch_send(client, terminal, "s3", &format!("term:{PERSON}")).unwrap();
    assert!(sent["sequence"].as_i64().is_some());
}

/// A terminal standing for an orchestration worker; mail does not need it to exist.
const WORKER: u64 = 777;

/// Records a run coordinated by `coordinator` with one dispatch bound to [`WORKER`].
fn bind_worker_run(fixture: &Launcher, coordinator: u64) -> (i64, i64) {
    use krill_ai::orch::{dispatches, runs, tasks};
    let coordinator = u32::try_from(coordinator).unwrap();
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    store
        .tx(|tx| {
            let run = runs::create(tx, coordinator, "objective", 1)?;
            let task = tasks::create(
                tx,
                &tasks::NewTask {
                    run_id: run.id,
                    title: "t",
                    spec: "s",
                    deps: &[],
                    kind: None,
                    fence: None,
                },
                1,
            )?;
            let dispatch = dispatches::create(
                tx,
                &dispatches::NewDispatch {
                    task_id: task.id,
                    agent: krill_protocol::api::AgentKind::Claude,
                    retry_of: None,
                    keep_open: false,
                    spec: "s",
                    kind: None,
                    slot: None,
                    slot_index: None,
                    promote: false,
                    promote_allowed: false,
                    mode: dispatches::Mode::Worker,
                },
                1,
            )?;
            let worker = dispatches::WorkerIdentity {
                terminal_id: u32::try_from(WORKER).unwrap(),
                holder_pid: 1,
            };
            let bound = dispatches::bind_worker(
                tx,
                dispatch.id,
                worker,
                None,
                &dispatches::Placement::default(),
                1,
            )?;
            Ok((run.id, bound.id))
        })
        .unwrap()
}

fn worker_mail(client: &mut Client, id: &str, kind: &str) -> Result<Value, RpcError> {
    client.request(
        "orch.send",
        json!({"key": orch_key(WORKER, id), "to": null, "kind": kind, "subject": "s",
            "body": "b", "task_id": null, "dispatch_id": null, "outcome": null}),
    )
}

#[test]
fn worker_mail_reaches_a_coordinating_bot() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let (run, dispatch) = bind_worker_run(&fixture, terminal);
    let client = &mut fixture.client;
    for (id, kind) in [("w1", "status"), ("w2", "escalation")] {
        let sent = worker_mail(client, id, kind).unwrap();
        assert!(sent["sequence"].as_i64().is_some(), "{kind}: {sent}");
    }
    let explicit = orch_send(client, WORKER, "w3", &format!("run:{run}")).unwrap();
    assert!(explicit["sequence"].as_i64().is_some());
    let asked = client
        .request(
            "orch.ask",
            json!({"key": orch_key(WORKER, "w4"), "question": "q", "to": null}),
        )
        .unwrap();
    assert!(asked["sequence"].as_i64().is_some());
    // The bot asks its worker, and the worker's answer goes back into the Home Chat.
    let question = client.call(
        "orch.ask",
        json!({"key": orch_key(terminal, "b1"), "question": "q",
            "to": format!("dispatch:{dispatch}")}),
    );
    let id = question["sequence"].as_i64().unwrap();
    let answer = client
        .request(
            "orch.reply",
            json!({"key": orch_key(WORKER, "w5"), "id": id, "body": "answer"}),
        )
        .unwrap();
    assert!(answer["sequence"].as_i64().is_some());
    // Naming the bot itself still has to go through `bot send`.
    assert_bot_send_hint(orch_send(client, WORKER, "w6", "bot:web"));
}

#[test]
fn bot_run_does_not_open_the_home_chat_to_others() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let (run, _dispatch) = bind_worker_run(&fixture, terminal);
    let client = &mut fixture.client;
    assert_bot_send_hint(orch_send(client, PERSON, "p1", &format!("term:{terminal}")));
    assert_bot_send_hint(orch_send(client, PERSON, "p2", &format!("run:{run}")));
    assert_bot_send_hint(client.request(
        "orch.ask",
        json!({"key": orch_key(PERSON, "p3"), "question": "q", "to": format!("run:{run}")}),
    ));
}

#[test]
fn hop_over_limit_goes_to_inbox() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let (terminal, _input) = fixture.agent_terminal("sec");
    assert_eq!(fixture.open("sec"), terminal);
    let events = super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    // A person starts the chain at hop 0; each message from the Home Chat adds one.
    let sent = send(&mut fixture.client, PERSON, "h0", "sec", "start").unwrap();
    assert_eq!(sent["hop"], 0);
    wait_read(&mut fixture.client, 1);
    for hop in 1..=4 {
        let id = format!("h{hop}");
        let sent = send(&mut fixture.client, terminal, &id, "sec", "again").unwrap();
        assert_eq!(sent["hop"], hop);
        wait_read(&mut fixture.client, hop + 1);
    }
    let refused = send(&mut fixture.client, terminal, "h5", "sec", "too far").unwrap();
    assert_eq!(refused["hop"], 5);
    let inbox = refused["inbox_id"].as_i64().unwrap();
    loop {
        let event = fixture.client.event(events);
        if event["type"] == "inbox" {
            assert_eq!(event["id"], inbox);
            break;
        }
    }
    assert_eq!(fixture.launches(), 1);
}

fn wait_read(client: &mut Client, count: usize) {
    wait_for(|| read_flags(client, "sec") == vec![true; count]);
}

/// Returns the read flag of every message in the bot's Home Chat mailbox.
fn read_flags(client: &mut Client, bot: &str) -> Vec<bool> {
    let mail = client.call(
        "orch.inbox",
        json!({"recipient": format!("bot:{bot}"), "after": 0, "limit": 100}),
    );
    mail.get("messages")
        .and_then(Value::as_array)
        .unwrap()
        .iter()
        .map(|message| message.get("read") == Some(&json!(true)))
        .collect()
}

fn user_key(id: &str) -> Value {
    json!({"caller": {"terminal": 0}, "request_id": id})
}

#[test]
fn user_caller_zero_creates_and_sends_idempotently() {
    let mut fixture = Launcher::start();
    let create = json!({"key": user_key("c"), "name": "web", "display_name": null,
        "role": null, "agent": "claude", "model": null, "soul": null,
        "env": [["PATH", "/usr/bin:/bin"]]});
    let created = fixture.client.call("bots.bot_create", create.clone());
    assert_eq!(fixture.client.call("bots.bot_create", create), created);
    let (_terminal, input) = fixture.agent_terminal("web");
    let sent = send(&mut fixture.client, 0, "s", "web", "hello").unwrap();
    assert_eq!(sent.get("hop"), Some(&json!(0)));
    assert_eq!(
        send(&mut fixture.client, 0, "s", "web", "hello").unwrap(),
        sent
    );
    wait_for(|| input_contains(&input, "[from me]\nhello"));
    assert_eq!(fixture.launches(), 1);
    wait_for(|| read_flags(&mut fixture.client, "web") == [true]);
}

#[test]
fn home_chat_waits_for_first_agent_status() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (_terminal, input, ready) = fixture.silent_agent("web");
    let _sent = send(&mut fixture.client, PERSON, "s", "web", "early").unwrap();
    thread::sleep(std::time::Duration::from_millis(1500));
    assert!(!input_contains(&input, "early"));
    assert_eq!(read_flags(&mut fixture.client, "web"), [false]);
    fs::write(ready, "").unwrap();
    wait_for(|| input_contains(&input, "[from me]\nearly"));
    wait_for(|| read_flags(&mut fixture.client, "web") == [true]);
}

#[test]
fn send_without_env_snapshot_is_queued() {
    let mut fixture = Launcher::start();
    let _created = fixture.client.call(
        "bots.bot_create",
        json!({"key": key("c"), "name": "web", "display_name": null, "role": null,
            "agent": "claude", "model": null, "soul": null, "env": null}),
    );
    let sent = send(&mut fixture.client, PERSON, "s", "web", "later").unwrap();
    let next = sent.get("next").and_then(Value::as_str).unwrap();
    assert!(next.starts_with("Queued"), "{next}");
    assert!(next.contains("krill bot set web --refresh-env"), "{next}");
    assert!(sent.get("message_id").and_then(Value::as_i64).unwrap() > 0);
    assert_eq!(fixture.launches(), 0);
}

fn ticket_call(
    client: &mut Client,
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

fn new_ticket(client: &mut Client, caller: u64, id: &str, extra: &Value) -> Value {
    let mut params = json!({"title": "Fix login", "body": null, "assignee": null,
        "due_at": null, "priority": null, "watchers": []});
    for (name, value) in extra.as_object().unwrap() {
        let _old = params
            .as_object_mut()
            .unwrap()
            .insert(name.clone(), value.clone());
    }
    ticket_call(client, caller, ("ticket_create", id), params).unwrap()
}

fn finish_ticket(client: &mut Client, id: &str, assignee: &str, status: &str) -> Value {
    let ticket = new_ticket(
        client,
        0,
        &format!("create-{id}"),
        &json!({"assignee": assignee}),
    );
    let update = json!({
        "id": ticket.pointer("/ticket/id").unwrap(), "status": status, "blocked_reason": "needs a key"
    });
    let result = ticket_call(client, 0, ("ticket_update", id), update.clone()).unwrap();
    let replay = ticket_call(client, 0, ("ticket_update", id), update).unwrap();
    assert_eq!(replay, result);
    result
}

#[test]
fn ticket_done_and_blocked_land_in_assignee_log() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let done = finish_ticket(&mut fixture.client, "done", "web", "done");
    let blocked = finish_ticket(&mut fixture.client, "blocked", "web", "blocked");
    assert_eq!(done["ticket"]["status"], "done");
    assert_eq!(blocked["ticket"]["status"], "blocked");
    let memory = fixture.daemon.home.join("bots/web/MEMORY.md");
    let document = fs::read_to_string(&memory).unwrap();
    let entries: Vec<_> = document
        .lines()
        .filter_map(|line| line.get(19..))
        .filter(|body| body.starts_with("[ticket "))
        .collect();
    assert_eq!(
        entries,
        [
            "[ticket #1 done] Fix login",
            "[ticket #2 blocked] Fix login — needs a key"
        ]
    );

    fs::remove_file(&memory).unwrap();
    fs::create_dir(&memory).unwrap();
    let still_done = finish_ticket(&mut fixture.client, "memory-io-failure", "web", "done");
    assert_eq!(still_done["ticket"]["status"], "done");
}

#[test]
fn ticket_to_user_assignee_leaves_no_log() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let ticket = new_ticket(
        &mut fixture.client,
        0,
        "user-ticket",
        &json!({
            "assignee": "me", "watchers": ["web"],
        }),
    );
    let updated = ticket_call(
        &mut fixture.client,
        0,
        ("ticket_update", "done"),
        json!({
            "id": ticket["ticket"]["id"], "status": "done",
        }),
    )
    .unwrap();
    assert_eq!(updated["ticket"]["status"], "done");
    assert_eq!(
        fs::read_to_string(fixture.daemon.home.join("bots/web/MEMORY.md")).unwrap(),
        ""
    );
}

#[test]
fn ticket_done_by_user_reports_user_evidence() {
    let mut fixture = Launcher::start();
    let ticket = new_ticket(&mut fixture.client, 0, "create", &json!({}));
    assert!(ticket["ticket"].get("evidence").is_none());
    let done = ticket_call(
        &mut fixture.client,
        0,
        ("ticket_update", "done"),
        json!({"id": ticket["ticket"]["id"], "status": "done"}),
    )
    .unwrap();
    assert_eq!(done["ticket"]["evidence"], "user");
}

#[test]
fn ticket_confirm_after_bot_done() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let ticket = new_ticket(
        &mut fixture.client,
        0,
        "create",
        &json!({"assignee": "web"}),
    );
    let id = ticket["ticket"]["id"].clone();
    let done = ticket_call(
        &mut fixture.client,
        terminal,
        ("ticket_update", "done"),
        json!({"id": id, "status": "done"}),
    )
    .unwrap();
    assert_eq!(done["ticket"]["evidence"], "reported");

    let forbidden = ticket_call(
        &mut fixture.client,
        terminal,
        ("ticket_confirm", "bot-confirm"),
        json!({"id": id}),
    )
    .unwrap_err();
    assert_eq!(forbidden.message, "ticket_forbidden");

    let confirmed = ticket_call(
        &mut fixture.client,
        0,
        ("ticket_confirm", "confirm"),
        json!({"id": id}),
    )
    .unwrap();
    assert_eq!(confirmed["ticket"]["evidence"], "user");
    assert_eq!(confirmed["events"][0]["body"], "evidence:user");
    let shown = fixture
        .client
        .request("bots.ticket_show", json!({"id": id}))
        .unwrap();
    assert_eq!(shown["ticket"]["evidence"], "user");
}

#[test]
fn startup_flushes_repaired_queue() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let memory = fixture.daemon.home.join("bots/web/MEMORY.md");
    let broken = "# 업무 선호도\n# 작업 기록\n";
    fs::write(&memory, broken).unwrap();
    let _updated = finish_ticket(&mut fixture.client, "queued", "web", "done");
    assert_eq!(fs::read_to_string(&memory).unwrap(), broken);
    let items = inbox_items(&mut fixture.client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "bot_memory_broken");
    fs::write(&memory, "# 업무 선호도\n\n# 업무 프로세스\n\n# 작업 기록\n").unwrap();
    fixture.restart();
    let text = fs::read_to_string(&memory).unwrap();
    assert_eq!(text.matches("[ticket #1 done] Fix login").count(), 1);
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
    fixture.restart();
    assert_eq!(fs::read_to_string(memory).unwrap(), text);
}

fn known_bot_sessions(
    fixture: &Launcher,
    name: &str,
) -> Vec<krill_ai::bots::memory::store::BotSession> {
    jobs::store(fixture)
        .tx(|tx| {
            let bot = krill_ai::bots::registry::get(tx, name)?.unwrap();
            krill_ai::bots::memory::store::recent_sessions(tx, bot.id, None, 10)
        })
        .unwrap()
}

#[test]
fn home_chat_session_is_recorded() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let events = super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let mut args =
        json!({"id": terminal, "session": {"agent": "claude", "session_id": "web-home"}});
    let _first_report = fixture.client.call("agent.session.report", args.clone());
    let mut first = known_bot_sessions(&fixture, "web");
    assert_eq!(first.len(), 1);
    let first = first.pop().unwrap();
    assert_eq!(first.session_id, "web-home");
    assert_eq!(first.kind, krill_ai::bots::memory::store::SessionKind::Home);
    assert_eq!(first.agent, "claude");
    assert!(first.transcript.is_none());
    assert_eq!(
        next_event(&mut fixture.client, events, "bot")["name"],
        "web"
    );

    let path = fixture.daemon.home.join("home-transcript.jsonl");
    fs::write(&path, "").unwrap();
    args["session"]["transcript"] = json!(path);
    wait_for(|| unix_ms() > first.last_seen_at);
    let _second_report = fixture.client.call("agent.session.report", args);
    let mut sessions = known_bot_sessions(&fixture, "web");
    assert_eq!(sessions.len(), 1);
    let second = sessions.pop().unwrap();
    assert_eq!(second.id, first.id);
    assert_eq!(second.started_at, first.started_at);
    assert!(second.last_seen_at > first.last_seen_at);
    assert_eq!(second.transcript.as_deref(), path.to_str());
    let shown = fixture.client.call("bots.bot_show", json!({"name": "web"}));
    assert_eq!(shown["bot"]["home_session"], "web-home");

    fixture.create("witness", "member");
    assert_eq!(
        next_event(&mut fixture.client, events, "bot")["name"],
        "witness"
    );
}

/// Waits until every message in the bot's mailbox is read and returns how many there are.
fn settled(client: &mut Client, bot: &str) -> usize {
    wait_for(|| {
        let flags = read_flags(client, bot);
        !flags.is_empty() && flags.iter().all(|read| *read)
    });
    read_flags(client, bot).len()
}

fn next_event(client: &mut Client, channel: u32, kind: &str) -> Value {
    loop {
        let event = client.event(channel);
        if event.get("type").and_then(Value::as_str) == Some(kind) {
            return event;
        }
    }
}

#[test]
fn assigning_ticket_wakes_assignee_home_chat() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (_terminal, input) = fixture.agent_terminal("web");
    let created = new_ticket(&mut fixture.client, PERSON, "t", &json!({}));
    assert_eq!(created["ticket"]["id"], 1);
    let params = json!({"id": 1, "assignee": "web"});
    let assigned = ticket_call(
        &mut fixture.client,
        PERSON,
        ("ticket_assign", "a"),
        params.clone(),
    )
    .unwrap();
    assert_eq!(assigned["ticket"]["assignee"], "web");
    wait_for(|| input_contains(&input, "[from me · ticket #1]"));
    wait_for(|| read_flags(&mut fixture.client, "web") == [true]);
    // A replayed request records nothing new.
    let replay = ticket_call(&mut fixture.client, PERSON, ("ticket_assign", "a"), params).unwrap();
    assert_eq!(replay, assigned);
    assert_eq!(read_flags(&mut fixture.client, "web").len(), 1);
}

#[test]
fn blocked_ticket_for_me_creates_inbox() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let _created = new_ticket(
        &mut fixture.client,
        PERSON,
        "t",
        &json!({"assignee": "web", "watchers": ["me"]}),
    );
    let events = super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let update = json!({"id": 1, "title": null, "body": null, "status": "blocked",
        "blocked_reason": "needs a key", "priority": null});
    let _blocked = ticket_call(
        &mut fixture.client,
        terminal,
        ("ticket_update", "b"),
        update,
    )
    .unwrap();
    let inbox = next_event(&mut fixture.client, events, "inbox");
    assert!(inbox["id"].as_i64().unwrap() > 0);
}

#[test]
fn watcher_gets_quiet_note_for_plain_edit() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    fixture.create("api", "member");
    let (_terminal, input) = fixture.agent_terminal("api");
    let _created = new_ticket(
        &mut fixture.client,
        PERSON,
        "t",
        &json!({"assignee": "web", "watchers": ["api"]}),
    );
    let launched = fixture.launches();
    let edit = json!({"id": 1, "title": "Fix signup", "body": null, "status": null,
        "blocked_reason": null, "priority": null});
    let _edited = ticket_call(&mut fixture.client, PERSON, ("ticket_update", "e"), edit).unwrap();
    thread::sleep(std::time::Duration::from_millis(500));
    assert!(!input_contains(&input, "Fix signup"));
    // Only the assignee's wake at creation launched anything; the quiet note launched nothing.
    assert_eq!(fixture.launches(), launched);
    let mention = json!({"id": 1, "body": "@api please look"});
    let _commented = ticket_call(
        &mut fixture.client,
        PERSON,
        ("ticket_comment", "c"),
        mention,
    )
    .unwrap();
    wait_for(|| input_contains(&input, "[since last time]"));
    wait_for(|| input_contains(&input, "[from me · ticket #1]"));
}

#[test]
fn bot_comment_chain_stops_at_hop_limit() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    fixture.create("beta", "member");
    let (alpha, _input) = fixture.agent_terminal("alpha");
    assert_eq!(fixture.open("alpha"), alpha);
    let (beta, _input) = fixture.agent_terminal("beta");
    assert_eq!(fixture.open("beta"), beta);
    let _created = new_ticket(
        &mut fixture.client,
        PERSON,
        "t",
        &json!({"assignee": "alpha", "watchers": ["beta"]}),
    );
    let events = super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let say = |client: &mut Client, caller: u64, id: &str, body: &str| {
        ticket_call(
            client,
            caller,
            ("ticket_comment", id),
            json!({"id": 1, "body": body}),
        )
        .unwrap()
    };
    // The person starts at hop 0 and wakes both bots; each bot reply adds one hop.
    let _start = say(&mut fixture.client, PERSON, "h0", "@beta go");
    let mut counts = [
        settled(&mut fixture.client, "alpha"),
        settled(&mut fixture.client, "beta"),
    ];
    let steps = [
        (beta, "alpha", 0),
        (alpha, "beta", 1),
        (beta, "alpha", 0),
        (alpha, "beta", 1),
    ];
    for (index, (speaker, listener, slot)) in steps.into_iter().enumerate() {
        let body = format!("@{listener} again");
        let _reply = say(&mut fixture.client, speaker, &format!("s{index}"), &body);
        counts[slot] += 1;
        let expected = counts[slot];
        wait_for(|| read_flags(&mut fixture.client, listener) == vec![true; expected]);
    }
    let _refused = say(&mut fixture.client, beta, "s4", "@alpha too far");
    let inbox = next_event(&mut fixture.client, events, "inbox");
    assert!(inbox["id"].as_i64().unwrap() > 0);
    assert_eq!(read_flags(&mut fixture.client, "alpha").len(), counts[0]);
    assert_eq!(fixture.launches(), 2);
}

#[test]
fn ticket_event_emitted() {
    let mut fixture = Launcher::start();
    let events = super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let _created = new_ticket(&mut fixture.client, 0, "t", &json!({}));
    assert_eq!(
        next_event(&mut fixture.client, events, "ticket"),
        json!({"type": "ticket", "id": 1})
    );
    let shown = fixture.client.call("bots.ticket_show", json!({"id": 1}));
    assert_eq!(shown["events"].as_array().unwrap().len(), 1);
}

fn inbox_kinds(fixture: &Launcher) -> Vec<String> {
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    store
        .tx(|tx| {
            let mut query = tx.prepare("SELECT kind FROM inbox ORDER BY id")?;
            let kinds = query
                .query_map([], |row| row.get(0))?
                .collect::<Result<_, _>>()?;
            Ok(kinds)
        })
        .unwrap()
}

/// Who creates the ticket in [`set_status`].
#[derive(Clone, Copy)]
enum Creator {
    /// The user, who then watches the ticket automatically.
    User,
    /// The user, who then stops watching with `unwatch`.
    UserUnwatched,
    /// The secretary bot, from its Home Chat.
    Secretary,
}

/// Has the assigned `web` set the ticket's status while the given parties watch it.
fn set_status(creator: Creator, watchers: &Value, status: &str) -> Vec<String> {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let caller = match creator {
        Creator::Secretary => {
            fixture.create("sec", "secretary");
            let (sec, _input) = fixture.agent_terminal("sec");
            assert_eq!(fixture.open("sec"), sec);
            sec
        }
        Creator::User | Creator::UserUnwatched => PERSON,
    };
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let created = new_ticket(
        &mut fixture.client,
        caller,
        "t",
        &json!({"assignee": "web", "watchers": watchers}),
    );
    let auto = matches!(creator, Creator::User | Creator::UserUnwatched);
    let watching_me = created
        .pointer("/ticket/watchers")
        .and_then(Value::as_array)
        .unwrap()
        .contains(&json!("me"));
    assert_eq!(
        watching_me,
        auto || watchers.as_array().unwrap().contains(&json!("me"))
    );
    if matches!(creator, Creator::UserUnwatched) {
        let _unwatched = ticket_call(
            &mut fixture.client,
            PERSON,
            ("ticket_unwatch", "w"),
            json!({"id": 1, "party": "me"}),
        )
        .unwrap();
    }
    let update = json!({"id": 1, "title": null, "body": null, "status": status,
        "blocked_reason": "needs a key", "priority": null});
    let _changed = ticket_call(
        &mut fixture.client,
        terminal,
        ("ticket_update", "u"),
        update,
    )
    .unwrap();
    inbox_kinds(&fixture)
}

#[test]
fn user_created_ticket_blocked_by_its_bot_reaches_inbox() {
    assert_eq!(
        set_status(Creator::User, &json!([]), "blocked"),
        vec!["ticket_blocked".to_owned()]
    );
}

#[test]
fn bot_created_ticket_blocked_creates_no_inbox() {
    assert_eq!(
        set_status(Creator::Secretary, &json!([]), "blocked"),
        Vec::<String>::new()
    );
}

#[test]
fn blocked_ticket_user_unwatched_creates_no_inbox() {
    assert_eq!(
        set_status(Creator::UserUnwatched, &json!([]), "blocked"),
        Vec::<String>::new()
    );
}

#[test]
fn done_ticket_with_me_watching_creates_no_inbox() {
    assert_eq!(
        set_status(Creator::User, &json!(["me"]), "done"),
        Vec::<String>::new()
    );
}

#[test]
fn blocked_ticket_with_me_watching_creates_one_inbox_item() {
    assert_eq!(
        set_status(Creator::Secretary, &json!(["me"]), "blocked"),
        vec!["ticket_blocked".to_owned()]
    );
}

#[test]
fn job_session_ticket_change_wakes_at_hop_zero() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    fixture.create("beta", "member");
    let (_beta, _input) = fixture.agent_terminal("beta");
    let _created = new_ticket(
        &mut fixture.client,
        PERSON,
        "t",
        &json!({"assignee": "beta"}),
    );
    // Started after beta's Home Chat, which took the launcher's pending terminal id.
    let (job_terminal, _job_input) = fixture.agent_terminal("job");
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    store
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO jobs (bot, name, schedule, prompt, created_by, created_at)
                 VALUES ('alpha', 'look', 'in 1h', 'look around', 'me', 0)",
                [],
            )?;
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status, terminal)
                 VALUES (last_insert_rowid(), 0, 'running', ?1)",
                [i64::try_from(job_terminal).unwrap()],
            )?;
            Ok(())
        })
        .unwrap();
    let _commented = ticket_call(
        &mut fixture.client,
        job_terminal,
        ("ticket_comment", "j"),
        json!({"id": 1, "body": "found it"}),
    )
    .unwrap();
    let hop: u32 = store
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT hop FROM messages WHERE sender = 'bot:alpha'
                 ORDER BY sequence DESC LIMIT 1",
                [],
                |row| row.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(hop, 0);
}

fn unix_ms() -> i64 {
    i64::try_from(
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis(),
    )
    .unwrap()
}

fn inbox_items(client: &mut Client, include_done: bool) -> Vec<Value> {
    client
        .call("bots.inbox_list", json!({"include_done": include_done}))
        .get("items")
        .and_then(Value::as_array)
        .unwrap()
        .clone()
}

#[test]
fn reminder_creates_inbox_once() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let now = unix_ms();
    let added = client.call(
        "bots.agenda_add",
        json!({"key": user_key("a"), "title": "Dentist", "kind": null,
            "starts_at": now + 60_000, "ends_at": null, "all_day": false,
            "reminders": [now + 1_000], "ticket_id": null, "note": "bring card"}),
    );
    assert_eq!(added["item"]["created_by"], "me");
    let id = added["item"]["id"].as_i64().unwrap();
    let shown = client.call("bots.agenda_show", json!({"id": id}));
    assert_eq!(shown["item"]["title"], "Dentist");
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(2_500);
    while inbox_items(&mut client, false).is_empty() {
        assert!(std::time::Instant::now() < deadline, "no reminder arrived");
        thread::sleep(std::time::Duration::from_millis(20));
    }
    thread::sleep(std::time::Duration::from_millis(1_500));
    let items = inbox_items(&mut client, false);
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["kind"], "reminder");
    assert_eq!(items[0]["title"], "Dentist");
    assert_eq!(items[0]["body"], "bring card");
    assert_eq!(items[0]["agenda_id"], id);
}

#[test]
fn removed_agenda_item_never_fires() {
    let mut daemon = Daemon::stopped();
    let mut client = start(&mut daemon);
    let now = unix_ms();
    let added = client.call(
        "bots.agenda_add",
        json!({"key": user_key("a"), "title": "Gone", "kind": "reminder",
            "starts_at": now + 60_000, "ends_at": null, "all_day": false,
            "reminders": [now + 1_000], "ticket_id": null, "note": null}),
    );
    let id = added["item"]["id"].as_i64().unwrap();
    let _removed = client.call("bots.agenda_rm", json!({"key": user_key("b"), "id": id}));
    thread::sleep(std::time::Duration::from_secs(2));
    assert_eq!(inbox_items(&mut client, true), Vec::<Value>::new());
    let listed = client.call("bots.agenda_list", json!({"from": 0, "to": now + 120_000}));
    assert_eq!(listed["items"].as_array().unwrap(), &Vec::<Value>::new());
}

fn notify_call(client: &mut Client, caller: u64, id: &str) -> Result<Value, RpcError> {
    client.request(
        "bots.notify",
        json!({"key": {"caller": {"terminal": caller}, "request_id": id},
            "title": "Heads up", "body": "details", "ticket_id": null}),
    )
}

#[test]
fn member_notify_is_forbidden() {
    let mut fixture = Launcher::start();
    fixture.create("web", "member");
    let (terminal, _input) = fixture.agent_terminal("web");
    assert_eq!(fixture.open("web"), terminal);
    let error = notify_call(&mut fixture.client, terminal, "n1").unwrap_err();
    assert_eq!(error.message, "notify_forbidden");
    let error = notify_call(&mut fixture.client, PERSON, "n2").unwrap_err();
    assert_eq!(error.message, "notify_forbidden");
    assert_eq!(inbox_items(&mut fixture.client, true), Vec::<Value>::new());
}

#[test]
fn secretary_notify_reaches_inbox() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let (terminal, _input) = fixture.agent_terminal("sec");
    assert_eq!(fixture.open("sec"), terminal);
    let events = super::channel_id(&fixture.client.call("events.subscribe", json!({})));
    let _snapshot = fixture.client.event(events);
    let sent = notify_call(&mut fixture.client, terminal, "n1").unwrap();
    assert_eq!(sent["item"]["kind"], "notify");
    assert_eq!(sent["item"]["bot"], "sec");
    let id = sent["item"]["id"].as_i64().unwrap();
    assert_eq!(
        next_event(&mut fixture.client, events, "inbox"),
        json!({"type": "inbox", "id": id})
    );
    let done = fixture
        .client
        .call("bots.inbox_done", json!({"key": user_key("d"), "id": id}));
    assert!(done["item"]["done_at"].is_number());
    assert_eq!(inbox_items(&mut fixture.client, false), Vec::<Value>::new());
    assert_eq!(inbox_items(&mut fixture.client, true).len(), 1);
}

/// Records a running job of `bot` whose session is `terminal`.
fn fake_running_job(fixture: &Launcher, bot: &str, terminal: u64) {
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    store
        .write(|tx| {
            let _rows = tx.execute(
                "INSERT INTO jobs (bot, name, schedule, prompt, created_by, created_at)
                 VALUES (?1, 'look', 'in 1h', 'look around', 'me', 0)",
                [bot],
            )?;
            let _rows = tx.execute(
                "INSERT INTO job_runs (job_id, started_at, status, terminal)
                 VALUES (last_insert_rowid(), 0, 'running', ?1)",
                [i64::try_from(terminal).unwrap()],
            )?;
            Ok(())
        })
        .unwrap();
}

#[test]
fn job_session_bot_send_speaks_for_its_bot() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    fixture.create("alpha", "member");
    fixture.create("web", "member");
    let (sec_terminal, _sec_input) = fixture.agent_terminal("sec");
    assert_eq!(fixture.open("sec"), sec_terminal);
    let (job_terminal, _input) = fixture.agent_terminal("job");
    fake_running_job(&fixture, "alpha", job_terminal);
    let error = send(&mut fixture.client, job_terminal, "j1", "web", "hi").unwrap_err();
    assert_eq!(error.message, "bot_send_forbidden");
    let sent = send(&mut fixture.client, job_terminal, "j2", "sec", "report").unwrap();
    assert_eq!(sent["hop"], 0);
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    let (sender, hop): (String, u32) = store
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT sender, hop FROM messages WHERE body = 'report'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?)
        })
        .unwrap();
    assert_eq!((sender.as_str(), hop), ("bot:alpha", 0));
}

#[test]
fn archived_bot_job_session_cannot_bot_send() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    fixture.create("alpha", "member");
    let _archived = fixture.client.call(
        "bots.bot_archive",
        json!({"key": user_key("archive"), "name": "alpha"}),
    );
    // A session that outlived the archive, as when it races the job cancellation.
    let (job_terminal, _input) = fixture.agent_terminal("job");
    fake_running_job(&fixture, "alpha", job_terminal);
    let error = send(&mut fixture.client, job_terminal, "j1", "sec", "report").unwrap_err();
    assert_eq!(error.message, "bot_not_found");
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    let stored: i64 = store
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT COUNT(*) FROM messages WHERE body = 'report'",
                [],
                |row| row.get(0),
            )?)
        })
        .unwrap();
    assert_eq!(stored, 0);
}

#[test]
fn job_session_notify_is_allowed() {
    let mut fixture = Launcher::start();
    fixture.create("alpha", "member");
    let (job_terminal, _input) = fixture.agent_terminal("job");
    fake_running_job(&fixture, "alpha", job_terminal);
    let sent = notify_call(&mut fixture.client, job_terminal, "n1").unwrap();
    assert_eq!(sent["item"]["bot"], "alpha");
    assert!(sent["item"]["job_id"].is_number());
}

#[test]
fn resend_restarts_hop_at_zero() {
    let mut fixture = Launcher::start();
    fixture.create("sec", "secretary");
    let (terminal, _input) = fixture.agent_terminal("sec");
    assert_eq!(fixture.open("sec"), terminal);
    let _first = send(&mut fixture.client, PERSON, "h0", "sec", "start").unwrap();
    wait_read(&mut fixture.client, 1);
    for hop in 1..=4 {
        let id = format!("h{hop}");
        let _sent = send(&mut fixture.client, terminal, &id, "sec", "again").unwrap();
        wait_read(&mut fixture.client, hop + 1);
    }
    let refused = send(&mut fixture.client, terminal, "h5", "sec", "too far").unwrap();
    let inbox = refused["inbox_id"].as_i64().unwrap();
    let resent = fixture.client.call(
        "bots.inbox_resend",
        json!({"key": user_key("r"), "id": inbox}),
    );
    assert!(resent["item"]["done_at"].is_number());
    wait_read(&mut fixture.client, 6);
    let mut store = krill_core::store::Store::open(&fixture.daemon.paths.db()).unwrap();
    let (hop, body): (u32, String) = store
        .tx(|tx| {
            Ok(tx.query_row(
                "SELECT hop, body FROM messages ORDER BY sequence DESC LIMIT 1",
                [],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )?)
        })
        .unwrap();
    assert_eq!((hop, body.as_str()), (0, "too far"));
    // Only a refused message can be re-sent.
    let note = notify_call(&mut fixture.client, terminal, "n1").unwrap();
    let error = fixture
        .client
        .request(
            "bots.inbox_resend",
            json!({"key": user_key("r2"), "id": note["item"]["id"]}),
        )
        .unwrap_err();
    assert_eq!(error.message, "invalid_params");
}
