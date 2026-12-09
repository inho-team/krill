//! Supported language IDs and grammar selection.

#[cfg_attr(
    not(test),
    expect(dead_code, reason = "Highlighting will consume the query cache")
)]
pub(crate) mod grammar;

pub use grammar::{ALL_GRAMMARS, Grammar};
#[cfg(test)]
pub(crate) use grammar::{is_cached, queries};

/// Returns the editor language ID for a path recognized by the protocol.
pub fn lang_of(path: &str) -> Option<String> {
    krill_protocol::lsp::lang_of(path).map(|lang| lang.id().to_owned())
}

/// Selects a grammar for a language ID, using a TSX path to select TSX syntax.
pub fn grammar_for(lang: &str, path: Option<&str>) -> Option<Grammar> {
    Some(match lang {
        "rust" => Grammar::Rust,
        "typescript" if path.is_some_and(is_tsx) => Grammar::Tsx,
        "typescript" => Grammar::TypeScript,
        "javascript" => Grammar::JavaScript,
        "dart" => Grammar::Dart,
        "java" => Grammar::Java,
        "kotlin" => Grammar::Kotlin,
        "csharp" => Grammar::CSharp,
        "c" => Grammar::C,
        "python" => Grammar::Python,
        "go" => Grammar::Go,
        _ => return None,
    })
}

fn is_tsx(path: &str) -> bool {
    path.rsplit_once('.')
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("tsx"))
}

/// Selects a grammar for a path whose language is recognized by the protocol.
pub fn grammar_for_path(path: &str) -> Option<Grammar> {
    let lang = krill_protocol::lsp::lang_of(path)?;
    grammar_for(lang.id(), Some(path))
}
