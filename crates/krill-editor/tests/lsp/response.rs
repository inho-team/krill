use krill_editor::EditorError;
use krill_editor::lsp::response::{
    ParamRange, parse_calls, parse_code_lens, parse_code_lenses, parse_completion,
    parse_completion_item, parse_hierarchy_items, parse_hover, parse_inlay_hints, parse_locations,
    parse_prepare_rename, parse_semantic_tokens, parse_signature_help, parse_symbols,
    parse_text_edits,
};
use serde_json::{Value, json};

use super::{POSITION, RANGE};

fn response(value: Value) -> String {
    Value::Object(serde_json::Map::from_iter([("result".into(), value)])).to_string()
}

#[test]
fn completion_accepts_array_and_list() {
    let items = json!([{"label":"z","kind":3},{"label":"a","documentation":{"kind":"markdown","value":"**a**"}}]);
    let array = parse_completion(&response(items.clone())).unwrap();
    let list = parse_completion(&response(json!({"isIncomplete":true,"items":items}))).unwrap();
    assert!(!array.incomplete);
    assert!(list.incomplete);
    assert_eq!(array.items, list.items);
    let first = &array.items[0];
    assert_eq!(
        (
            &*first.label,
            &*first.insert_text,
            first.documentation.as_deref()
        ),
        ("a", "a", Some("**a**"))
    );
    assert_eq!(
        (&*first.sort_text, &*first.filter_text, first.preselect),
        ("a", "a", false)
    );
    assert_eq!(array.items[1].kind.as_deref(), Some("function"));
    assert_eq!(parse_completion(&response(Value::Null)).unwrap().items, []);
}

#[test]
fn completion_text_edit_wins_over_insert_text() {
    let got = parse_completion_item(&response(json!({
        "label":"placeholder","detail":"detail","insertText":"older","insertTextFormat":2,
        "textEdit":{"range":RANGE,"newText":"main(${1:x})"},
        "additionalTextEdits":[{"range":RANGE,"newText":"use x;"}],"preselect":true
    })))
    .unwrap();
    assert_eq!(got.insert_text, "main(${1:x})");
    assert!(got.is_snippet);
    assert!(got.preselect);
    assert_eq!(got.detail.as_deref(), Some("detail"));
    assert_eq!(got.edit.unwrap().range, RANGE);
    assert_eq!(got.additional_edits[0].new_text, "use x;");
    assert_eq!(
        serde_json::from_str::<Value>(&got.raw_json).unwrap()["insertText"],
        "older"
    );
}

#[test]
fn insert_replace_edit_uses_insert_range() {
    let got = parse_completion_item(&response(json!({
        "label":"x","textEdit":{"insert":RANGE,"replace":{"start":POSITION,"end":{"line":3,"character":9}},"newText":"foo"}
    }))).unwrap();
    assert_eq!(got.edit.unwrap().range, RANGE);
    assert_eq!(got.insert_text, "foo");
}

#[test]
fn completion_capped_at_1000_sorted() {
    let entries: Vec<_> = (0..1_020)
        .rev()
        .map(|i| json!({"label":format!("x{i:04}")}))
        .collect();
    let result = parse_completion(&response(json!(entries))).unwrap();
    assert_eq!(result.items.len(), 1_000);
    assert_eq!(result.items.first().unwrap().label, "x0000");
    assert_eq!(result.items.last().unwrap().label, "x0999");
}

#[test]
fn completion_truncation_marks_response_incomplete() {
    let mut entries = vec![json!({"label":"a"}); 1_000];
    let exact = parse_completion(&response(json!(entries))).unwrap();
    assert!(!exact.incomplete);
    entries.push(json!({"label":"b"}));
    for value in [
        json!(entries),
        json!({"isIncomplete":false,"items":entries}),
    ] {
        let capped = parse_completion(&response(value)).unwrap();
        assert_eq!(capped.items.len(), 1_000);
        assert!(capped.incomplete);
    }
}

#[test]
fn hover_variants_become_markdown() {
    let variants = [
        (json!("one"), "one"),
        (
            json!({"language":"rust","value":"fn a()"}),
            "```rust\nfn a()\n```",
        ),
        (
            json!(["one",{"language":"rust","value":"fn a()"}]),
            "one\n\n```rust\nfn a()\n```",
        ),
        (json!({"kind":"markdown","value":"**a**"}), "**a**"),
        (
            json!({"kind":"plaintext","value":"a*b"}),
            "```text\na*b\n```",
        ),
    ];
    for (contents, expected) in variants {
        let item = parse_hover(&response(json!({"contents":contents,"range":RANGE})))
            .unwrap()
            .unwrap();
        assert_eq!(item.markdown, expected);
        assert_eq!(item.range, Some(RANGE));
    }
    assert_eq!(parse_hover(&response(Value::Null)).unwrap(), None);
}

