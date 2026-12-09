use std::{fs, path::Path};

use krill_core::editor::file::hash;
use krill_protocol::editor::Base;

use super::Step;
use crate::editor::docs::tests::{Fixture, actor, replacement};

fn text(path: &Path, base: Base, value: &str) -> Step {
    Step::Text {
        path: path.to_path_buf(),
        base,
        changes: vec![replacement(value)],
    }
}

#[test]
fn all_or_nothing_when_one_file_is_leased() {
    let f = Fixture::new();
    let other = f.opener(2);
    let _lease = f.docs.lease(&other, &f.path).unwrap();
    let closed = f.dir.join("closed");
    let open = f.dir.join("open");
    fs::write(&closed, "disk").unwrap();
    fs::write(&open, "buffer").unwrap();
    let me = actor(1);
    let _opened = f.docs.open(&me, &open).unwrap();
    let steps = [
        text(&closed, Base::Hash(hash(b"disk")), "replace disk"),
        text(&open, Base::Version(1), "replace buffer"),
        text(&f.path, Base::Version(1), "not mine"),
    ];
    let result = f.docs.apply(me.conn, &steps).unwrap();
    assert!(!result.applied);
    assert_eq!(result.conflicts.len(), 1);
    assert_eq!(result.conflicts[0].reason, "leased");
    assert_eq!(fs::read(&closed).unwrap(), b"disk");
    assert_eq!(f.docs.text(&open), Some((1, "buffer".into())));
}

#[test]
fn open_doc_gets_buffer_edit_and_closed_file_is_written() {
    let f = Fixture::new();
    let a = f.opener(1);
    let closed = f.dir.join("closed");
    fs::write(&closed, "disk").unwrap();
    let steps = [
        text(&f.path, Base::Version(1), "new buffer"),
        text(&closed, Base::Hash(hash(b"disk")), "new disk"),
    ];
    assert!(f.docs.apply(a.conn, &steps).unwrap().applied);
    assert_eq!(f.docs.text(&f.path), Some((2, "new buffer".into())));
    assert_eq!(fs::read(&f.path).unwrap(), b"old");
    assert_eq!(fs::read(&closed).unwrap(), b"new disk");
}

#[test]
fn wrong_base_kind_conflicts() {
    let f = Fixture::new();
    let a = f.opener(1);
    let closed = f.dir.join("closed");
    fs::write(&closed, "disk").unwrap();
    let steps = [
        text(&f.path, Base::Hash(hash(b"old")), "x"),
        text(&closed, Base::Version(1), "y"),
    ];
    let result = f.docs.apply(a.conn, &steps).unwrap();
    assert!(!result.applied);
    assert_eq!(
        result
            .conflicts
            .iter()
            .map(|conflict| conflict.reason.as_str())
            .collect::<Vec<_>>(),
        ["version", "hash"]
    );
}

#[test]
fn same_path_twice_applies_in_order() {
    let f = Fixture::new();
    let a = f.opener(1);
    let steps = [
        text(&f.path, Base::Version(1), "x"),
        text(&f.path, Base::Version(1), "y"),
    ];
    assert!(f.docs.apply(a.conn, &steps).unwrap().applied);
    assert_eq!(f.docs.text(&f.path), Some((2, "y".into())));
}

#[test]
fn inverted_range_conflicts_without_writing() {
    use krill_protocol::text::{Change, Position, Range};

    let f = Fixture::new();
    let a = actor(1);
    let change = Change {
        range: Some(Range {
            start: Position {
                line: 1,
                character: 0,
            },
            end: Position {
                line: 0,
                character: 0,
            },
        }),
        text: "invalid".into(),
    };
    let steps = [Step::Text {
        path: f.path.clone(),
        base: Base::Hash(hash(b"old")),
        changes: vec![change],
    }];
    let result = f.docs.apply(a.conn, &steps).unwrap();
    assert!(!result.applied);
    assert_eq!(result.conflicts[0].reason, "range");
    assert_eq!(fs::read(&f.path).unwrap(), b"old");
}

#[test]
#[cfg(unix)]
fn write_failure_rolls_back() {
    use std::os::unix::fs::PermissionsExt;

    let f = Fixture::new();
    let a = actor(1);
    let dir = f.dir.join("locked");
    fs::create_dir(&dir).unwrap();
    let file = dir.join("a");
    fs::write(&file, "disk").unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o555)).unwrap();
    let steps = [
        text(&f.path, Base::Hash(hash(b"old")), "changed"),
        text(&file, Base::Hash(hash(b"disk")), "changed"),
    ];
    let outcome = f.docs.apply(a.conn, &steps);
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(outcome.is_err());
    assert_eq!(fs::read(&f.path).unwrap(), b"old");
    assert_eq!(fs::read(&file).unwrap(), b"disk");
}
