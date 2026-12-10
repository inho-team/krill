//! Flutter APIs for language server requests, results, and diagnostics.

mod convert;

use std::sync::{Mutex, MutexGuard, PoisonError};

use anyhow::Result;
use flutter_rust_bridge::frb;
use krill_editor::lsp::{
    code_action, diagnostics as diagnostic_store, request, response, workspace_edit,
};

use super::{Change, Position, Range, into_changes};

/// A formatting or completion replacement.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TextEdit {
    /// Original range to replace.
    pub range: Range,
    /// Replacement text.
    pub new_text: String,
}

/// A command returned by a language server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Command {
    /// Display title.
    pub title: String,
    /// Server command identifier.
    pub command: String,
    /// Original arguments as JSON.
    pub arguments_json: String,
}

/// One candidate returned by completion.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletionItem {
    /// Display label.
    pub label: String,
    /// Optional short description.
    pub detail: Option<String>,
    /// Standard completion kind name.
    pub kind: Option<String>,
    /// Optional documentation in Markdown.
    pub documentation: Option<String>,
    /// Text to insert on acceptance.
    pub insert_text: String,
    /// Whether the text uses snippet syntax.
    pub is_snippet: bool,
    /// Optional primary replacement.
    pub edit: Option<TextEdit>,
    /// Additional replacements on acceptance.
    pub additional_edits: Vec<TextEdit>,
    /// Server sort key.
    pub sort_text: String,
    /// Text used for filtering.
    pub filter_text: String,
    /// Whether the server suggests preselection.
    pub preselect: bool,
    /// Original completion item for resolve.
    pub raw_json: String,
}

/// Sorted completion candidates.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CompletionList {
    /// Whether further typing requires a new request.
    pub incomplete: bool,
    /// Sorted candidates.
    pub items: Vec<CompletionItem>,
}

/// Documentation for a hovered position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Hover {
    /// Formatted documentation.
    pub markdown: String,
    /// Optional covered document range.
    pub range: Option<Range>,
}

/// A parameter interval within a signature label.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParamRange {
    /// Inclusive UTF-16 offset.
    pub start: u32,
    /// Exclusive UTF-16 offset.
    pub end: u32,
}

/// One callable signature.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Signature {
    /// Displayed signature.
    pub label: String,
    /// Optional parameter documentation.
    pub documentation: Option<String>,
    /// Parameter ranges within the signature.
    pub parameters: Vec<ParamRange>,
}

/// Signature choices and the current selection.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignatureHelp {
    /// Available signatures.
    pub signatures: Vec<Signature>,
    /// Active signature index.
    pub active_signature: u32,
    /// Optional active parameter index.
    pub active_parameter: Option<u32>,
}

/// A target range in a file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Location {
    /// Absolute file path.
    pub path: String,
    /// Range to navigate to.
    pub range: Range,
}

/// A flattened document or workspace symbol.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Symbol {
    /// Display name.
    pub name: String,
    /// Optional symbol detail.
    pub detail: Option<String>,
    /// Standard symbol kind name.
    pub kind: String,
    /// File path for workspace results.
    pub path: Option<String>,
    /// Complete symbol range.
    pub range: Range,
    /// Range selected on navigation.
    pub selection_range: Range,
    /// Nesting depth in the source tree.
    pub depth: u32,
}

/// A server-provided annotation at an inline position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct InlayHint {
    /// Document insertion point.
    pub position: Position,
    /// Combined hint text.
    pub label: String,
    /// Standard hint kind name.
    pub kind: Option<String>,
    /// Whether to pad the left side.
    pub padding_left: bool,
    /// Whether to pad the right side.
    pub padding_right: bool,
}

/// The server's result for checking whether rename is possible.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PrepareRename {
    /// Optional explicit rename range.
    pub range: Option<Range>,
    /// Optional current name.
    pub placeholder: Option<String>,
}

/// An item from a call or type hierarchy.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HierarchyItem {
    /// Display name.
    pub name: String,
    /// Standard symbol kind name.
    pub kind: String,
    /// Optional item detail.
    pub detail: Option<String>,
    /// Absolute file path.
    pub path: String,
    /// Complete item range.
    pub range: Range,
    /// Range selected on navigation.
    pub selection_range: Range,
    /// Original item for follow-up requests.
    pub raw_json: String,
}

/// A hierarchy endpoint and its call ranges.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CallSite {
    /// Caller or callee item.
    pub item: HierarchyItem,
    /// Call ranges reported by the server.
    pub ranges: Vec<Range>,
}

