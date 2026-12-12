use std::fs;
use std::path::Path;

use serde_json::{Value, json};

use super::{Client, Daemon, Response, editor::project, editor_docs::subscribe};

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
fn quick_open_returns_ranked_top_matches() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    for name in ["a-unrelated", "b-main-notes.txt", "z-main.rs"] {
        fs::write(project.join(name), "").unwrap();
    }
    let found = client.call(
        "search.files",
        json!({"root":project,"query":"main.rs","limit":1}),
    );
    assert_eq!(found["paths"], json!(["z-main.rs"]));
    assert_eq!(found["status"], "completed");
    let found = client.call(
        "search.files",
        json!({"root":project,"query":"main","limit":1}),
    );
    assert_eq!(found["paths"], json!(["z-main.rs"]));
    assert_eq!(found["status"], "truncated");
}

#[test]
fn quick_open_distinguishes_empty_and_validates_recent_files() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    let live = project.join("live.rs");
    let gone = project.join("gone.rs");
    fs::write(&live, "").unwrap();
    let found = client.call(
        "search.files",
        json!({"root":project,"query":"missing","recent_paths":[live,gone]}),
    );
    assert_eq!(found["status"], "empty");
    assert_eq!(found["paths"], json!([]));
    assert_eq!(found["recent"][0]["exists"], true);
    assert_eq!(found["recent"][1]["exists"], false);
    assert_eq!(
        client
            .request("search.files", json!({"root":gone,"query":"missing"}))
            .unwrap_err()
            .message,
        "not_found"
    );
}

#[test]
fn quick_open_supersedes_an_inflight_query_on_the_same_connection() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::write(project.join("exact.rs"), "").unwrap();
    for index in 0..2_000 {
        fs::write(project.join(format!("unrelated-{index}")), "").unwrap();
    }
    let first = client.queue_request("search.files", json!({"root":project,"query":"first"}));
    let latest = client.queue_request("search.files", json!({"root":project,"query":"exact"}));
    let mut replies = std::collections::BTreeMap::new();
    for _ in 0..2 {
        let frame = client.channel(0);
        let reply: Response = serde_json::from_slice(&frame.payload).unwrap();
        let _prior = replies.insert(reply.id, reply.result);
    }
    assert_eq!(
        replies.remove(&first).unwrap().unwrap_err().message,
        "search_cancelled"
    );
    assert_eq!(
        replies.remove(&latest).unwrap().unwrap()["paths"],
        json!(["exact.rs"])
    );
}

#[test]
fn text_search_reports_completion_and_skip_counts() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::write(project.join(".ignore"), "hidden.txt\npruned/\n").unwrap();
    fs::write(project.join("hidden.txt"), "needle").unwrap();
    fs::create_dir(project.join("pruned")).unwrap();
    fs::write(project.join("pruned/child"), "needle").unwrap();
    fs::write(project.join("binary"), b"needle\0").unwrap();
    fs::File::create(project.join("big"))
        .unwrap()
        .set_len(6 << 20)
        .unwrap();
    let channel = subscribe(&mut client);
    let started = client.call("search.text", query(&project, "counts", "needle"));
    let event = client.event(channel);
    assert_eq!(event["id"], started["id"]);
    assert_eq!(event["done"], true);
    assert_eq!(event["end"]["status"], "completed");
    assert_eq!(
        event["end"]["skipped"],
        json!({"too_large":1,"binary":1,"unreadable":0,"ignored":1,"ignored_directories":1})
    );
}

