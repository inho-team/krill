use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use super::{Client, Daemon, editor::project, editor_docs::subscribe};

fn query(root: &Path, id: &str, query: &str) -> Value {
    json!({"root":root,"key":{"request_id":id},"query":query,"regex":false,
        "case":true,"word":false,"include":[],"exclude":[]})
}

#[expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "The fixture consumes the specified wire events"
)]
fn hits(client: &mut Client, channel: u32, id: &Value) -> Vec<Value> {
    let mut hits = Vec::new();
    loop {
        let event = client.event(channel);
        assert_eq!(event["type"], "search_hits");
        assert_eq!(&event["id"], id);
        if event["done"] == true {
            assert_eq!(event["hits"].as_array().unwrap(), &Vec::<Value>::new());
            return hits;
        }
        hits.extend(event["hits"].as_array().unwrap().iter().cloned());
    }
}

#[test]
fn search_streams_batches_then_done() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    for name in ["a", "b", "c"] {
        fs::write(project.join(name), "😀needle").unwrap();
    }
    let channel = subscribe(&mut client);
    let args = query(&project, "same", "needle");
    let reply = client.call("search.text", args.clone());
    let retried = client.call("search.text", args);
    assert_eq!(reply, retried);
    let hits = hits(&mut client, channel, &reply["id"]);
    assert_eq!(hits.len(), 3);
    assert!(
        hits.iter()
            .all(|hit| hit["character"] == 2 && hit["end_character"] == 8)
    );
}

#[test]
fn search_respects_gitignore_over_rpc() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::write(project.join(".gitignore"), "ignored\n").unwrap();
    fs::write(project.join("ignored"), "needle").unwrap();
    fs::write(project.join("visible"), "needle").unwrap();
    let channel = subscribe(&mut client);
    let started = client.call("search.text", query(&project, "search", "needle"));
    let hits = hits(&mut client, channel, &started["id"]);
    assert_eq!(hits.len(), 1);
    assert!(hits[0]["path"].as_str().unwrap().ends_with("/visible"));
}

#[test]
fn search_root_outside_projects_is_forbidden() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let _project = project(&daemon, &mut client);
    let denied = client
        .request("search.text", query(&daemon.home, "outside", "needle"))
        .unwrap_err();
    assert_eq!(denied.message, "fs_forbidden");
    assert_eq!(
        client
            .request("search.files", json!({"root":daemon.home}))
            .unwrap_err()
            .message,
        "fs_forbidden"
    );
}

#[expect(
    clippy::unwrap_used,
    reason = "The fixture needs enough content to keep search slots occupied"
)]
fn slow_tree(root: &Path) {
    for index in 0..384 {
        fs::File::create(root.join(format!("{index:04}")))
            .unwrap()
            .set_len(1 << 20)
            .unwrap();
    }
}

#[test]
fn fifth_search_is_too_many() {
    let mut daemon = Daemon::new();
    let mut first = daemon.client();
    let mut second = daemon.client();
    let project = project(&daemon, &mut first);
    slow_tree(&project);
    for client in [&mut first, &mut second] {
        for id in ["one", "two"] {
            let _started = client.call("search.text", query(&project, id, "missing"));
        }
    }
    let error = first
        .request("search.text", query(&project, "fifth", "missing"))
        .unwrap_err();
    assert_eq!(error.message, "search_too_many");
}

#[test]
fn cancel_ends_search() {
    let mut daemon = Daemon::new();
    let mut owner = daemon.client();
    let mut other = daemon.client();
    let project = project(&daemon, &mut owner);
    slow_tree(&project);
    let channel = subscribe(&mut owner);
    let run = owner.call("search.text", query(&project, "start", "missing"));
    let cancel = json!({"id":run["id"]});
    assert_eq!(
        other
            .request("search.cancel", cancel.clone())
            .unwrap_err()
            .message,
        "not_found"
    );
    let _cancelled = owner.call("search.cancel", cancel);
    assert_eq!(hits(&mut owner, channel, &run["id"]), Vec::<Value>::new());
}

#[test]
fn search_files_returns_relative_paths() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::create_dir(project.join("src")).unwrap();
    fs::write(project.join("src/b.rs"), "").unwrap();
    fs::write(project.join("a.rs"), "").unwrap();
    assert_eq!(
        client.call("search.files", json!({"root":project})),
        json!({"paths":["a.rs","src/b.rs"],"truncated":false})
    );
}

#[test]
fn search_files_truncates_by_budget() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    let prefix = "x".repeat(195);
    for index in 0..20_000 {
        fs::write(project.join(format!("{prefix}{index:05}")), "").unwrap();
    }
    let result = client.call("search.files", json!({"root":project}));
    assert_eq!(result["truncated"], true);
    let count = result["paths"].as_array().unwrap().len();
    assert!((1..20_000).contains(&count));
}

#[test]
fn regex_reports_a_zero_width_match_at_end_of_file() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::write(project.join("eof"), "😀x").unwrap();
    let channel = subscribe(&mut client);
    let mut args = query(&project, "eof", "$");
    args["regex"] = json!(true);
    let result = client.call("search.text", args);
    let found = hits(&mut client, channel, &result["id"]);
    assert_eq!(found.len(), 1);
    assert_eq!(found[0]["character"], 3);
    assert_eq!(found[0]["end_character"], 3);
}

#[test]
fn unreadable_search_scope_does_not_report_full_completion() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::write(project.join(".ignore"), b"\\\n").unwrap();
    fs::write(project.join("visible"), "needle").unwrap();
    let channel = subscribe(&mut client);
    let reply = client.call("search.text", query(&project, "partial", "needle"));
    loop {
        let event = client.event(channel);
        assert_eq!(event["id"], reply["id"]);
        if event["done"] == true {
            assert_eq!(event["incomplete"], true);
            break;
        }
    }
}
