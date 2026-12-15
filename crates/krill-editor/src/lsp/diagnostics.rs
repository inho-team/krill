//! Bounded diagnostics shared by editor frontends.

use std::collections::BTreeMap;

use lsp_types::{DiagnosticSeverity, DiagnosticTag, NumberOrString};
use serde::Deserialize;
use serde_json::Value;

use crate::error::EditorError;
use crate::text::{Change, Range};

use super::response::{decode, local_path, range, result_of};

mod payload;
mod shift;

#[cfg(test)]
mod tests;

/// Maximum diagnostics retained for one file.
pub const MAX_DIAGNOSTICS_PER_FILE: usize = 1_000;
/// Maximum files whose diagnostics or pull result ID are retained.
pub const MAX_DIAGNOSTIC_FILES: usize = 2_000;
/// Maximum diagnostics retained across all files.
pub const MAX_DIAGNOSTICS_TOTAL: usize = 20_000;

/// The severity of a language server diagnostic.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub enum Severity {
    /// An error or a diagnostic with no severity supplied.
    Error,
    /// A warning.
    Warning,
    /// Informational feedback.
    Information,
    /// A hint.
    Hint,
}

impl Severity {
    /// Returns the severity name used by editor consumers.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Error => "error",
            Self::Warning => "warning",
            Self::Information => "information",
            Self::Hint => "hint",
        }
    }
}

/// A diagnostic and its preserved code action request data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diagnostic {
    /// Active range in the document.
    pub range: Range,
    /// Severity used for display and retention.
    pub severity: Severity,
    /// Description of the diagnostic.
    pub message: String,
    /// Server-provided source name.
    pub source: Option<String>,
    /// Server-specific diagnostic code.
    pub code: Option<String>,
    /// Recognized diagnostic tags.
    pub tags: Vec<String>,
    /// Bounded server payload with the original range, for code action requests.
    pub raw_json: String,
}

/// Error and warning counts for a diagnosed path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PathSummary {
    /// Absolute file path.
    pub path: String,
    /// Number of errors.
    pub errors: u32,
    /// Number of warnings.
    pub warnings: u32,
}

/// Counts of diagnostics by severity.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct DiagnosticCounts {
    /// Number of errors.
    pub errors: u32,
    /// Number of warnings.
    pub warnings: u32,
    /// Number of informational items.
    pub information: u32,
    /// Number of hints.
    pub hints: u32,
}

/// A bounded per-file store for published and pulled diagnostics.
#[derive(Default)]
pub struct Diagnostics {
    files: BTreeMap<String, File>,
    item_count: usize,
    sequence: u64,
}

struct File {
    items: Vec<Diagnostic>,
    counts: DiagnosticCounts,
    version: Option<i64>,
    result_id: Option<String>,
    updated: u64,
}

#[derive(Deserialize)]
struct Publish {
    uri: String,
    version: Option<i64>,
    diagnostics: Vec<Value>,
}

#[derive(Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "lowercase",
    rename_all_fields = "camelCase"
)]
enum Pull {
    Full {
        result_id: Option<String>,
        items: Vec<Value>,
    },
    Unchanged,
}

impl Diagnostics {
    /// Creates an empty diagnostic store.
    pub fn new() -> Self {
        Self::default()
    }

    /// Replaces published diagnostics and returns the accepted path.
    ///
    /// # Errors
    ///
    /// Returns a JSON error when the notification has the wrong shape.
    pub fn apply_publish(&mut self, params_json: &str) -> Result<Option<String>, EditorError> {
        let publish: Publish = serde_json::from_str(params_json)
            .map_err(|error| EditorError::Json(error.to_string()))?;
        let Some(path) = local_path(&publish.uri) else {
            return Ok(None);
        };
        let previous = self.files.get(&path).and_then(|file| file.version);
        if publish
            .version
            .zip(previous)
            .is_some_and(|(version, previous)| version < previous)
        {
            return Ok(None);
        }
        let diagnostics = diagnostic_list(&publish.diagnostics)?;
        self.replace(&path, diagnostics, publish.version.or(previous), None);
        Ok(Some(path))
    }

    /// Replaces diagnostics from a full pull result or keeps an unchanged result.
    ///
    /// # Errors
    ///
    /// Returns a JSON error when the response has the wrong shape.
    pub fn apply_pull(&mut self, path: &str, response: &str) -> Result<bool, EditorError> {
        let result: Pull = decode(&result_of(response)?)?;
        let Pull::Full { result_id, items } = result else {
            return Ok(false);
        };
        let items = diagnostic_list(&items)?;
        let previous = self.files.get(path).and_then(|file| file.version);
        self.replace(path, items, previous, result_id);
        Ok(true)
    }

    /// Returns the latest pull result ID for a path.
    pub fn result_id(&self, path: &str) -> Option<String> {
        self.files.get(path)?.result_id.clone()
    }

    /// Returns diagnostics in location and severity order.
    pub fn for_path(&self, path: &str) -> Vec<Diagnostic> {
        self.files
            .get(path)
            .map_or_else(Vec::new, |file| file.items.clone())
    }

    /// Counts the retained diagnostics across all files.
    pub fn counts(&self) -> DiagnosticCounts {
        self.files
            .values()
            .fold(DiagnosticCounts::default(), |mut total, file| {
                total.errors += file.counts.errors;
                total.warnings += file.counts.warnings;
                total.information += file.counts.information;
                total.hints += file.counts.hints;
                total
            })
    }