/// A code lens with an optional resolved command.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeLens {
    /// Range to which the lens applies.
    pub range: Range,
    /// Command when provided.
    pub command: Option<Command>,
    /// Original item for resolve.
    pub raw_json: String,
}

/// Packed semantic tokens and their result ID.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SemanticTokens {
    /// Optional ID for a later delta request.
    pub result_id: Option<String>,
    /// Packed token integers.
    pub data: Vec<u32>,
}

/// A server-initiated edit request for user review.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyEditRequest {
    /// Optional display label.
    pub label: Option<String>,
    /// Original workspace edit JSON.
    pub edit_json: String,
}

/// An action supplied by a language server.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CodeAction {
    /// Display title.
    pub title: String,
    /// Optional server action category.
    pub kind: Option<String>,
    /// Whether the server prefers this action.
    pub preferred: bool,
    /// Optional reason why the action is disabled.
    pub disabled_reason: Option<String>,
    /// Original workspace edit when included.
    pub edit_json: Option<String>,
    /// Command to invoke after the edit.
    pub command: Option<Command>,
    /// Whether the action needs a resolve request.
    pub needs_resolve: bool,
    /// Original action or command JSON.
    pub raw_json: String,
}

/// A problem displayed at a document position.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Diagnostic {
    /// Current document range.
    pub range: Range,
    /// Display severity.
    pub severity: String,
    /// Problem description.
    pub message: String,
    /// Optional server-provided source.
    pub source: Option<String>,
    /// Optional diagnostic code.
    pub code: Option<String>,
    /// Recognized diagnostic tags.
    pub tags: Vec<String>,
    /// Bounded server payload for code action requests, with the original range.
    pub raw_json: String,
}

/// Error and warning counts for a path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PathSummary {
    /// Absolute file path.
    pub path: String,
    /// Error count.
    pub errors: u32,
    /// Warning count.
    pub warnings: u32,
}

/// Global diagnostic counts by severity.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiagnosticCounts {
    /// Error count.
    pub errors: u32,
    /// Warning count.
    pub warnings: u32,
    /// Informational item count.
    pub information: u32,
    /// Hint count.
    pub hints: u32,
}

/// Builds language server parameters for a document position.
#[frb(sync)]
pub fn position_params(path: String, position: Position) -> String {
    request::position_params(&path, position.into())
}

/// Builds language server parameters for completion.
#[frb(sync)]
pub fn completion_params(path: String, position: Position, trigger: Option<String>) -> String {
    request::completion_params(&path, position.into(), trigger.as_deref())
}

/// Builds language server parameters for reference lookup.
#[frb(sync)]
pub fn references_params(path: String, position: Position, include_declaration: bool) -> String {
    request::references_params(&path, position.into(), include_declaration)
}

/// Builds language server parameters for rename.
#[frb(sync)]
pub fn rename_params(path: String, position: Position, new_name: String) -> String {
    request::rename_params(&path, position.into(), &new_name)
}

/// Builds language server parameters for code actions.
///
/// # Errors
///
/// Returns a JSON error if an embedded argument cannot be decoded.
#[frb(sync)]
pub fn code_action_params(
    path: String,
    range: Range,
    diagnostics: Vec<Diagnostic>,
    only: Vec<String>,
) -> Result<String> {
    Ok(request::code_action_params(
        &path,
        range.into(),
        diagnostics
            .iter()
            .map(|item| (item.range.into(), item.raw_json.as_str())),
        &only,
    )?)
}

/// Builds language server parameters for command execution.
///
/// # Errors
///
/// Returns a JSON error if an embedded argument cannot be decoded.
#[frb(sync)]
pub fn execute_command_params(command: String, arguments_json: String) -> Result<String> {
    Ok(request::execute_command_params(&command, &arguments_json)?)
}

/// Builds language server parameters for a whole-document request.
#[frb(sync)]
pub fn document_params(path: String) -> String {
    request::document_params(&path)
}

/// Builds language server parameters for a semantic token delta.
#[frb(sync)]
pub fn semantic_tokens_delta_params(path: String, previous_result_id: String) -> String {
    request::semantic_tokens_delta_params(&path, &previous_result_id)
}

/// Builds language server parameters for a document range.
#[frb(sync)]
pub fn range_params(path: String, range: Range) -> String {
    request::range_params(&path, range.into())
}

/// Builds language server parameters for workspace symbol search.
#[frb(sync)]
pub fn workspace_symbol_params(query: String) -> String {
    request::workspace_symbol_params(&query)
}

