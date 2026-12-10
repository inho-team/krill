//! Tests for matching the original search and expanding Rust regex groups.

use krill_editor::EditorError;
use krill_editor::search::expand_replacement;

#[test]
fn numbered_and_named_groups() {
    assert_eq!(
        expand_replacement(r"(\w+)@(\w+)", true, "a@b", "$2@$1").unwrap(),
        "b@a"
    );
    assert_eq!(
        expand_replacement(r"(?P<user>\w+)@\w+", true, "kim@x", "${user}!").unwrap(),
        "kim!"
    );
    assert_eq!(
        expand_replacement(r"(\d)", true, "7", "$$${1}0").unwrap(),
        "$70"
    );
}

#[test]
fn case_flag_matches_search() {
    assert_eq!(
        expand_replacement(r"foo(\d)", false, "FOO1", "bar$1").unwrap(),
        "bar1"
    );
    assert!(matches!(
        expand_replacement(r"foo(\d)", true, "FOO1", "bar$1"),
        Err(EditorError::Search {
            code: "no_match",
            ..
        })
    ));
}

#[test]
fn korean_and_emoji_round_trip() {
    assert_eq!(
        expand_replacement(r"(한)(😀)", true, "한😀", "$2$1").unwrap(),
        "😀한"
    );
}

#[test]
fn ambiguous_group_name_follows_rust_regex() {
    assert_eq!(expand_replacement("(a)", true, "a", "$1b").unwrap(), "");
    assert_eq!(expand_replacement("(a)", true, "a", "${1}b").unwrap(), "ab");
}

#[test]
fn partial_match_is_no_match() {
    for text in ["abc", "ab\n"] {
        assert!(matches!(
            expand_replacement("ab", true, text, "x"),
            Err(EditorError::Search {
                code: "no_match",
                ..
            })
        ));
    }
}

#[test]
fn invalid_pattern_is_error() {
    assert!(matches!(
        expand_replacement("(", true, "", ""),
        Err(EditorError::Search {
            code: "invalid_pattern",
            ..
        })
    ));
}
