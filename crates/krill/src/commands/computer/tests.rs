use super::{app_selector, view};
use serde_json::json;

#[test]
fn parses_app_selectors() {
    for (input, expected) in [
        (" TextEdit ", "TextEdit"),
        ("com.apple.TextEdit", "com.apple.TextEdit"),
        ("pid:42", "pid:42"),
    ] {
        assert_eq!(app_selector(input).as_deref(), Ok(expected));
    }
    for invalid in [
        "",
        "  ",
        "pid:",
        "pid:0",
        "pid:-1",
        "pid:+42",
        "pid:2147483648",
    ] {
        assert!(app_selector(invalid).is_err(), "{invalid}");
    }
}

#[test]
fn filters_tree_without_renumbering_indexes() {
    let mut result = json!({"snapshot": {"treeText":
        "Window: TextEdit\n  1 text area\n  4 Save button\n  8 Save As button"}});
    assert!(view::tree_matches(&result, "save"));
    assert!(!view::tree_matches(&result, "textedit"));
    view::filter(&mut result, Some("SAVE"), Some(1));
    assert_eq!(
        result
            .pointer("/snapshot/treeText")
            .and_then(serde_json::Value::as_str),
        Some("Window: TextEdit\n  4 Save button")
    );
}