/// Builds language server parameters for whole-document formatting.
#[frb(sync)]
pub fn formatting_params(path: String, tab_size: u32, insert_spaces: bool) -> String {
    request::formatting_params(&path, tab_size, insert_spaces)
}

/// Builds language server parameters for range formatting.
#[frb(sync)]
pub fn range_formatting_params(
    path: String,
    range: Range,
    tab_size: u32,
    insert_spaces: bool,
) -> String {
    request::range_formatting_params(&path, range.into(), tab_size, insert_spaces)
}

/// Builds language server parameters for a hierarchy follow-up.
///
/// # Errors
///
/// Returns a JSON error if an embedded argument cannot be decoded.
#[frb(sync)]
pub fn hierarchy_item_params(item_json: String) -> Result<String> {
    Ok(request::hierarchy_item_params(&item_json)?)
}

/// Builds language server parameters for pull diagnostics.
#[frb(sync)]
pub fn document_diagnostic_params(path: String, previous_result_id: Option<String>) -> String {
    request::document_diagnostic_params(&path, previous_result_id.as_deref())
}
/// Decodes completion candidates.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_completion(response: String) -> Result<CompletionList> {
    Ok(response::parse_completion(&response)?.into())
}

/// Decodes a resolved completion candidate.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_completion_item(response: String) -> Result<CompletionItem> {
    Ok(response::parse_completion_item(&response)?.into())
}

/// Decodes hover documentation.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_hover(response: String) -> Result<Option<Hover>> {
    Ok(response::parse_hover(&response)?.map(Into::into))
}

/// Decodes signature help.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_signature_help(response: String) -> Result<Option<SignatureHelp>> {
    Ok(response::parse_signature_help(&response)?.map(Into::into))
}

