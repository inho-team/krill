//! Typed editor document, file read and diff calls against a real daemon.

use std::fs;
use std::future::Future;
use std::path::Path;

use krill_bridge::api::doc::{TextChangeView, TextPosView, TextRangeView};
use serde_json::json;

use super::{RPC_RUNTIME, isolated, local, typed_git::init_repo};

fn block<T>(future: impl Future<Output = T>) -> T {
    RPC_RUNTIME.0.block_on(future)
}

fn insert_at_start(text: &str) -> TextChangeView {
    let start = TextPosView {
        line: 0,
        character: 0,
    };
    TextChangeView {
        range: Some(TextRangeView { start, end: start }),
        text: text.into(),
    }
}

#[test]
fn doc_open_change_save_round_trip() {
    isolated("doc_open_change_save_round_trip", |home| {
        let file = format!("{home}/note.txt");
        fs::write(&file, "abc").unwrap();
        let session = local(home);
        let opened = block(session.doc_open(file.clone())).unwrap();
        assert_eq!(opened.text, "abc");
        assert!(!opened.read_only);
        let leased = block(session.doc_lease("lease-1".into(), file.clone())).unwrap();
        assert_eq!(leased.text, "abc");
        let changed = block(session.doc_change(
            "change-1".into(),
            file.clone(),
            opened.version,
            vec![insert_at_start("x")],
        ))
        .unwrap();
        assert_eq!(changed.version, opened.version + 1);
        let saved = block(session.doc_save("save-1".into(), file.clone(), None, false)).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "xabc");
        let read = block(session.fs_read(file.clone())).unwrap();
        assert_eq!(read.text.as_deref(), Some("xabc"));
        assert_eq!(read.hash.as_deref(), Some(saved.hash.as_str()));
        block(session.doc_close(file)).unwrap();
    });
}

#[test]
fn doc_change_stale_version_keeps_rpc_code() {
    isolated("doc_change_stale_version_keeps_rpc_code", |home| {
        let file = format!("{home}/stale.txt");
        fs::write(&file, "abc").unwrap();
        let session = local(home);
        let opened = block(session.doc_open(file.clone())).unwrap();
        let leased = block(session.doc_lease("lease-2".into(), file.clone())).unwrap();
        assert_eq!(leased.text, "abc");
        let stale = opened.version + 10;
        let raw = block(
            session.call(
                "doc.change".into(),
                json!({"key": {"request_id": "raw"}, "path": file, "version": stale,
                "changes": [{"range": null, "text": "x"}]})
                .to_string(),
            ),
        )
        .unwrap_err()
        .to_string();
        assert!(raw.starts_with("rpc:"), "{raw}");
        let typed = block(session.doc_change(
            "typed".into(),
            file,
            stale,
            vec![TextChangeView {
                range: None,
                text: "x".into(),
            }],
        ))
        .unwrap_err()
        .to_string();
        assert_eq!(typed, raw);
    });
}

#[test]
fn git_diff_matches_the_json_path() {
    isolated("typed_doc::git_diff_matches_the_json_path", |home| {
        let repo = init_repo(home);
        fs::write(Path::new(&repo).join("seed.txt"), "modified seed\n").unwrap();
        let session = local(home);
        let params = json!({"path": repo, "file": "seed.txt", "staged": false});
        let raw = block(session.call("git.diff".into(), params.to_string())).unwrap();
        let raw: serde_json::Value = serde_json::from_str(&raw).unwrap();
        let typed = block(session.git_diff(repo, "seed.txt".into(), false)).unwrap();
        assert!(typed.text.contains("+modified seed"), "{}", typed.text);
        assert_eq!(raw["text"], typed.text);
        assert_eq!(raw["binary"], typed.binary);
        assert_eq!(raw["truncated"], typed.truncated);
    });
}
