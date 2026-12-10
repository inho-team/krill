//! Flutter bridge for language selection, highlighting, and run targets.

#![expect(
    clippy::needless_pass_by_value,
    reason = "Flutter Rust Bridge passes owned arguments"
)]

pub mod lsp;

use anyhow::Result;
use flutter_rust_bridge::frb;
use krill_editor::{highlight as syntax, lang, run, semantic, text};

/// A zero-based document position.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Position {
    /// Document line.
    pub line: u32,
    /// UTF-16 column.
    pub character: u32,
}

/// A half-open range in a document.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Range {
    /// Inclusive start position.
    pub start: Position,
    /// Exclusive end position.
    pub end: Position,
}

/// A replacement for a document range or the full document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Change {
    /// Range to replace, or none for a full replacement.
    pub range: Option<Range>,
    /// Inserted text.
    pub text: String,
}

/// One classified interval within a document line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Span {
    /// Inclusive UTF-16 column.
    pub start: u32,
    /// Exclusive UTF-16 column.
    pub end: u32,
    /// Theme-independent highlighting category.
    pub kind: String,
}

/// The highlights for one document line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LineSpans {
    /// Zero-based document line.
    pub line: u32,
    /// Highlights in ascending column order.
    pub spans: Vec<Span>,
}

/// The versioned highlights returned to a viewport request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spans {
    /// Ordering sequence from the caller.
    pub seq: u64,
    /// Version of the returned highlights.
    pub version: i64,
    /// Lines in the requested viewport.
    pub lines: Vec<LineSpans>,
}

/// A source location and command for a runnable target.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunTarget {
    /// Zero-based document line.
    pub line: u32,
    /// Test or main entry point.
    pub kind: String,
    /// Display name.
    pub name: String,
    /// Shell command, or empty when disabled.
    pub command: String,
    /// Daemon-side working directory.
    pub cwd: String,
}

/// Optional execution commands for a language.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunTemplate {
    /// Contract language ID.
    pub lang: String,
    /// Test command template.
    pub test: Option<String>,
    /// Main entry point command template.
    pub main: Option<String>,
}

/// Ordered token names published by a language server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemanticLegend {
    /// Contract language ID.
    pub lang: String,
    /// Token type names by index.
    pub token_types: Vec<String>,
    /// Token modifier names by bit position.
    pub token_modifiers: Vec<String>,
}

impl From<text::Position> for Position {
    fn from(value: text::Position) -> Self {
        Self {
            line: value.line,
            character: value.character,
        }
    }
}

impl From<Position> for text::Position {
    fn from(value: Position) -> Self {
        Self {
            line: value.line,
            character: value.character,
        }
    }
}

impl From<text::Range> for Range {
    fn from(value: text::Range) -> Self {
        Self {
            start: value.start.into(),
            end: value.end.into(),
        }
    }
}

impl From<Range> for text::Range {
    fn from(value: Range) -> Self {
        Self {
            start: value.start.into(),
            end: value.end.into(),
        }
    }
}

impl From<text::Change> for Change {
    fn from(value: text::Change) -> Self {
        Self {
            range: value.range.map(Into::into),
            text: value.text,
        }
    }
}

impl From<Change> for text::Change {
    fn from(value: Change) -> Self {
        Self {
            range: value.range.map(Into::into),
            text: value.text,
        }
    }
}

impl From<syntax::Span> for Span {
    fn from(value: syntax::Span) -> Self {
        Self {
            start: value.start,
            end: value.end,
            kind: value.kind.as_str().into(),
        }
    }
}

