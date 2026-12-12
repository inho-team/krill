use krill_editor::EditorError;
use krill_editor::lsp::code_action::{parse_code_action, parse_code_actions};
use krill_editor::lsp::response::TextEdit;
use krill_editor::lsp::workspace_edit::{
    PathBase, parse_apply_edit_request, parse_rename, text_edits_to_changes,
    workspace_edit_needs_base, workspace_edit_to_steps,
};
use krill_editor::text::{Position, Range, apply};
use krill_protocol::editor::{Base, EditStep};
use serde_json::json;

use super::RANGE;

fn base(path: &str) -> PathBase {
    PathBase {
        path: path.into(),
        base: Base::Hash("hash".into()),
    }
}

fn edit(start: u32, end: u32, new_text: &str) -> TextEdit {
    TextEdit {
        range: Range {
            start: Position {
                line: 0,
                character: start,
            },
            end: Position {
                line: 0,
                character: end,
            },
        },
        new_text: new_text.into(),
    }
}

#[test]
fn changes_map_becomes_sorted_text_steps() {
    let json = json!({"changes":{
        "file:///b.rs":[{"range":RANGE,"newText":"b"}],
        "file:///a.rs":[{"range":RANGE,"newText":"a"}]
    }})
    .to_string();
    assert_eq!(
        workspace_edit_needs_base(&json).unwrap(),
        ["/a.rs", "/b.rs"]
    );
    let steps = workspace_edit_to_steps(&json, &[base("/b.rs"), base("/a.rs")]).unwrap();
    for (step, name) in steps.iter().zip(["a", "b"]) {
        let EditStep::Text {
            path,
            base,
            changes,
        } = step
        else {
            panic!("{step:?}")
        };
        assert_eq!(path, &format!("/{name}.rs"));
        assert_eq!(base, &Base::Hash("hash".into()));
        assert_eq!(
            (changes[0].range, changes[0].text.as_str()),
            (Some(RANGE), name)
        );
    }
}

#[test]
fn versioned_document_edit_uses_lsp_version() {
    let json = json!({"documentChanges":[
        {"textDocument":{"uri":"file:///a.rs","version":7},"edits":[{"range":RANGE,"newText":"a"}]}
    ]})
    .to_string();
    assert_eq!(
        workspace_edit_needs_base(&json).unwrap(),
        Vec::<String>::new()
    );
    assert!(matches!(
        workspace_edit_to_steps(&json, &[base("/a.rs")])
            .unwrap()
            .as_slice(),
        [EditStep::Text {
            base: Base::Version(7),
            ..
        }]
    ));
}

#[test]
fn document_changes_keep_order_with_file_ops() {
    let json = json!({"documentChanges":[
        {"kind":"create","uri":"file:///n.rs","options":{"overwrite":true}},
        {"textDocument":{"uri":"file:///n.rs","version":null},"edits":[{"range":RANGE,"newText":"new","annotationId":"x"}]},
        {"kind":"rename","oldUri":"file:///a.rs","newUri":"file:///b.rs","options":{"ignoreIfExists":true}},
        {"kind":"delete","uri":"file:///old","options":{"recursive":true}}
    ]}).to_string();
    assert_eq!(workspace_edit_needs_base(&json).unwrap(), ["/n.rs"]);
    assert_eq!(
        workspace_edit_to_steps(&json, &[base("/n.rs")]).unwrap(),
        [
            EditStep::Create {
                path: "/n.rs".into(),
                overwrite: true,
                ignore_if_exists: false
            },
            EditStep::Text {
                path: "/n.rs".into(),
                base: Base::Hash("hash".into()),
                changes: text_edits_to_changes(&[TextEdit {
                    range: RANGE,
                    new_text: "new".into()
                }])
                .unwrap()
            },
            EditStep::Rename {
                from: "/a.rs".into(),
                to: "/b.rs".into(),
                overwrite: false,
                ignore_if_exists: true
            },
            EditStep::Delete {
                path: "/old".into(),
                recursive: true,
                ignore_if_not_exists: false
            },
        ]
    );
}

