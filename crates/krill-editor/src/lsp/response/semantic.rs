use std::cmp::Reverse;

use serde::Deserialize;

use crate::error::EditorError;
use crate::semantic::MAX_SEMANTIC_TOKENS;

use super::{decode, result_of};

/// Packed semantic tokens and their server result ID.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemanticTokens {
    /// Result ID to use in a future delta request.
    pub result_id: Option<String>,
    /// Packed tokens in LSP wire order.
    pub data: Vec<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenResponse {
    result_id: Option<String>,
    #[serde(flatten)]
    payload: TokenPayload,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum TokenPayload {
    Full { data: Vec<u32> },
    Delta { edits: Vec<TokenEdit> },
}

// Deltas address individual wire integers, so their slices need not contain whole tokens.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TokenEdit {
    start: usize,
    delete_count: usize,
    data: Option<Vec<u32>>,
}

/// Decodes full semantic tokens or applies a delta to the previous packed data.
///
/// # Errors
///
/// Returns a JSON error for malformed data or a language server error for an invalid delta.
pub fn parse_semantic_tokens(
    response: &str,
    previous: &[u32],
) -> Result<Option<SemanticTokens>, EditorError> {
    let result: Option<TokenResponse> = decode(&result_of(response)?)?;
    result
        .map(|response| {
            let mut data = match response.payload {
                TokenPayload::Full { data } => data,
                TokenPayload::Delta { edits } => apply_delta(edits, previous)?,
            };
            let limit = MAX_SEMANTIC_TOKENS * 5;
            let result_id = if data.len() > limit {
                data.truncate(limit);
                None
            } else {
                response.result_id
            };
            Ok(SemanticTokens { result_id, data })
        })
        .transpose()
}

fn apply_delta(mut edits: Vec<TokenEdit>, previous: &[u32]) -> Result<Vec<u32>, EditorError> {
    edits.reverse();
    edits.sort_by_key(|edit| Reverse(edit.start));
    let mut data = previous.to_vec();
    let mut limit = previous.len();
    for edit in edits {
        let end = edit
            .start
            .checked_add(edit.delete_count)
            .filter(|&end| end <= limit)
            .ok_or_else(|| EditorError::Lsp {
                code: "bad_semantic_delta",
                message: format!(
                    "edit at {} deletes {} beyond the available token range",
                    edit.start, edit.delete_count
                ),
            })?;
        drop(data.splice(edit.start..end, edit.data.into_iter().flatten()));
        limit = edit.start;
    }
    Ok(data)
}