impl From<syntax::LineSpans> for LineSpans {
    fn from(value: syntax::LineSpans) -> Self {
        Self {
            line: value.line,
            spans: value.spans.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<syntax::Spans> for Spans {
    fn from(value: syntax::Spans) -> Self {
        Self {
            seq: value.seq,
            version: value.version,
            lines: value.lines.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<run::RunTarget> for RunTarget {
    fn from(value: run::RunTarget) -> Self {
        Self {
            line: value.line,
            name: value.name,
            command: value.command,
            cwd: value.cwd,
            kind: value.kind.as_str().into(),
        }
    }
}

impl From<RunTemplate> for run::RunTemplate {
    fn from(value: RunTemplate) -> Self {
        Self {
            lang: value.lang,
            test: value.test,
            main: value.main,
        }
    }
}

impl From<semantic::SemanticLegend> for SemanticLegend {
    fn from(value: semantic::SemanticLegend) -> Self {
        Self {
            lang: value.lang,
            token_types: value.token_types,
            token_modifiers: value.token_modifiers,
        }
    }
}

impl From<SemanticLegend> for semantic::SemanticLegend {
    fn from(value: SemanticLegend) -> Self {
        Self {
            lang: value.lang,
            token_types: value.token_types,
            token_modifiers: value.token_modifiers,
        }
    }
}

/// An editor document with incremental viewport highlighting.
#[frb(opaque)]
pub struct Highlighter(syntax::Highlighter);

impl Highlighter {
    /// Creates a version-zero highlighter for a supported language.
    ///
    /// # Errors
    ///
    /// Returns a language error if the ID is unknown.
    pub fn new(lang: String, text: String) -> Result<Self> {
        Ok(Self(syntax::Highlighter::new(&lang, text)?))
    }

    /// Creates a version-zero highlighter using the file's syntax.
    pub fn for_path(path: String, text: String) -> Option<Self> {
        syntax::Highlighter::for_path(&path, text).map(Self)
    }

    /// Queues edits without waiting for a parse.
    #[frb(sync)]
    pub fn edit(&self, changes: Vec<Change>, new_version: i64) {
        self.0.edit(&into_changes(changes), new_version);
    }

    /// Queues triples of line, start column, and end column with one replacement.
    ///
    /// Columns use UTF-16. A payload with an incomplete triple is ignored.
    #[frb(sync)]
    pub fn edit_same_line(&self, ranges: Vec<u32>, text: String, new_version: i64) {
        let (ranges, remainder) = ranges.as_chunks::<3>();
        if !remainder.is_empty() {
            return;
        }
        let changes: Vec<_> = ranges
            .iter()
            .map(|&[line, start, end]| text::Change {
                range: Some(text::Range {
                    start: text::Position {
                        line,
                        character: start,
                    },
                    end: text::Position {
                        line,
                        character: end,
                    },
                }),
                text: text.clone(),
            })
            .collect();
        self.0.edit(&changes, new_version);
    }

    /// Returns highlights for the inclusive viewport, subject to request ordering.
    pub fn spans(&self, seq: u64, first_line: u32, last_line: u32) -> Spans {
        self.0.spans(seq, first_line, last_line).into()
    }

    /// Releases the document text, tree, and query ownership.
    #[frb(sync)]
    pub fn release(&self) {
        self.0.dispose();
    }
}

fn into_changes(changes: Vec<Change>) -> Vec<text::Change> {
    changes.into_iter().map(Into::into).collect()
}

/// Finds runnable tests and entry points for the supplied project directory.
pub fn run_targets(
    lang: String,
    path: String,
    root: String,
    cwd: String,
    text: String,
    templates: Vec<RunTemplate>,
) -> Vec<RunTarget> {
    let templates: Vec<_> = templates.into_iter().map(Into::into).collect();
    run::run_targets(&lang, &path, &root, &cwd, &text, &templates)
        .into_iter()
        .map(Into::into)
        .collect()
}

/// Reads a semantic token legend from a server's capabilities JSON.
#[frb(sync)]
pub fn semantic_legend(capabilities_json: String, lang: String) -> Option<SemanticLegend> {
    let capabilities = serde_json::from_str(&capabilities_json).ok()?;
    semantic::semantic_legend(&capabilities, &lang).map(Into::into)
}

/// Decodes server semantic tokens into editor highlights.
pub fn decode_semantic(legend: SemanticLegend, data: Vec<u32>) -> Vec<LineSpans> {
    semantic::decode_semantic(&legend.into(), &data)
        .into_iter()
        .map(Into::into)
        .collect()
}

/// Returns the contract language ID recognized for a document path.
#[frb(sync)]
pub fn lang_of(path: String) -> Option<String> {
    lang::lang_of(&path)
}

/// Expands the replacement for one complete regular-expression search match.
///
/// # Errors
///
/// Returns a search error if the pattern is invalid or cannot match the text completely.
#[frb(sync)]
pub fn expand_replacement(
    pattern: String,
    case: bool,
    matched: String,
    replacement: String,
) -> Result<String> {
    Ok(krill_editor::search::expand_replacement(
        &pattern,
        case,
        &matched,
        &replacement,
    )?)
}