/// Decodes file locations.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_locations(response: String) -> Result<Vec<Location>> {
    Ok(response::parse_locations(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes document or workspace symbols.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_symbols(response: String) -> Result<Vec<Symbol>> {
    Ok(response::parse_symbols(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes inlay hints.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_inlay_hints(response: String) -> Result<Vec<InlayHint>> {
    Ok(response::parse_inlay_hints(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes rename preparation.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_prepare_rename(response: String) -> Result<Option<PrepareRename>> {
    Ok(response::parse_prepare_rename(&response)?.map(Into::into))
}

/// Decodes text replacements.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_text_edits(response: String) -> Result<Vec<TextEdit>> {
    Ok(response::parse_text_edits(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes call or type hierarchy items.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_hierarchy_items(response: String) -> Result<Vec<HierarchyItem>> {
    Ok(response::parse_hierarchy_items(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes incoming or outgoing calls.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_calls(response: String, incoming: bool) -> Result<Vec<CallSite>> {
    Ok(response::parse_calls(&response, incoming)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes code lenses.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_code_lenses(response: String) -> Result<Vec<CodeLens>> {
    Ok(response::parse_code_lenses(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes a resolved code lens.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_code_lens(response: String) -> Result<CodeLens> {
    Ok(response::parse_code_lens(&response)?.into())
}

/// Decodes full or delta semantic tokens.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_semantic_tokens(
    response: String,
    previous: Vec<u32>,
) -> Result<Option<SemanticTokens>> {
    Ok(response::parse_semantic_tokens(&response, &previous)?.map(Into::into))
}

/// Decodes original rename edit JSON.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_rename(response: String) -> Result<Option<String>> {
    Ok(workspace_edit::parse_rename(&response)?)
}

/// Decodes a server-initiated edit request.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_apply_edit_request(params_json: String) -> Result<ApplyEditRequest> {
    Ok(workspace_edit::parse_apply_edit_request(&params_json)?.into())
}

/// Decodes code actions.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_code_actions(response: String) -> Result<Vec<CodeAction>> {
    Ok(code_action::parse_code_actions(&response)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Decodes a resolved code action.
///
/// # Errors
///
/// Returns an error when the response cannot be decoded.
pub fn parse_code_action(response: String) -> Result<CodeAction> {
    Ok(code_action::parse_code_action(&response)?.into())
}

/// The required starting version or hash of a document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Base {
    /// Expected open document version.
    Version(i64),
    /// Expected hash of saved file contents.
    Hash(String),
}

/// A path and the expected state of its document.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PathBase {
    /// Absolute document path.
    pub path: String,
    /// Version or hash expected by the caller.
    pub base: Base,
}

/// One operation in a workspace edit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EditStep {
    /// Replaces text in an existing document.
    Text {
        /// Absolute document path.
        path: String,
        /// Expected version or hash before the change.
        base: Base,
        /// Document changes in application order.
        changes: Vec<Change>,
    },
    /// Creates an empty file.
    Create {
        /// Absolute destination path.
        path: String,
        /// Whether an existing destination can be overwritten.
        overwrite: bool,
        /// Whether to ignore an existing destination.
        ignore_if_exists: bool,
    },
    /// Renames a file or directory.
    Rename {
        /// Absolute source path.
        from: String,
        /// Absolute destination path.
        to: String,
        /// Whether an existing destination can be overwritten.
        overwrite: bool,
        /// Whether to ignore an existing destination.
        ignore_if_exists: bool,
    },
    /// Removes a file or directory.
    Delete {
        /// Absolute file or directory path.
        path: String,
        /// Whether to remove directory descendants.
        recursive: bool,
        /// Whether to ignore a missing path.
        ignore_if_not_exists: bool,
    },
}

/// Lists file paths for which a workspace edit requires a base.
///
/// # Errors
///
/// Returns an error for unsupported paths or malformed edits.
pub fn workspace_edit_needs_base(edit_json: String) -> Result<Vec<String>> {
    Ok(workspace_edit::workspace_edit_needs_base(&edit_json)?)
}

/// Converts a workspace edit and its bases into ordered edit operations.
///
/// # Errors
///
/// Returns an error if any edit or required base is invalid.
pub fn workspace_edit_to_steps(edit_json: String, bases: Vec<PathBase>) -> Result<Vec<EditStep>> {
    let bases: Vec<_> = bases.into_iter().map(Into::into).collect();
    Ok(workspace_edit::workspace_edit_to_steps(&edit_json, &bases)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// Orders original-coordinate edits for sequential application.
///
/// # Errors
///
/// Returns an error for intersecting or inverted replacements.
pub fn text_edits_to_changes(edits: Vec<TextEdit>) -> Result<Vec<Change>> {
    let edits: Vec<_> = edits.into_iter().map(Into::into).collect();
    Ok(workspace_edit::text_edits_to_changes(&edits)?
        .into_iter()
        .map(Into::into)
        .collect())
}

/// An opaque diagnostic store shared by editor callers.
#[derive(Default)]
#[frb(opaque)]
pub struct Diagnostics(Mutex<diagnostic_store::Diagnostics>);

impl Diagnostics {
    /// Creates an empty diagnostic store.
    #[frb(sync)]
    pub fn new() -> Self {
        Self::default()
    }

    /// Applies published diagnostics and returns the accepted file path.
    ///
    /// # Errors
    ///
    /// Returns a JSON error for malformed notification parameters.
    #[frb(sync)]
    pub fn apply_publish(&self, params_json: String) -> Result<Option<String>> {
        Ok(self.store().apply_publish(&params_json)?)
    }

    /// Updates a file from a pull result.
    ///
    /// # Errors
    ///
    /// Returns a JSON error for a malformed response.
    #[frb(sync)]
    pub fn apply_pull(&self, path: String, response: String) -> Result<bool> {
        Ok(self.store().apply_pull(&path, &response)?)
    }

    /// Returns the stored pull result ID for a path.
    #[frb(sync)]
    pub fn result_id(&self, path: String) -> Option<String> {
        self.store().result_id(&path)
    }

    /// Lists the retained diagnostics for a path.
    #[frb(sync)]
    pub fn for_path(&self, path: String) -> Vec<Diagnostic> {
        self.store()
            .for_path(&path)
            .into_iter()
            .map(Into::into)
            .collect()
    }

    /// Counts diagnostics across all stored paths.
    #[frb(sync)]
    pub fn counts(&self) -> DiagnosticCounts {
        self.store().counts().into()
    }

    /// Returns error and warning counts in path order.
    #[frb(sync)]
    pub fn summary(&self) -> Vec<PathSummary> {
        self.store().summary().into_iter().map(Into::into).collect()
    }

    /// Moves diagnostics through an edit batch and removes intersecting entries.
    #[frb(sync)]
    pub fn shift(&self, path: String, changes: Vec<Change>) {
        self.store().shift(&path, &into_changes(changes));
    }

    /// Drops a file's diagnostics and result metadata.
    #[frb(sync)]
    pub fn remove(&self, path: String) {
        self.store().remove(&path);
    }

    /// Removes all diagnostics and result metadata.
    #[frb(sync)]
    pub fn clear(&self) {
        self.store().clear();
    }

    fn store(&self) -> MutexGuard<'_, diagnostic_store::Diagnostics> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }
}