#[test]
fn same_file_entries_merge_in_order() {
    let inserts = [edit(0, 0, "A"), edit(0, 0, "B")];
    let json = json!({"documentChanges":[
        {"textDocument":{"uri":"file:///a.rs","version":null},"edits":[{"range":inserts[0].range,"newText":"A"}]},
        {"textDocument":{"uri":"file:///a.rs","version":null},"edits":[{"range":inserts[1].range,"newText":"B"}]}
    ]}).to_string();
    assert_eq!(workspace_edit_needs_base(&json).unwrap(), ["/a.rs"]);
    let steps = workspace_edit_to_steps(&json, &[base("/a.rs")]).unwrap();
    assert_eq!(steps.len(), 1);
    let EditStep::Text { changes, .. } = &steps[0] else {
        panic!("{steps:?}")
    };
    let mut text = "abc".to_owned();
    apply(&mut text, changes).unwrap();
    assert_eq!(text, "ABabc");
}

#[test]
fn file_op_between_same_path_edits_is_edit_order_error() {
    let edit = json!({"textDocument":{"uri":"file:///a.rs","version":7},"edits":[{"range":RANGE,"newText":"a"}]});
    let json =
        json!({"documentChanges":[edit, {"kind":"delete","uri":"file:///a.rs"}, edit]}).to_string();
    assert!(matches!(
        workspace_edit_to_steps(&json, &[]),
        Err(EditorError::Lsp {
            code: "edit_order",
            ..
        })
    ));
}

#[test]
fn missing_base_is_error() {
    let json = json!({"changes":{"file:///a.rs": [{"range":RANGE,"newText":"a"}]}}).to_string();
    assert_eq!(
        workspace_edit_to_steps(&json, &[]),
        Err(EditorError::Lsp {
            code: "missing_base",
            message: "/a.rs".into()
        })
    );
}

#[test]
fn non_file_uri_is_error() {
    let json =
        json!({"documentChanges":[{"kind":"delete","uri":"https://example.test/a"}]}).to_string();
    assert!(matches!(
        workspace_edit_to_steps(&json, &[]),
        Err(EditorError::Lsp {
            code: "unsupported_uri",
            ..
        })
    ));
}

#[test]
fn text_edits_apply_in_reverse_order() {
    let mut text = "abc def".to_owned();
    let changes = text_edits_to_changes(&[edit(0, 3, "x"), edit(4, 7, "y")]).unwrap();
    apply(&mut text, &changes).unwrap();
    assert_eq!(text, "x y");
}

#[test]
fn overlapping_edits_rejected() {
    for second in [
        edit(2, 4, "overlap"),
        edit(2, 2, "insertion"),
        edit(4, 2, "backwards"),
    ] {
        assert!(matches!(
            text_edits_to_changes(&[edit(0, 3, "large"), second]),
            Err(EditorError::Lsp {
                code: "overlapping_edits",
                ..
            })
        ));
    }
}

#[test]
fn code_action_and_command_union() {
    let edit = json!({"changes":{"file:///x":[]}});
    let resolved = json!({"title":"fix","kind":"quickfix","isPreferred":true,"edit":edit});
    let command = json!({"title":"run","command":"run-command","arguments":[]});
    let unresolved = json!({"title":"choose","data":8,"disabled":{"reason":"read only"}});
    let response = json!({"result":[resolved,command,unresolved]}).to_string();
    let actions = parse_code_actions(&response).unwrap();
    assert_eq!(
        actions[0].edit_json.as_deref(),
        Some(edit.to_string().as_str())
    );
    assert!(actions[0].preferred);
    assert_eq!(actions[1].kind, None);
    assert_eq!(actions[1].command.as_ref().unwrap().command, "run-command");
    assert!(actions[2].needs_resolve);
    assert_eq!(actions[2].disabled_reason.as_deref(), Some("read only"));
    assert_eq!(
        parse_code_action(&json!({"result":resolved}).to_string()).unwrap(),
        actions[0]
    );
}

#[test]
fn apply_edit_request_params_and_rename() {
    let edit = json!({"changes":{}});
    let labeled =
        parse_apply_edit_request(&json!({"label":"Rename","edit":edit}).to_string()).unwrap();
    let unlabeled = parse_apply_edit_request(&json!({"edit":edit}).to_string()).unwrap();
    assert_eq!(labeled.label.as_deref(), Some("Rename"));
    assert_eq!(unlabeled.label, None);
    for request in [labeled, unlabeled] {
        assert_eq!(request.edit_json, edit.to_string());
    }
    assert_eq!(parse_rename(r#"{"result":null}"#).unwrap(), None);
    assert_eq!(
        parse_rename(&json!({"result":edit}).to_string()).unwrap(),
        Some(edit.to_string())
    );
}
