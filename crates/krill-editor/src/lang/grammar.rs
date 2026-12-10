use std::sync::{Arc, Mutex, PoisonError, Weak};

use tree_sitter::{Language, Query};

use crate::error::EditorError;
use crate::highlight::kind::{Kind, kind_of_capture};

/// A syntax grammar used for highlighting and run targets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Grammar {
    /// Rust.
    Rust,
    /// TypeScript without JSX.
    TypeScript,
    /// TypeScript with JSX.
    Tsx,
    /// JavaScript with JSX.
    JavaScript,
    /// Dart.
    Dart,
    /// Java.
    Java,
    /// Kotlin.
    Kotlin,
    /// C#.
    CSharp,
    /// C.
    C,
    /// Python.
    Python,
    /// Go.
    Go,
}

/// Every grammar compiled into the editor.
pub const ALL_GRAMMARS: [Grammar; 11] = [
    Grammar::Rust,
    Grammar::TypeScript,
    Grammar::Tsx,
    Grammar::JavaScript,
    Grammar::Dart,
    Grammar::Java,
    Grammar::Kotlin,
    Grammar::CSharp,
    Grammar::C,
    Grammar::Python,
    Grammar::Go,
];

static CACHE: Mutex<[Weak<GrammarQueries>; ALL_GRAMMARS.len()]> =
    Mutex::new([const { Weak::new() }; ALL_GRAMMARS.len()]);

pub(crate) struct GrammarQueries {
    pub(crate) language: Language,
    pub(crate) highlights: Query,
    pub(crate) kinds: Vec<Option<Kind>>,
}

impl Grammar {
    pub(crate) fn name(self) -> &'static str {
        match self {
            Self::Rust => "rust",
            Self::TypeScript => "typescript",
            Self::Tsx => "tsx",
            Self::JavaScript => "javascript",
            Self::Dart => "dart",
            Self::Java => "java",
            Self::Kotlin => "kotlin",
            Self::CSharp => "csharp",
            Self::C => "c",
            Self::Python => "python",
            Self::Go => "go",
        }
    }

    pub(crate) fn language(self) -> Language {
        self.grammar().0
    }

    fn grammar(self) -> (Language, &'static [&'static str]) {
        match self {
            Self::Rust => (
                tree_sitter_rust::LANGUAGE.into(),
                &[tree_sitter_rust::HIGHLIGHTS_QUERY],
            ),
            Self::TypeScript => (
                tree_sitter_typescript::LANGUAGE_TYPESCRIPT.into(),
                &[
                    tree_sitter_javascript::HIGHLIGHT_QUERY,
                    tree_sitter_typescript::HIGHLIGHTS_QUERY,
                ],
            ),
            Self::Tsx => (
                tree_sitter_typescript::LANGUAGE_TSX.into(),
                &[
                    tree_sitter_javascript::HIGHLIGHT_QUERY,
                    tree_sitter_typescript::HIGHLIGHTS_QUERY,
                    tree_sitter_javascript::JSX_HIGHLIGHT_QUERY,
                ],
            ),
            Self::JavaScript => (
                tree_sitter_javascript::LANGUAGE.into(),
                &[
                    tree_sitter_javascript::HIGHLIGHT_QUERY,
                    tree_sitter_javascript::JSX_HIGHLIGHT_QUERY,
                ],
            ),
            Self::Dart => (
                tree_sitter_dart::LANGUAGE.into(),
                &[tree_sitter_dart::HIGHLIGHTS_QUERY],
            ),
            Self::Java => (
                tree_sitter_java::LANGUAGE.into(),
                &[tree_sitter_java::HIGHLIGHTS_QUERY],
            ),
            Self::Kotlin => (
                tree_sitter_kotlin_sg::LANGUAGE.into(),
                &[tree_sitter_kotlin_sg::HIGHLIGHTS_QUERY],
            ),
            Self::CSharp => (
                tree_sitter_c_sharp::LANGUAGE.into(),
                &[tree_sitter_c_sharp::HIGHLIGHTS_QUERY],
            ),
            Self::C => (
                tree_sitter_c::LANGUAGE.into(),
                &[tree_sitter_c::HIGHLIGHT_QUERY],
            ),
            Self::Python => (
                tree_sitter_python::LANGUAGE.into(),
                &[tree_sitter_python::HIGHLIGHTS_QUERY],
            ),
            Self::Go => (
                tree_sitter_go::LANGUAGE.into(),
                &[tree_sitter_go::HIGHLIGHTS_QUERY],
            ),
        }
    }

    fn compile(self) -> Result<GrammarQueries, EditorError> {
        let (language, sources) = self.grammar();
        let mut highlights =
            Query::new(&language, &sources.join("\n")).map_err(|error| EditorError::Query {
                grammar: self.name(),
                message: error.to_string(),
            })?;
        for pattern in 0..highlights.pattern_count() {
            if !highlights.general_predicates(pattern).is_empty() {
                highlights.disable_pattern(pattern);
            }
        }
        let kinds = highlights
            .capture_names()
            .iter()
            .map(|name| kind_of_capture(name))
            .collect();
        Ok(GrammarQueries {
            language,
            highlights,
            kinds,
        })
    }
}

pub(crate) fn queries(grammar: Grammar) -> Result<Arc<GrammarQueries>, EditorError> {
    let mut cache = CACHE.lock().unwrap_or_else(PoisonError::into_inner);
    let slot = cache.get_mut(grammar as usize);
    if let Some(existing) = slot.as_ref().and_then(|entry| entry.upgrade()) {
        return Ok(existing);
    }
    let compiled = Arc::new(grammar.compile()?);
    if let Some(slot) = slot {
        *slot = Arc::downgrade(&compiled);
    }
    Ok(compiled)
}

#[cfg(test)]
pub(crate) fn is_cached(grammar: Grammar) -> bool {
    CACHE
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(grammar as usize)
        .is_some_and(|entry| entry.strong_count() != 0)
}