#[test]
fn text_search_reports_result_cap() {
    use krill_client::events::Events;
    use krill_client::{Client as EditorClient, ConnectOptions};
    use krill_protocol::api::Event;
    use krill_protocol::editor::{SearchEndStatus, SearchStarted};

    let mut daemon = Daemon::new();
    let mut fixture = daemon.client();
    let project = project(&daemon, &mut fixture);
    fs::write(project.join("many"), "needle\n".repeat(10_001)).unwrap();
    let mut options = ConnectOptions::new(daemon.paths.clone(), std::path::PathBuf::new());
    options.autostart = false;
    let client = EditorClient::connect(&options).unwrap();
    let mut events = Events::subscribe(&client).unwrap();
    assert!(matches!(events.next().unwrap(), Event::Snapshot { .. }));
    let started: SearchStarted = client
        .call("search.text", &query(&project, "cap", "needle"))
        .unwrap();
    let mut total = 0;
    loop {
        if let Event::SearchHits {
            id,
            done,
            truncated,
            end,
            hits,
            ..
        } = events.next().unwrap()
        {
            assert_eq!(id, started.id);
            total += hits.len();
            if done {
                assert!(truncated);
                assert_eq!(end.unwrap().status, SearchEndStatus::ResultCap);
                assert_eq!(total, 10_000);
                break;
            }
        }
    }
}

#[test]
fn text_search_reports_expired_budget() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let project = project(&daemon, &mut client);
    fs::write(project.join("match"), "needle").unwrap();
    let channel = subscribe(&mut client);
    let mut args = query(&project, "expired", "needle");
    args["budget_ms"] = json!(0);
    let started = client.call("search.text", args);
    let event = client.event(channel);
    assert_eq!(event["id"], started["id"]);
    assert_eq!(event["done"], true);
    assert_eq!(event["incomplete"], true);
    assert_eq!(event["end"]["status"], "timed_out");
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
    fs::write(project.join("z-tail.rs"), "").unwrap();
    let result = client.call("search.files", json!({"root":project}));
    assert_eq!(result["truncated"], true);
    let paths = result["paths"].as_array().unwrap();
    let count = paths.len();
    assert!((1..20_000).contains(&count));
    assert!(!paths.contains(&json!("z-tail.rs")));
    assert_eq!(
        client.call("search.files", json!({"root":project,"query":"ZTL"}))["paths"],
        json!(["z-tail.rs"])
    );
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
            assert_eq!(event["end"]["status"], "failed");
            assert!(
                event["end"]["reason"]
                    .as_str()
                    .is_some_and(|s| !s.is_empty())
            );
            break;
        }
    }
}

#[test]
fn typed_editor_client_reads_ranked_matches_and_search_end() {
    use krill_client::events::Events;
    use krill_client::{Client as EditorClient, ConnectOptions};
    use krill_protocol::api::Event;
    use krill_protocol::editor::{
        EditKey, FileSearchStatus, SearchEnd, SearchEndStatus, SearchFilesParams, SearchTextParams,
    };

    let mut daemon = Daemon::new();
    let mut fixture = daemon.client();
    let project = project(&daemon, &mut fixture);
    fs::write(project.join("text"), "needle").unwrap();
    let mut options = ConnectOptions::new(daemon.paths.clone(), std::path::PathBuf::new());
    options.autostart = false;
    let client = EditorClient::connect(&options).unwrap();
    let root = project.to_string_lossy().into_owned();
    let files = client
        .search_files(&SearchFilesParams {
            root: root.clone(),
            query: Some("text".into()),
            limit: Some(1),
            recent_paths: Vec::new(),
        })
        .unwrap();
    assert_eq!(files.status, Some(FileSearchStatus::Completed));
    assert_eq!(files.paths, ["text"]);

    let mut events = Events::subscribe(&client).unwrap();
    assert!(matches!(events.next().unwrap(), Event::Snapshot { .. }));
    let run = client
        .search_text(&SearchTextParams {
            key: EditKey {
                request_id: "typed".into(),
            },
            root,
            query: "needle".into(),
            regex: false,
            case: true,
            word: false,
            include: Vec::new(),
            exclude: Vec::new(),
            budget_ms: Some(0),
        })
        .unwrap();
    assert!(matches!(
        events.next().unwrap(),
        Event::SearchHits {
            id,
            done: true,
            end: Some(SearchEnd { status: SearchEndStatus::TimedOut, .. }),
            ..
        } if id == run.id
    ));
}