    /// Returns error and warning counts ordered by diagnosed path.
    pub fn summary(&self) -> Vec<PathSummary> {
        self.files
            .iter()
            .filter(|(_, file)| !file.items.is_empty())
            .map(|(path, file)| PathSummary {
                path: path.clone(),
                errors: file.counts.errors,
                warnings: file.counts.warnings,
            })
            .collect()
    }

    /// Shifts diagnostics through a sequential edit batch and drops intersecting ranges.
    pub fn shift(&mut self, path: &str, changes: &[Change]) {
        if changes.iter().any(|change| change.range.is_none()) {
            self.remove(path);
            return;
        }
        let Some(file) = self.files.get_mut(path) else {
            return;
        };
        let previous_count = file.items.len();
        shift_items(&mut file.items, changes);
        file.counts = tally(&file.items);
        self.item_count -= previous_count - file.items.len();
        if file.items.is_empty() && file.result_id.is_none() {
            self.remove(path);
        }
    }

    /// Removes diagnostics and pull metadata for a closed or invalidated path.
    pub fn remove(&mut self, path: &str) {
        if let Some(file) = self.files.remove(path) {
            self.item_count -= file.items.len();
        }
    }

    /// Removes all stored diagnostics and pull metadata.
    pub fn clear(&mut self) {
        self.files.clear();
        self.item_count = 0;
        self.sequence = 0;
    }

    fn replace(
        &mut self,
        path: &str,
        items: Vec<Diagnostic>,
        version: Option<i64>,
        result_id: Option<String>,
    ) {
        if items.is_empty() && result_id.is_none() {
            self.remove(path);
            return;
        }
        self.sequence = self.sequence.saturating_add(1);
        let file = File {
            counts: tally(&items),
            items,
            version,
            result_id,
            updated: self.sequence,
        };
        self.item_count += file.items.len();
        if let Some(previous) = self.files.insert(path.into(), file) {
            self.item_count -= previous.items.len();
        }
        while self.files.len() > MAX_DIAGNOSTIC_FILES || self.item_count > MAX_DIAGNOSTICS_TOTAL {
            let over_file_cap = self.files.len() > MAX_DIAGNOSTIC_FILES;
            let Some(oldest) = self
                .files
                .iter()
                .filter(|(_, file)| over_file_cap || !file.items.is_empty())
                .min_by_key(|(_, file)| file.updated)
                .map(|(path, _)| path.clone())
            else {
                break;
            };
            self.remove(&oldest);
        }
    }
}

/// Shifts one file's diagnostics through a sequential edit batch, as [`Diagnostics::shift`] does.
///
/// Diagnostics an edit touches are dropped and those after it move with the text.
/// A change of the whole text clears the list; a batch with an inverted range
/// leaves it alone.
pub fn shift_items(items: &mut Vec<Diagnostic>, changes: &[Change]) {
    if changes.iter().any(|change| change.range.is_none()) {
        items.clear();
        return;
    }
    if changes
        .iter()
        .any(|change| change.range.is_some_and(|range| range.start > range.end))
    {
        return;
    }
    for change in changes {
        if let Some(range) = change.range {
            shift::apply(items, range, &change.text);
        }
    }
}

fn tally(items: &[Diagnostic]) -> DiagnosticCounts {
    let mut counts = DiagnosticCounts::default();
    for item in items {
        match item.severity {
            Severity::Error => counts.errors += 1,
            Severity::Warning => counts.warnings += 1,
            Severity::Information => counts.information += 1,
            Severity::Hint => counts.hints += 1,
        }
    }
    counts
}

fn diagnostic_list(items: &[Value]) -> Result<Vec<Diagnostic>, EditorError> {
    let mut items = items
        .iter()
        .map(diagnostic)
        .collect::<Result<Vec<_>, _>>()?;
    if items.len() > MAX_DIAGNOSTICS_PER_FILE {
        items.sort_by_key(|item| (item.severity, item.range.start));
        items.truncate(MAX_DIAGNOSTICS_PER_FILE);
    }
    items.sort_by_key(|item| (item.range.start, item.severity));
    Ok(items)
}

fn diagnostic(raw: &Value) -> Result<Diagnostic, EditorError> {
    let item: lsp_types::Diagnostic = decode(raw)?;
    let severity = match item.severity {
        Some(DiagnosticSeverity::WARNING) => Severity::Warning,
        Some(DiagnosticSeverity::INFORMATION) => Severity::Information,
        Some(DiagnosticSeverity::HINT) => Severity::Hint,
        _ => Severity::Error,
    };
    let tags = item
        .tags
        .into_iter()
        .flatten()
        .filter_map(|tag| match tag {
            DiagnosticTag::UNNECESSARY => Some("unnecessary".into()),
            DiagnosticTag::DEPRECATED => Some("deprecated".into()),
            _ => None,
        })
        .collect();
    let code = item.code.map(|code| match code {
        NumberOrString::Number(number) => number.to_string(),
        NumberOrString::String(text) => payload::cap_text(text),
    });
    let range = range(item.range);
    let message = payload::cap_text(item.message);
    let raw_json = payload::raw_json(raw, range, &message);
    Ok(Diagnostic {
        range,
        severity,
        message,
        source: item.source.map(payload::cap_text),
        code,
        tags,
        raw_json,
    })
}
