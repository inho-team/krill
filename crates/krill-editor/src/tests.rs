use std::sync::Arc;

use crate::highlight::kind::kind_of_capture;
use crate::lang::{ALL_GRAMMARS, Grammar, grammar_for, grammar_for_path, lang_of, queries};

#[test]
fn grammar_for_accepts_contract_ids_only() {
    for id in [
        "rust",
        "typescript",
        "javascript",
        "dart",
        "java",
        "kotlin",
        "csharp",
        "c",
        "python",
        "go",
    ] {
        assert!(grammar_for(id, None).is_some(), "{id}");
    }
    assert_eq!(grammar_for("cobol", None), None);
    assert_eq!(grammar_for("TypeScript", None), None);
}

#[test]
fn tsx_only_for_tsx_paths() {
    assert_eq!(
        grammar_for("typescript", Some("/a/x.TSX")),
        Some(Grammar::Tsx)
    );
    assert_eq!(
        grammar_for("typescript", Some("/a/x.ts")),
        Some(Grammar::TypeScript)
    );
    assert_eq!(grammar_for("typescript", None), Some(Grammar::TypeScript));
    assert_eq!(
        grammar_for("javascript", Some("/a/x.jsx")),
        Some(Grammar::JavaScript)
    );
}

#[test]
fn lang_of_delegates_to_protocol() {
    for path in [
        "/a/b.rs",
        "/a/B.TSX",
        "C:\\a\\b.kt",
        "/a/x.h",
        "/a/Makefile",
        "/a/.rs",
        "/a/b.pyi",
    ] {
        assert_eq!(
            lang_of(path),
            krill_protocol::lsp::lang_of(path).map(|l| l.id().to_owned()),
            "{path}"
        );
    }
    assert_eq!(grammar_for_path("/a/b.tsx"), Some(Grammar::Tsx));
    assert_eq!(grammar_for_path("/a/Makefile"), None);
}

#[test]
fn every_grammar_query_compiles_and_releases_after_last_user() {
    for grammar in ALL_GRAMMARS {
        let first = queries(grammar).unwrap();
        let second = queries(grammar).unwrap();
        assert!(Arc::ptr_eq(&first, &second));
        for (capture, kind) in first.highlights.capture_names().iter().zip(&first.kinds) {
            assert_eq!(*kind, kind_of_capture(capture));
            assert!(
                kind.is_some()
                    || capture.starts_with('_')
                    || matches!(*capture, "embedded" | "none"),
                "{grammar:?}: {capture}"
            );
        }
        let mut parser = tree_sitter::Parser::new();
        parser.set_language(&first.language).unwrap();
        drop((first, second));
        assert!(!crate::lang::is_cached(grammar));
    }
}
