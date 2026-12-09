use super::{Client, Daemon, json};

fn key(id: &str) -> serde_json::Value {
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
        std::fs::read_to_string(home.join("SOUL.md")).unwrap(),
        "# Web soul"
    );
    let instructions = std::fs::read_to_string(home.join("CLAUDE.md")).unwrap();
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
        std::fs::read_to_string(home.join("AGENTS.md"))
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
    let text = std::fs::read_to_string(daemon.home.join("bots/sec/CLAUDE.md")).unwrap();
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
