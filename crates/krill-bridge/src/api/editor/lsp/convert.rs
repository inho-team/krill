use krill_editor::lsp::{code_action, diagnostics as diagnostic_store, response, workspace_edit};
use krill_protocol::editor as wire;

use super::{
    ApplyEditRequest, Base, CallSite, CodeAction, CodeLens, Command, CompletionItem,
    CompletionList, Diagnostic, DiagnosticCounts, EditStep, HierarchyItem, Hover, InlayHint,
    Location, ParamRange, PathBase, PathSummary, PrepareRename, SemanticTokens, Signature,
    SignatureHelp, Symbol, TextEdit,
};

impl From<response::TextEdit> for TextEdit {
    fn from(value: response::TextEdit) -> Self {
        Self {
            range: value.range.into(),
            new_text: value.new_text,
        }
    }
}

impl From<response::Command> for Command {
    fn from(value: response::Command) -> Self {
        Self {
            title: value.title,
            command: value.command,
            arguments_json: value.arguments_json,
        }
    }
}

impl From<response::CompletionItem> for CompletionItem {
    fn from(value: response::CompletionItem) -> Self {
        Self {
            label: value.label,
            detail: value.detail,
            kind: value.kind,
            documentation: value.documentation,
            insert_text: value.insert_text,
            is_snippet: value.is_snippet,
            sort_text: value.sort_text,
            filter_text: value.filter_text,
            preselect: value.preselect,
            raw_json: value.raw_json,
            edit: value.edit.map(Into::into),
            additional_edits: value.additional_edits.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<response::CompletionList> for CompletionList {
    fn from(value: response::CompletionList) -> Self {
        Self {
            incomplete: value.incomplete,
            items: value.items.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<response::Hover> for Hover {
    fn from(value: response::Hover) -> Self {
        Self {
            markdown: value.markdown,
            range: value.range.map(Into::into),
        }
    }
}

impl From<response::ParamRange> for ParamRange {
    fn from(value: response::ParamRange) -> Self {
        Self {
            start: value.start,
            end: value.end,
        }
    }
}

impl From<response::Signature> for Signature {
    fn from(value: response::Signature) -> Self {
        Self {
            label: value.label,
            documentation: value.documentation,
            parameters: value.parameters.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<response::SignatureHelp> for SignatureHelp {
    fn from(value: response::SignatureHelp) -> Self {
        Self {
            signatures: value.signatures.into_iter().map(Into::into).collect(),
            active_signature: value.active_signature,
            active_parameter: value.active_parameter,
        }
    }
}

impl From<response::Location> for Location {
    fn from(value: response::Location) -> Self {
        Self {
            path: value.path,
            range: value.range.into(),
        }
    }
}

impl From<response::Symbol> for Symbol {
    fn from(value: response::Symbol) -> Self {
        Self {
            name: value.name,
            detail: value.detail,
            kind: value.kind,
            path: value.path,
            depth: value.depth,
            range: value.range.into(),
            selection_range: value.selection_range.into(),
        }
    }
}

impl From<response::InlayHint> for InlayHint {
    fn from(value: response::InlayHint) -> Self {
        Self {
            position: value.position.into(),
            label: value.label,
            kind: value.kind,
            padding_left: value.padding_left,
            padding_right: value.padding_right,
        }
    }
}

impl From<response::PrepareRename> for PrepareRename {
    fn from(value: response::PrepareRename) -> Self {
        Self {
            range: value.range.map(Into::into),
            placeholder: value.placeholder,
        }
    }
}

impl From<response::HierarchyItem> for HierarchyItem {
    fn from(value: response::HierarchyItem) -> Self {
        Self {
            name: value.name,
            kind: value.kind,
            detail: value.detail,
            path: value.path,
            raw_json: value.raw_json,
            range: value.range.into(),
            selection_range: value.selection_range.into(),
        }
    }
}

impl From<response::CallSite> for CallSite {
    fn from(value: response::CallSite) -> Self {
        Self {
            item: value.item.into(),
            ranges: value.ranges.into_iter().map(Into::into).collect(),
        }
    }
}

impl From<response::CodeLens> for CodeLens {
    fn from(value: response::CodeLens) -> Self {
        Self {
            range: value.range.into(),
            command: value.command.map(Into::into),
            raw_json: value.raw_json,
        }
    }
}

impl From<response::SemanticTokens> for SemanticTokens {
    fn from(value: response::SemanticTokens) -> Self {
        Self {
            result_id: value.result_id,
            data: value.data,
        }
    }
}

impl From<workspace_edit::ApplyEditRequest> for ApplyEditRequest {
    fn from(value: workspace_edit::ApplyEditRequest) -> Self {
        Self {
            label: value.label,
            edit_json: value.edit_json,
        }
    }
}

impl From<code_action::CodeAction> for CodeAction {
    fn from(value: code_action::CodeAction) -> Self {
        Self {
            title: value.title,
            kind: value.kind,
            preferred: value.preferred,
            disabled_reason: value.disabled_reason,
            edit_json: value.edit_json,
            needs_resolve: value.needs_resolve,
            raw_json: value.raw_json,
            command: value.command.map(Into::into),
        }
    }
}

impl From<diagnostic_store::Diagnostic> for Diagnostic {
    fn from(value: diagnostic_store::Diagnostic) -> Self {
        Self {
            range: value.range.into(),
            severity: value.severity.as_str().into(),
            message: value.message,
            source: value.source,
            code: value.code,
            tags: value.tags,
            raw_json: value.raw_json,
        }
    }
}

impl From<diagnostic_store::PathSummary> for PathSummary {
    fn from(value: diagnostic_store::PathSummary) -> Self {
        Self {
            path: value.path,
            errors: value.errors,
            warnings: value.warnings,
        }
    }
}

impl From<diagnostic_store::DiagnosticCounts> for DiagnosticCounts {
    fn from(value: diagnostic_store::DiagnosticCounts) -> Self {
        Self {
            errors: value.errors,
            warnings: value.warnings,
            information: value.information,
            hints: value.hints,
        }
    }
}

impl From<TextEdit> for response::TextEdit {
    fn from(value: TextEdit) -> Self {
        Self {
            new_text: value.new_text,
            range: value.range.into(),
        }
    }
}

impl From<PathBase> for workspace_edit::PathBase {
    fn from(value: PathBase) -> Self {
        Self {
            path: value.path,
            base: value.base.into(),
        }
    }
}

impl From<wire::Base> for Base {
    fn from(base: wire::Base) -> Self {
        match base {
            wire::Base::Version(version) => Self::Version(version),
            wire::Base::Hash(hash) => Self::Hash(hash),
        }
    }
}

impl From<Base> for wire::Base {
    fn from(base: Base) -> Self {
        match base {
            Base::Version(version) => Self::Version(version),
            Base::Hash(hash) => Self::Hash(hash),
        }
    }
}

impl From<wire::EditStep> for EditStep {
    fn from(step: wire::EditStep) -> Self {
        match step {
            wire::EditStep::Text {
                path,
                base,
                changes,
            } => Self::Text {
                path,
                base: base.into(),
                changes: changes.into_iter().map(Into::into).collect(),
            },
            wire::EditStep::Create {
                path,
                overwrite,
                ignore_if_exists,
            } => Self::Create {
                path,
                overwrite,
                ignore_if_exists,
            },
            wire::EditStep::Rename {
                from,
                to,
                overwrite,
                ignore_if_exists,
            } => Self::Rename {
                from,
                to,
                overwrite,
                ignore_if_exists,
            },
            wire::EditStep::Delete {
                path,
                recursive,
                ignore_if_not_exists,
            } => Self::Delete {
                path,
                recursive,
                ignore_if_not_exists,
            },
        }
    }
}
