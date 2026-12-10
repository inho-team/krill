//! Replacement expansion for the editor's regular-expression search.

use regex::RegexBuilder;

use crate::error::EditorError;

/// Expands replacement groups after matching the complete result text.
///
/// # Errors
///
/// Returns a search error if the pattern is invalid or the text does not match completely.
pub fn expand_replacement(
    pattern: &str,
    case: bool,
    matched: &str,
    replacement: &str,
) -> Result<String, EditorError> {
    let regex = RegexBuilder::new(&format!("^(?:{pattern})$"))
        .case_insensitive(!case)
        .size_limit(1 << 20)
        .build()
        .map_err(|error| EditorError::Search {
            code: "invalid_pattern",
            message: error.to_string(),
        })?;
    let captures = regex.captures(matched).ok_or_else(|| EditorError::Search {
        code: "no_match",
        message: "the search pattern does not match the complete result text".into(),
    })?;
    let mut expanded = String::new();
    captures.expand(replacement, &mut expanded);
    Ok(expanded)
}
