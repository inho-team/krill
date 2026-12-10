use std::{fs, path::Path};

use krill_core::editor::file::hash;
use krill_protocol::editor::Base;

use super::Step;
use crate::editor::docs::{
    tests::{Fixture, actor, replacement},
    wire_path,
};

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

fn create(path: &Path, overwrite: bool, ignore_if_exists: bool) -> Step {
    Step::Create {
        path: path.into(),
        overwrite,
        ignore_if_exists,
    }
}

fn rename(from: &Path, to: &Path) -> Step {
    Step::Rename {
        from: from.into(),
        to: to.into(),
        overwrite: false,
        ignore_if_exists: false,
    }
}

fn delete(path: &Path, recursive: bool) -> Step {
    Step::Delete {
        path: path.into(),
        recursive,
        ignore_if_not_exists: false,
    }
}

#[test]
fn create_then_text_in_one_batch() {
    let f = Fixture::new();
    let path = f.dir.join("nested/file");
    let steps = [
        create(&path, false, false),
        text(&path, Base::Hash(hash(b"")), "a"),
    ];
    assert!(f.docs.apply(actor(1).conn, &steps).unwrap().applied);
    assert_eq!(fs::read(&path).unwrap(), b"a");
}

#[test]
fn create_existing_conflicts_unless_flags() {
    let f = Fixture::new();
    let a = actor(1);
    let result = f
        .docs
        .apply(a.conn, &[create(&f.path, false, false)])
        .unwrap();
    assert_eq!(result.conflicts[0].reason, "exists");
    assert!(
        f.docs
            .apply(a.conn, &[create(&f.path, false, true)])
            .unwrap()
            .applied
    );
    assert_eq!(fs::read(&f.path).unwrap(), b"old");
    assert!(
        f.docs
            .apply(a.conn, &[create(&f.path, true, true)])
            .unwrap()
            .applied
    );
    assert!(fs::read(&f.path).unwrap().is_empty());
}

#[test]
fn rename_moves_open_doc_buffer_and_lease() {
    use krill_protocol::api::Event;
    use krill_protocol::editor::DocEventKind;

    let f = Fixture::new();
    let a = f.opener(1);
    let b = f.opener(2);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("unsaved")])
        .unwrap();
    let one = f.subscriber(a.conn);
    let two = f.subscriber(b.conn);
    let to = f.dir.join("renamed");
    assert!(
        f.docs
            .apply(a.conn, &[rename(&f.path, &to)])
            .unwrap()
            .applied
    );
    assert!(!f.path.exists());
    assert_eq!(fs::read(&to).unwrap(), b"old");
    assert_eq!(f.docs.text(&to), Some((2, "unsaved".into())));
    for events in [one, two] {
        assert!(
            matches!(events.try_recv(), Some(Event::Doc {kind:DocEventKind::Renamed, path, new_path:Some(target), holder:Some(holder), ..})
            if path == wire_path(&f.path) && target == wire_path(&to) && holder == a.holder)
        );
    }
    assert!(f.observed().contains(&"renamed"));
    assert!(
        f.docs
            .change(a.conn, &f.path, 2, &[replacement("bad")])
            .is_err()
    );
    assert_eq!(
        f.docs
            .change(a.conn, &to, 2, &[replacement("new")])
            .unwrap(),
        3
    );
}

#[test]
fn rename_directory_moves_nested_docs() {
    let f = Fixture::new();
    let original = f.dir.join("original");
    let target = f.dir.join("target");
    fs::create_dir_all(original.join("nested")).unwrap();
    let path = original.join("nested/a");
    fs::write(&path, "old").unwrap();
    let a = actor(1);
    let _open = f.docs.open(&a, &path).unwrap();
    assert!(
        f.docs
            .apply(a.conn, &[rename(&original, &target)])
            .unwrap()
            .applied
    );
    assert!(f.docs.text(&path).is_none());
    assert_eq!(
        f.docs.text(&target.join("nested/a")),
        Some((1, "old".into()))
    );
}

