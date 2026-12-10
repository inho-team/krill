use std::fs;
use std::os::unix::fs::{PermissionsExt, symlink};
use std::path::Path;

use serde_json::{Value, json};

use super::{Client, Daemon, editor::project};

fn apply(client: &mut Client, step: &Value) {
    let result = client.call(
        "edit.apply",
        json!({"key":{"request_id":"resource"},"steps":[step]}),
    );
    assert_eq!(result, json!({"applied":true,"conflicts":[]}));
}

fn deleted_link_keeps_target(project: &Path, client: &mut Client, recursive: bool) {
    let target = project.join("target");
    let file = if recursive {
        fs::create_dir(&target).unwrap();
        target.join("file")
    } else {
        target.clone()
    };
    fs::write(&file, "target text").unwrap();
    let link = project.join("link");
    symlink(&target, &link).unwrap();
    apply(
        client,
        &json!({"kind":"delete","path":link,"recursive":recursive}),
    );
    assert!(fs::symlink_metadata(&link).is_err());
    assert_eq!(fs::read(&file).unwrap(), b"target text");
}

#[test]
fn delete_file_symlink_keeps_target() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client);
    deleted_link_keeps_target(&root, &mut client, false);
}

#[test]
fn recursive_delete_directory_symlink_keeps_target_tree() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client);
    deleted_link_keeps_target(&root, &mut client, true);
}

#[test]
fn rename_symlink_moves_only_the_link() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client);
    let target = root.join("target");
    fs::write(&target, "target text").unwrap();
    let link = root.join("link");
    let moved = root.join("moved");
    symlink(&target, &link).unwrap();
    apply(
        &mut client,
        &json!({"kind":"rename","from":link,"to":moved}),
    );
    assert!(fs::symlink_metadata(&link).is_err());
    assert_eq!(fs::read_link(&moved).unwrap(), target);
    assert_eq!(fs::read(&target).unwrap(), b"target text");
}

#[test]
fn overwrite_create_symlink_replaces_only_the_link() {
    let mut daemon = Daemon::new();
    let mut client = daemon.client();
    let root = project(&daemon, &mut client);
    let target = root.join("target");
    fs::write(&target, "target text").unwrap();
    fs::set_permissions(&target, fs::Permissions::from_mode(0o700)).unwrap();
    let link = root.join("link");
    symlink(&target, &link).unwrap();
    apply(
        &mut client,
        &json!({"kind":"create","path":link,"overwrite":true}),
    );
    assert!(fs::symlink_metadata(&link).unwrap().is_file());
    assert_eq!(fs::metadata(&link).unwrap().permissions().mode() & 0o111, 0);
    assert!(fs::read(&link).unwrap().is_empty());
    assert_eq!(fs::read(&target).unwrap(), b"target text");
}
