use std::fs;
use std::os::unix::fs::symlink;

use serde_json::json;

use super::Daemon;

#[test]
fn fs_list_sorts_and_hides_git() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("folder");
    fs::create_dir_all(root.join("nested")).unwrap();
    fs::create_dir(root.join(".git")).unwrap();
    fs::write(root.join("z.txt"), b"z").unwrap();
    fs::write(root.join("a.txt"), b"a").unwrap();
    fs::write(root.join("nested/child.txt"), b"child").unwrap();
    assert_eq!(
        daemon.client().call("fs.list", json!({"path": root})),
        json!({"entries": [
            {"name": "a.txt", "dir": false},
            {"name": "nested", "dir": true},
            {"name": "z.txt", "dir": false}
        ], "truncated": false})
    );
}

#[test]
fn fs_list_truncates_at_2000() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("folder");
    fs::create_dir(&root).unwrap();
    for n in (0..2003).rev() {
        fs::write(root.join(format!("file-{n:04}")), b"").unwrap();
    }
    let result = daemon.client().call("fs.list", json!({"path": root}));
    let entries = result["entries"].as_array().unwrap();
    assert_eq!(entries.len(), 2000);
    assert_eq!(entries.first().unwrap()["name"], "file-0000");
    assert_eq!(entries.last().unwrap()["name"], "file-1999");
    assert_eq!(result["truncated"], true);
}

#[test]
fn fs_list_missing_path_error() {
    let mut daemon = Daemon::new();
    let missing = daemon.home.join("missing");
    let error = daemon
        .client()
        .request("fs.list", json!({"path": missing}))
        .unwrap_err();
    assert_eq!((error.code, error.message.as_str()), (-32016, "not_found"));
}

#[test]
fn fs_list_reports_directory_symlink_as_directory() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("folder");
    fs::create_dir_all(root.join("real")).unwrap();
    symlink("real", root.join("alias")).unwrap();

    assert_eq!(
        daemon.client().call("fs.list", json!({"path": root})),
        json!({"entries": [
            {"name": "alias", "dir": true},
            {"name": "real", "dir": true}
        ], "truncated": false})
    );
}

#[test]
fn fs_list_reports_dangling_symlink_as_file() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("folder");
    fs::create_dir(&root).unwrap();
    symlink("missing", root.join("broken")).unwrap();

    assert_eq!(
        daemon.client().call("fs.list", json!({"path": root})),
        json!({"entries": [{"name": "broken", "dir": false}], "truncated": false})
    );
}

#[test]
fn fs_list_skips_symlink_metadata_error_and_keeps_good_entries() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("folder");
    fs::create_dir(&root).unwrap();
    symlink("loop", root.join("loop")).unwrap();
    fs::write(root.join("readable"), b"").unwrap();

    assert_eq!(
        daemon.client().call("fs.list", json!({"path": root})),
        json!({"entries": [{"name": "readable", "dir": false}], "truncated": true})
    );
}

#[test]
fn fs_list_pages_past_2000() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = daemon.home.join("paged");
    fs::create_dir(&root).unwrap();
    for n in 0..2003 {
        fs::write(root.join(format!("file-{n:04}")), b"").unwrap();
    }
    let first = client.call("fs.list", json!({"path": root}));
    assert_eq!(first["next_cursor"], "file-1999");
    let second = client.call(
        "fs.list",
        json!({"path": root, "cursor": first["next_cursor"]}),
    );
    assert_eq!(
        second["entries"],
        json!([
            {"name": "file-2000", "dir": false},
            {"name": "file-2001", "dir": false},
            {"name": "file-2002", "dir": false}
        ])
    );
    assert!(second["next_cursor"].is_null());
}

#[test]
fn fs_list_can_hide_dotfiles_and_ignored_paths() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("filtered");
    fs::create_dir_all(root.join("nested/target")).unwrap();
    fs::write(root.join(".gitignore"), "nested/*.gen\n!nested/keep.gen\n").unwrap();
    for name in [".hidden", "drop.gen", "keep.gen"] {
        fs::write(root.join("nested").join(name), b"").unwrap();
    }
    let listed = daemon.client().call(
        "fs.list",
        json!({"path": root.join("nested"), "hide_dotfiles": true, "hide_ignored": true}),
    );
    assert_eq!(
        listed["entries"],
        json!([{"name": "keep.gen", "dir": false}])
    );
}

