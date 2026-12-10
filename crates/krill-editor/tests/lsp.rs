//! Wire-shape tests for editor LSP helpers.

use krill_editor::EditorError;
use krill_editor::lsp::request::{
    code_action_params, completion_params, document_diagnostic_params, document_params,
    execute_command_params, formatting_params, hierarchy_item_params, position_params,
    range_formatting_params, range_params, references_params, rename_params,
    semantic_tokens_delta_params, workspace_symbol_params,
};
use krill_editor::text::{Position, Range};
use serde_json::{Value, json};

const PATH: &str = "/r/a b.rs";
const POSITION: Position = Position {
    line: 3,
    character: 4,
};
const RANGE: Range = Range {
    start: POSITION,
    end: Position {
        line: 3,
        character: 8,
    },
};

fn document() -> Value {
    json!({"uri":"file:///r/a%20b.rs"})
}

#[expect(
    clippy::unwrap_used,
    reason = "The request builder must produce valid JSON"
)]
fn wire(value: &str) -> Value {
    serde_json::from_str(value).unwrap()
}

#[test]
fn completion_params_match_lsp() {
    let triggered = wire(&completion_params(PATH, POSITION, Some(".")));
    assert_eq!(
        triggered,
        json!({
            "textDocument":document(), "position":POSITION,
            "context":{"triggerKind":2,"triggerCharacter":"."}
        })
    );
    assert_eq!(
        wire(&completion_params(PATH, POSITION, None)),
        json!({"textDocument":document(), "position":POSITION,"context":{"triggerKind":1}})
    );
}

#[test]
fn position_params_shape() {
    assert_eq!(
        wire(&position_params(PATH, POSITION)),
        json!({"textDocument":document(), "position":POSITION})
    );
    assert_eq!(
        wire(&document_params(PATH)),
        json!({"textDocument":document()})
    );
    assert_eq!(
        wire(&range_params(PATH, RANGE)),
        json!({"textDocument":document(), "range":RANGE})
    );
    assert_eq!(
        wire(&workspace_symbol_params("test")),
        json!({"query":"test"})
    );
}

#[test]
fn references_include_declaration() {
    assert_eq!(
        wire(&references_params(PATH, POSITION, false)),
        json!({
            "textDocument":document(),"position":POSITION,"context":{"includeDeclaration":false}
        })
    );
}

#[test]
fn rename_carries_new_name() {
    assert_eq!(
        wire(&rename_params(PATH, POSITION, "renamed")),
        json!({"textDocument":document(),"position":POSITION,"newName":"renamed"})
    );
}

#[test]
fn code_action_passes_diagnostics_and_only() {
    let diagnostic_range = Range {
        start: Position {
            line: 3,
            character: 5,
        },
        end: RANGE.end,
    };
    let server_data = json!({"id":123});
    let raw = json!({"range":RANGE,"message":"fix me","data":server_data}).to_string();
    assert_eq!(
        wire(
            &code_action_params(
                PATH,
                RANGE,
                [(diagnostic_range, raw.as_str())],
                &["quickfix".into()]
            )
            .unwrap()
        ),
        json!({
            "textDocument":document(),"range":RANGE,"context":{
                "diagnostics":[{"range":diagnostic_range,"message":"fix me","data":server_data}],
                "only":["quickfix"]
            }
        })
    );
    assert_eq!(
        wire(&code_action_params(PATH, RANGE, [], &[]).unwrap()),
        json!({
            "textDocument":document(),"range":RANGE,"context":{"diagnostics":[]}
        })
    );
}

#[test]
fn execute_command_arguments_are_raw() {
    assert_eq!(
        wire(&execute_command_params("editor.fix", r#"[{"x":3}, true]"#).unwrap()),
        json!({"command":"editor.fix","arguments":[{"x":3},true]})
    );
}

#[test]
fn delta_and_diagnostic_previous_result_id() {
    let expected = json!({"textDocument":document(),"previousResultId":"old"});
    assert_eq!(wire(&semantic_tokens_delta_params(PATH, "old")), expected);
    assert_eq!(
        wire(&document_diagnostic_params(PATH, Some("old"))),
        expected
    );
    assert_eq!(
        wire(&document_diagnostic_params(PATH, None)),
        json!({"textDocument":document()})
    );
}

#[test]
fn formatting_options() {
    let options = json!({"tabSize":4,"insertSpaces":true});
    assert_eq!(
        wire(&formatting_params(PATH, 4, true)),
        json!({"textDocument":document(),"options":options})
    );
    assert_eq!(
        wire(&range_formatting_params(PATH, RANGE, 4, true)),
        json!({
            "textDocument":document(),"range":RANGE,"options":options
        })
    );
}

#[test]
fn hierarchy_item_wrapped() {
    assert_eq!(
        wire(&hierarchy_item_params(r#"{"name":"main","data":{"id":6}}"#).unwrap()),
        json!({"item":{"name":"main","data":{"id":6}}})
    );
}

#[test]
fn bad_json_argument_is_error() {
    assert!(matches!(
        hierarchy_item_params("{"),
        Err(EditorError::Json(_))
    ));
    assert!(matches!(
        execute_command_params("fix", "["),
        Err(EditorError::Json(_))
    ));
    assert!(matches!(
        code_action_params(PATH, RANGE, [(RANGE, "{")], &[]),
        Err(EditorError::Json(_))
    ));
}

#[path = "lsp/response.rs"]
mod response;

#[path = "lsp/workspace.rs"]
mod workspace;