#[test]
fn signature_param_labels_as_offsets_or_strings() {
    let item = parse_signature_help(&response(json!({
        "signatures":[{"label":"f(😀, value)","documentation":"a", "parameters":[{"label":[2,4]},{"label":"value"},{"label":"missing"}]}],
        "activeSignature":0,"activeParameter":1
    }))).unwrap().unwrap();
    assert_eq!(item.active_signature, 0);
    assert_eq!(item.active_parameter, Some(1));
    assert_eq!(item.signatures[0].documentation.as_deref(), Some("a"));
    assert_eq!(
        item.signatures[0].parameters,
        [
            ParamRange { start: 2, end: 4 },
            ParamRange { start: 6, end: 11 },
            ParamRange { start: 0, end: 0 }
        ]
    );
}

#[test]
fn signature_string_labels_follow_open_paren_and_previous_parameter() {
    let item = parse_signature_help(&response(json!({
        "signatures":[
            {"label":"max(a, b)","parameters":[{"label":"a"},{"label":"b"}]},
            {"label":"🦀f(a, a, a)","parameters":[{"label":"a"},{"label":[7,8]},{"label":"a"}]}
        ]
    })))
    .unwrap()
    .unwrap();
    assert_eq!(
        item.signatures[0].parameters,
        [
            ParamRange { start: 4, end: 5 },
            ParamRange { start: 7, end: 8 }
        ]
    );
    assert_eq!(
        item.signatures[1].parameters,
        [
            ParamRange { start: 4, end: 5 },
            ParamRange { start: 7, end: 8 },
            ParamRange { start: 10, end: 11 }
        ]
    );
}

#[test]
fn locations_accept_single_array_and_links() {
    let location = json!({"uri":"file:///r/a%20b.rs","range":RANGE});
    let link =
        json!({"targetUri":"file:///r/a%20b.rs","targetRange":RANGE,"targetSelectionRange":RANGE});
    for value in [location.clone(), json!([location]), json!([link])] {
        let got = parse_locations(&response(value)).unwrap();
        assert_eq!((got[0].path.as_str(), got[0].range), ("/r/a b.rs", RANGE));
    }
    assert!(
        parse_locations(&response(
            json!([{"uri":"https://example.test","range":RANGE}])
        ))
        .unwrap()
        .is_empty()
    );
    assert!(parse_locations(&response(Value::Null)).unwrap().is_empty());
}

#[test]
fn document_symbols_flatten_with_depth() {
    let got = parse_symbols(&response(json!([{
        "name":"outer","kind":5,"range":RANGE,"selectionRange":RANGE,
        "children":[{"name":"inner","detail":"description","kind":26,"range":RANGE,"selectionRange":RANGE}]
    }]))).unwrap();
    assert_eq!(
        (got[0].name.as_str(), got[0].kind.as_str(), got[0].depth),
        ("outer", "class", 0)
    );
    assert_eq!(
        (got[1].name.as_str(), got[1].kind.as_str(), got[1].depth),
        ("inner", "typeParameter", 1)
    );
    assert!(got.iter().all(|symbol| symbol.path.is_none()));
}

#[test]
fn symbol_information_has_path() {
    let got = parse_symbols(&response(json!([
        {"name":"outer","kind":5,"location":{"uri":"file:///r/a","range":RANGE}},
        {"name":"inner","kind":6,"location":{"uri":"file:///r/b"}}
    ])))
    .unwrap();
    assert_eq!(got[0].path.as_deref(), Some("/r/a"));
    assert_eq!(got[0].range, RANGE);
    assert_eq!(got[1].path.as_deref(), Some("/r/b"));
    assert_eq!(
        (got[1].range.start.line, got[1].range.end.character),
        (0, 0)
    );
}

#[test]
fn inlay_label_parts_concatenate() {
    let got = parse_inlay_hints(&response(json!([{
        "position":POSITION,"label":[{"value":"arg"},{"value":":"}],"kind":2,"paddingRight":true
    }])))
    .unwrap();
    assert_eq!(
        (
            &*got[0].label,
            got[0].kind.as_deref(),
            got[0].padding_left,
            got[0].padding_right
        ),
        ("arg:", Some("parameter"), false, true)
    );
    assert_eq!(got[0].position, POSITION);
}