#[test]
fn rename_onto_open_doc_conflicts() {
    let f = Fixture::new();
    let a = f.opener(1);
    let from = f.dir.join("source");
    fs::write(&from, "source").unwrap();
    let edit = Step::Rename {
        from,
        to: f.path.clone(),
        overwrite: true,
        ignore_if_exists: false,
    };
    let result = f.docs.apply(a.conn, &[edit]).unwrap();
    assert_eq!(result.conflicts[0].reason, "open");
}

#[test]
fn delete_dirty_open_doc_conflicts() {
    let f = Fixture::new();
    let a = f.opener(1);
    let _lease = f.docs.lease(&a, &f.path).unwrap();
    let _version = f
        .docs
        .change(a.conn, &f.path, 1, &[replacement("unsaved")])
        .unwrap();
    let result = f.docs.apply(a.conn, &[delete(&f.path, false)]).unwrap();
    assert_eq!(result.conflicts[0].reason, "dirty");
    assert!(f.path.exists());
}

#[test]
fn delete_clean_open_doc_reports_disk_gone() {
    use krill_protocol::api::Event;
    use krill_protocol::editor::DocEventKind;

    let f = Fixture::new();
    let a = f.opener(1);
    let events = f.subscriber(a.conn);
    assert!(
        f.docs
            .apply(a.conn, &[delete(&f.path, false)])
            .unwrap()
            .applied
    );
    assert!(!f.path.exists());
    assert_eq!(f.docs.text(&f.path), Some((1, "old".into())));
    assert!(matches!(
        events.try_recv(),
        Some(Event::Doc {
            kind: DocEventKind::Disk,
            disk_hash: None,
            ..
        })
    ));
}

#[test]
fn delete_non_empty_dir_needs_recursive() {
    let f = Fixture::new();
    let dir = f.dir.join("folder");
    fs::create_dir(&dir).unwrap();
    fs::write(dir.join("child"), "a").unwrap();
    let conn = actor(1).conn;
    let result = f.docs.apply(conn, &[delete(&dir, false)]).unwrap();
    assert_eq!(result.conflicts[0].reason, "not_empty");
    assert!(f.docs.apply(conn, &[delete(&dir, true)]).unwrap().applied);
    assert!(!dir.exists());
}

#[test]
fn failed_step_leaves_everything() {
    let f = Fixture::new();
    let [created, source, target, removed, stale] =
        ["a", "b", "c", "d", "e"].map(|name| f.dir.join(name));
    for file in [&source, &removed, &stale] {
        fs::write(file, "old").unwrap();
    }
    let steps = [
        create(&created, false, false),
        rename(&source, &target),
        delete(&removed, false),
        text(&stale, Base::Hash("stale".into()), "bad"),
    ];
    let result = f.docs.apply(actor(1).conn, &steps).unwrap();
    assert!(!result.applied);
    assert_eq!(result.conflicts[0].reason, "hash");
    assert!(!created.exists() && !target.exists());
    for file in [&source, &removed, &stale] {
        assert_eq!(fs::read(file).unwrap(), b"old");
    }
}

#[test]
#[cfg(unix)]
fn apply_failure_undoes_resource_steps() {
    use std::os::unix::fs::PermissionsExt;

    let f = Fixture::new();
    let new_file = f.dir.join("nested/new");
    let place = f.dir.join("readonly");
    fs::create_dir(&place).unwrap();
    fs::set_permissions(&place, fs::Permissions::from_mode(0o555)).unwrap();
    let source = f.dir.join("source");
    fs::write(&source, "keep").unwrap();
    let result = f.docs.apply(
        actor(1).conn,
        &[
            create(&new_file, false, false),
            delete(&f.path, false),
            rename(&source, &place.join("bad")),
        ],
    );
    fs::set_permissions(&place, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(result.is_err());
    assert!(!new_file.parent().unwrap().exists());
    assert_eq!(fs::read(&f.path).unwrap(), b"old");
}