#[test]
fn fs_watch_reports_external_changes_to_the_connection() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("watched");
    fs::create_dir_all(root.join("expanded")).unwrap();
    fs::create_dir(root.join("collapsed")).unwrap();
    let root = root.canonicalize().unwrap();
    let mut client = daemon.client();
    let events = super::channel_id(&client.call("events.subscribe", json!({})));
    let _snapshot = client.event(events);
    let registered = client.call(
        "fs.watch",
        json!({"root": root, "expanded": [root.join("expanded")]}),
    );
    assert_eq!(registered["failed"], json!([]));
    for i in 0..8 {
        fs::write(root.join("expanded").join(i.to_string()), b"new").unwrap();
        fs::write(root.join("collapsed").join(i.to_string()), b"new").unwrap();
    }
    assert_eq!(
        client.event(events),
        json!({"type": "fs_changed", "root": root, "paths": [root.join("expanded")], "overflow": false})
    );
}

#[test]
fn fs_watch_collapse_and_rejection_keep_coverage_connection_local() {
    let mut daemon = Daemon::new();
    let root = daemon.home.join("tree");
    let expanded = root.join("expanded");
    let excluded = root.join("node_modules");
    fs::create_dir_all(&expanded).unwrap();
    fs::create_dir(&excluded).unwrap();
    let mut first = daemon.client();
    let mut second = daemon.client();
    let first_events = super::channel_id(&first.call("events.subscribe", json!({})));
    let second_events = super::channel_id(&second.call("events.subscribe", json!({})));
    let _snapshot = first.event(first_events);
    let _snapshot = second.event(second_events);

    let coverage = first.call(
        "fs.watch",
        json!({"root": root, "expanded": [expanded, excluded]}),
    );
    assert_eq!(coverage["failed"], json!([excluded]));
    let _shared = second.call("fs.watch", json!({"root": root, "expanded": [expanded]}));
    let _collapsed = first.call("fs.watch", json!({"root": root}));
    fs::write(expanded.join("child"), b"new").unwrap();
    assert_eq!(
        second.event(second_events)["paths"],
        json!([expanded.canonicalize().unwrap()])
    );
    fs::write(root.join("sibling"), b"new").unwrap();
    assert_eq!(
        first.event(first_events)["paths"],
        json!([root.canonicalize().unwrap()])
    );
}

#[test]
fn typed_files_client_reads_filtered_pages_and_watch_events() {
    use std::path::PathBuf;

    use krill_client::events::Events;
    use krill_client::{Client, ConnectOptions};
    use krill_protocol::api::Event;
    use krill_protocol::fs::{FsListParams, FsWatchParams};

    let mut daemon = Daemon::new();
    let _ready = daemon.client();
    let root = daemon.home.join("typed");
    fs::create_dir(&root).unwrap();
    let root = root.canonicalize().unwrap().to_string_lossy().into_owned();
    let options = ConnectOptions::new(
        daemon.paths.clone(),
        PathBuf::from(env!("CARGO_BIN_EXE_krill-daemon")),
    );
    let client = Client::connect(&options).unwrap();
    let mut events = Events::subscribe(&client).unwrap();
    assert!(matches!(events.next().unwrap(), Event::Snapshot { .. }));
    let watch = client
        .watch_files(&FsWatchParams {
            root: Some(root.clone()),
            expanded: vec![],
        })
        .unwrap();
    assert_eq!(watch.failed, [] as [String; 0]);
    fs::write(PathBuf::from(&root).join("new.txt"), b"new").unwrap();
    assert!(
        matches!(events.next().unwrap(), Event::FsChanged { root: changed, paths, overflow: false } if changed == root && paths == [root.clone()])
    );
    let page = client
        .list_directory(&FsListParams {
            path: root,
            cursor: None,
            hide_dotfiles: true,
            hide_ignored: true,
        })
        .unwrap();
    assert_eq!(page.entries.first().unwrap().name, "new.txt");
}
