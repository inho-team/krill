use std::fs;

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
