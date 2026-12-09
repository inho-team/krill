//! Incremental syntax highlighting for a document viewport.

mod doc;
pub mod kind;
mod lines;
mod paint;

use std::sync::atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering};
use std::sync::{Mutex, PoisonError};

use crate::error::EditorError;
use crate::lang::{Grammar, grammar_for, grammar_for_path};
use crate::text::Change;

use self::doc::Document;
use self::kind::Kind;
pub(crate) use self::lines::normalize_cr;
use self::paint::{Rendered, Syntax};

/// Maximum source bytes eligible for highlighting.
pub const MAX_HIGHLIGHT_BYTES: usize = 5 * 1024 * 1024;
/// Maximum source lines eligible for highlighting.
pub const MAX_HIGHLIGHT_LINES: u32 = 50_000;
/// Maximum number of lines returned per viewport request.
pub const MAX_SPAN_LINES: u32 = 1_000;

/// A half-open highlighted interval on a single line.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Span {
    /// Inclusive UTF-16 column.
    pub start: u32,
    /// Exclusive UTF-16 column.
    pub end: u32,
    /// Theme-independent classification.
    pub kind: Kind,
}

/// A document line with its nonoverlapping highlights.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LineSpans {
    /// Zero-based document line.
    pub line: u32,
    /// Highlights in ascending column order.
    pub spans: Vec<Span>,
}

/// The versioned answer to a single viewport request.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Spans {
    /// Caller-provided ordering sequence.
    pub seq: u64,
    /// Version of the document used for this answer.
    pub version: i64,
    /// Viewport lines, empty for a superseded or out-of-range request.
    pub lines: Vec<LineSpans>,
}

/// A document whose syntax tree is updated when a viewport is requested.
pub struct Highlighter {
    grammar: Grammar,
    doc: Mutex<Document>,
    rendered: Mutex<Rendered>,
    latest_seq: AtomicU64,
    rendered_version: AtomicI64,
    grammar_failed: AtomicBool,
}

impl Highlighter {
    /// Creates a version-zero document without parsing it.
    ///
    /// # Errors
    ///
    /// Returns [`EditorError::UnknownLang`] for an unsupported language ID.
    pub fn new(lang: &str, text: String) -> Result<Self, EditorError> {
        let grammar =
            grammar_for(lang, None).ok_or_else(|| EditorError::UnknownLang(lang.into()))?;
        Ok(Self::with_grammar(grammar, text))
    }

    /// Creates a highlighter if the path has a recognized grammar.
    pub fn for_path(path: &str, text: String) -> Option<Self> {
        Some(Self::with_grammar(grammar_for_path(path)?, text))
    }

    fn with_grammar(grammar: Grammar, text: String) -> Self {
        let doc = Document::new(text);
        let syntax = (!doc.is_plain()).then(|| Syntax::new(grammar));
        let grammar_failed = syntax.as_ref().is_some_and(Option::is_none);
        Self {
            grammar,
            doc: Mutex::new(doc),
            rendered: Mutex::new(Rendered::new(syntax.flatten())),
            latest_seq: AtomicU64::new(0),
            rendered_version: AtomicI64::new(0),
            grammar_failed: AtomicBool::new(grammar_failed),
        }
    }

    /// Queues edits for a newer version without parsing under the document lock.
    ///
    /// A stale version or invalid range requires a full replacement to resynchronize.
    pub fn edit(&self, changes: &[Change], new_version: i64) {
        self.doc
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .edit(changes, new_version);
    }

    /// Returns syntax spans for an inclusive viewport on the latest available version.
    pub fn spans(&self, seq: u64, first_line: u32, last_line: u32) -> Spans {
        if self.latest_seq.fetch_max(seq, Ordering::AcqRel) > seq {
            return self.empty(seq);
        }
        let mut rendered = self.rendered.lock().unwrap_or_else(PoisonError::into_inner);
        if self.latest_seq.load(Ordering::Acquire) > seq {
            return self.empty(seq);
        }
        let update = {
            let mut doc = self.doc.lock().unwrap_or_else(PoisonError::into_inner);
            if doc.is_disposed() {
                return self.empty(seq);
            }
            doc.take_update(rendered.version())
        };
        if let Some(update) = update {
            rendered.update(update, self.grammar, &self.grammar_failed);
            self.rendered_version
                .store(rendered.version().unwrap_or_default(), Ordering::Release);
        }
        let lines = rendered.spans(first_line, last_line);
        Spans {
            seq,
            version: self.rendered_version.load(Ordering::Acquire),
            lines,
        }
    }

    fn empty(&self, seq: u64) -> Spans {
        Spans {
            seq,
            version: self.rendered_version.load(Ordering::Acquire),
            lines: Vec::new(),
        }
    }

    /// Releases the document, tree, and query ownership immediately.
    pub fn dispose(&self) {
        self.doc
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .dispose();
        *self.rendered.lock().unwrap_or_else(PoisonError::into_inner) = Rendered::new(None);
    }

    /// Returns whether the document currently uses plain text rendering.
    pub fn is_plain(&self) -> bool {
        self.grammar_failed.load(Ordering::Acquire)
            || self
                .doc
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .is_plain()
    }
}