#[test]
fn prepare_rename_variants() {
    let placeholder = parse_prepare_rename(&response(json!({"range":RANGE,"placeholder":"old"})))
        .unwrap()
        .unwrap();
    assert_eq!(
        (placeholder.range, placeholder.placeholder.as_deref()),
        (Some(RANGE), Some("old"))
    );
    assert_eq!(
        parse_prepare_rename(&response(json!(RANGE)))
            .unwrap()
            .unwrap()
            .range,
        Some(RANGE)
    );
    let default = parse_prepare_rename(&response(json!({"defaultBehavior":true})))
        .unwrap()
        .unwrap();
    assert_eq!((default.range, default.placeholder), (None, None));
    assert_eq!(parse_prepare_rename(&response(Value::Null)).unwrap(), None);
}

#[test]
fn formatting_null_is_empty() {
    assert!(parse_text_edits(&response(Value::Null)).unwrap().is_empty());
    let got = parse_text_edits(&response(json!([{"range":RANGE,"newText":"formatted"}]))).unwrap();
    assert_eq!(
        (got[0].range, got[0].new_text.as_str()),
        (RANGE, "formatted")
    );
}

#[test]
fn call_hierarchy_incoming_uses_from() {
    let item = json!({"name":"a","kind":12,"uri":"file:///r/a","range":RANGE,"selectionRange":RANGE,"data":{"id":8}});
    let items = parse_hierarchy_items(&response(json!([item]))).unwrap();
    assert_eq!(items[0].path, "/r/a");
    assert_eq!(
        serde_json::from_str::<Value>(&items[0].raw_json).unwrap(),
        item
    );
    for (incoming, field) in [(true, "from"), (false, "to")] {
        let got = parse_calls(
            &response(json!([{(field):item,"fromRanges":[RANGE]}])),
            incoming,
        )
        .unwrap();
        assert_eq!(&got[0].item, &items[0]);
        assert_eq!(got[0].ranges, [RANGE]);
    }
}

#[test]
fn code_lens_with_and_without_command() {
    let unresolved = json!({"range":RANGE,"data":{"id":8}});
    let resolved = json!({"range":RANGE,"command":{"title":"Run","command":"run","arguments":[1]}});
    let got = parse_code_lenses(&response(json!([unresolved, resolved]))).unwrap();
    assert!(got[0].command.is_none());
    assert_eq!(
        serde_json::from_str::<Value>(&got[0].raw_json).unwrap(),
        unresolved
    );
    let resolved = parse_code_lens(&response(resolved)).unwrap();
    assert_eq!(resolved, got[1]);
    assert_eq!(resolved.command.unwrap().arguments_json, "[1]");
}

#[test]
fn semantic_full_and_delta() {
    let previous = [0, 0, 1, 0, 0, 1, 0, 1, 0, 0];
    let full = parse_semantic_tokens(&response(json!({"resultId":"first","data":previous})), &[])
        .unwrap()
        .unwrap();
    assert_eq!(full.data, previous);
    assert_eq!(full.result_id.as_deref(), Some("first"));
    let delta = parse_semantic_tokens(
        &response(json!({"resultId":"second","edits":[
            {"start":5,"deleteCount":5,"data":[2,0,1,0,0]}
        ]})),
        &previous,
    )
    .unwrap()
    .unwrap();
    assert_eq!(delta.data, [0, 0, 1, 0, 0, 2, 0, 1, 0, 0]);
    assert_eq!(delta.result_id.as_deref(), Some("second"));
    assert_eq!(
        parse_semantic_tokens(&response(Value::Null), &previous).unwrap(),
        None
    );
}

#[test]
fn semantic_truncation_discards_result_id() {
    let limit = krill_editor::semantic::MAX_SEMANTIC_TOKENS * 5;
    let previous = vec![0; limit];
    let exact = parse_semantic_tokens(&response(json!({"resultId":"full","data":previous})), &[])
        .unwrap()
        .unwrap();
    assert_eq!(exact.result_id.as_deref(), Some("full"));
    let full = parse_semantic_tokens(
        &response(json!({"resultId":"full","data":vec![0; limit + 5]})),
        &[],
    )
    .unwrap()
    .unwrap();
    let delta = parse_semantic_tokens(
        &response(json!({"resultId":"delta","edits":[{"start":limit,"deleteCount":0,"data":[0,0,0,0,0]}]})),
        &previous,
    ).unwrap().unwrap();
    for tokens in [full, delta] {
        assert_eq!(tokens.data.len(), limit);
        assert_eq!(tokens.result_id, None);
    }
}

#[test]
fn bad_semantic_delta_is_error() {
    let response = response(json!({"edits":[{"start":3,"deleteCount":1}]}));
    assert!(matches!(
        parse_semantic_tokens(&response, &[0]),
        Err(EditorError::Lsp {
            code: "bad_semantic_delta",
            ..
        })
    ));
}

#[test]
fn missing_result_is_error() {
    assert_eq!(
        parse_completion("{}"),
        Err(EditorError::Json("missing result".into()))
    );
}
