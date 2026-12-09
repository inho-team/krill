use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::thread;

use krill_protocol::rpc::RpcError;
use serde_json::Value;

use super::{Client, Daemon, json, wait_for};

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
    assert!(listed["bots"].as_array().unwrap().is_empty());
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
        let mut daemon = Daemon::stopped();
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
        daemon.start_configured("rpc-test", |command, home| {
            let _command = command
                .env("KRILL_BOTS_DIR", home.join("bots"))
                .env("KRILL_TEST_LAUNCHER", &script);
        });
        let client = daemon.client();
        Self {
            daemon,
            client,
            log,
            next_id,
        }
    }

    fn create(&mut self, name: &str, role: &str) {
        let _created = self.client.call(
            "bots.bot_create",
            json!({"key": key(&format!("create-{name}")), "name": name, "display_name": null,
                "role": role, "agent": "claude", "model": null, "soul": null,
                "env": [["PATH", "/usr/bin:/bin"]]}),
        );
    }

    /// Starts an agent terminal that records its input and makes it the next launch result.
    fn agent_terminal(&mut self, name: &str) -> (u64, PathBuf) {
        let input = self.daemon.home.join(format!("{name}-input"));
        let script = format!("stty raw -echo; exec cat > '{}'", input.display());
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
        (id, input)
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
    wait_for(|| {
        let mail = client.call(
            "orch.inbox",
            json!({"recipient": "bot:sec", "after": 0, "limit": 100}),
        );
        let messages = mail.get("messages").and_then(Value::as_array).unwrap();
        messages.len() == count && messages.iter().all(|message| message["read"] == true)
    });
}
