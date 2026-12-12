//! LSP initialization and document synchronization payloads.

use std::path::Path;

use krill_protocol::{text::Change, uri::file_uri};
use serde_json::{Value, json};

/// Builds the initialize parameters for a workspace.
pub fn initialize_params(root: &Path, process_id: u32, init_options: Option<&Value>) -> Value {
    let path = root.to_string_lossy();
    let mut params = json!({
        "processId": process_id,
        "clientInfo": { "name": "krill", "version": env!("CARGO_PKG_VERSION") },
        "rootUri": file_uri(&path),
        "rootPath": path,
        "workspaceFolders": workspace_folders(root),
        "trace": "off",
        "capabilities": {
            "textDocument": document_capabilities(),
            "workspace": workspace_capabilities(),
            "window": {"workDoneProgress": true, "showMessage": {}, "showDocument": {"support": false}}
        }
    });
    if let Some(options) = init_options
        && let Some(params) = params.as_object_mut()
    {
        let _old = params.insert("initializationOptions".into(), options.clone());
    }
    params
}

/// Builds the workspace folders result shared by initialization and server requests.
pub fn workspace_folders(root: &Path) -> Value {
    let path = root.to_string_lossy();
    let name = root
        .file_name()
        .map_or_else(|| path.clone(), std::ffi::OsStr::to_string_lossy);
    json!([{ "uri": file_uri(&path), "name": name }])
}

fn document_capabilities() -> Value {
    let formats = ["markdown", "plaintext"];
    json!({
        "synchronization": {"dynamicRegistration": false, "didSave": true},
        "completion": {
            "dynamicRegistration": false,
            "contextSupport": true,
            "completionItem": {
                "snippetSupport": true, "insertReplaceSupport": true, "labelDetailsSupport": true,
                "documentationFormat": formats,
                "resolveSupport": {"properties": ["documentation", "detail", "additionalTextEdits"]}
            }
        },
        "hover": {"dynamicRegistration": false, "contentFormat": formats},
        "signatureHelp": {"dynamicRegistration": false, "signatureInformation": {
            "documentationFormat": formats, "parameterInformation": {"labelOffsetSupport": true}
        }},
        "definition": {"dynamicRegistration": false, "linkSupport": true},
        "typeDefinition": {"dynamicRegistration": false, "linkSupport": true},
        "implementation": {"dynamicRegistration": false, "linkSupport": true},
        "references": {"dynamicRegistration": false},
        "documentSymbol": {"dynamicRegistration": false, "hierarchicalDocumentSymbolSupport": true},
        "codeAction": {
            "dynamicRegistration": false,
            "codeActionLiteralSupport": {"codeActionKind": {"valueSet": [
                "", "quickfix", "refactor", "refactor.extract", "refactor.inline",
                "refactor.rewrite", "source", "source.organizeImports"
            ]}},
            "resolveSupport": {"properties": ["edit"]}, "dataSupport": true, "isPreferredSupport": true
        },
        "rename": {"dynamicRegistration": false, "prepareSupport": true},
        "formatting": {"dynamicRegistration": false},
        "rangeFormatting": {"dynamicRegistration": false},
        "semanticTokens": semantic_capabilities(),
        "inlayHint": {"dynamicRegistration": false, "resolveSupport": {"properties": [
            "tooltip", "textEdits", "label.tooltip", "label.location", "label.command"
        ]}},
        "codeLens": {"dynamicRegistration": false},
        "callHierarchy": {"dynamicRegistration": false},
        "typeHierarchy": {"dynamicRegistration": false},
        "publishDiagnostics": {"relatedInformation": true, "versionSupport": true, "tagSupport": {"valueSet": [1, 2]}},
        "diagnostic": {"dynamicRegistration": false, "relatedDocumentSupport": false}
    })
}

fn semantic_capabilities() -> Value {
    json!({
        "dynamicRegistration": false,
        "requests": {"full": true, "range": true},
        "tokenTypes": ["namespace", "type", "class", "enum", "interface", "struct", "typeParameter",
            "parameter", "variable", "property", "enumMember", "event", "function", "method",
            "macro", "keyword", "modifier", "comment", "string", "number", "regexp", "operator", "decorator"],
        "tokenModifiers": ["declaration", "definition", "readonly", "static", "deprecated", "abstract",
            "async", "modification", "documentation", "defaultLibrary"],
        "formats": ["relative"]
    })
}

fn workspace_capabilities() -> Value {
    json!({
        "applyEdit": true,
        "workspaceEdit": {"documentChanges": true, "resourceOperations": ["create", "rename", "delete"], "failureHandling": "abort"},
        "symbol": {"dynamicRegistration": false}, "executeCommand": {"dynamicRegistration": false},
        "configuration": true, "workspaceFolders": true,
        "semanticTokens": {"refreshSupport": true}, "inlayHint": {"refreshSupport": true},
        "codeLens": {"refreshSupport": true}, "diagnostics": {"refreshSupport": true}
    })
}

/// Text change synchronization requested by the server.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum SyncKind {
    /// Do not send changes.
    None,
    /// Send the whole document each time.
    Full,
    /// Send sequential incremental changes.
    Incremental,
}

/// Reads the server's change synchronization mode.
pub fn sync_kind(server_caps: &Value) -> SyncKind {
    let sync = server_caps.get("textDocumentSync").unwrap_or(&Value::Null);
    match sync.as_u64().or_else(|| sync.get("change")?.as_u64()) {
        Some(1) => SyncKind::Full,
        Some(2) => SyncKind::Incremental,
        _ => SyncKind::None,
    }
}

/// Builds parameters to open a document.
pub fn did_open(uri: &str, language_id: &str, version: i64, text: &str) -> Value {
    json!({"textDocument": {"uri": uri, "languageId": language_id, "version": version, "text": text}})
}

/// Builds parameters for sequential incremental edits with ranges normalized against each pre-edit document.
pub fn did_change(uri: &str, version: i64, changes: &[Change]) -> Value {
    let changes: Vec<_> = changes
        .iter()
        .map(|change| match change.range {
            Some(range) => json!({"range": range, "text": change.text}),
            None => json!({"text": change.text}),
        })
        .collect();
    json!({"textDocument": {"uri": uri, "version": version}, "contentChanges": changes})
}

/// Builds parameters to replace the whole document.
pub fn did_change_full(uri: &str, version: i64, text: &str) -> Value {
    json!({"textDocument": {"uri": uri, "version": version}, "contentChanges": [{"text": text}]})
}

/// Builds parameters to close a document.
pub fn did_close(uri: &str) -> Value {
    json!({"textDocument": {"uri": uri}})
}

/// Builds parameters for a save without accompanying text.
pub fn did_save(uri: &str) -> Value {
    json!({"textDocument": {"uri": uri}})
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use krill_protocol::text::Change;
    use serde_json::json;

    use super::{SyncKind, did_change, initialize_params, sync_kind};

    #[test]
    fn initialize_declares_used_features_statically() {
        let params = initialize_params(Path::new("/w"), 42, None);
        for pointer in [
            "/capabilities/textDocument/completion/completionItem/snippetSupport",
            "/capabilities/textDocument/rename/prepareSupport",
            "/capabilities/textDocument/diagnostic",
            "/capabilities/textDocument/typeHierarchy",
            "/capabilities/workspace/applyEdit",
            "/capabilities/workspace/configuration",
            "/capabilities/workspace/workspaceEdit/resourceOperations",
            "/capabilities/window/workDoneProgress",
        ] {
            assert!(params.pointer(pointer).is_some(), "{pointer}");
        }
        assert!(
            params
                .pointer("/capabilities/general/positionEncodings")
                .is_none()
        );
        assert!(
            params
                .pointer("/capabilities/workspace/didChangeWatchedFiles")
                .is_none()
        );
        assert_eq!(params["workspaceFolders"][0]["uri"], "file:///w");
        assert!(!params.to_string().contains("\"dynamicRegistration\":true"));
    }

    #[test]
    fn whole_document_change_omits_range() {
        let p = did_change(
            "file:///a",
            3,
            &[Change {
                range: None,
                text: "x".into(),
            }],
        );
        assert_eq!(p["contentChanges"][0], json!({"text": "x"}));
        assert_eq!(p["textDocument"]["version"], 3);
    }

    #[test]
    fn sync_kind_reads_number_and_object() {
        assert_eq!(sync_kind(&json!({"textDocumentSync": 1})), SyncKind::Full);
        assert_eq!(
            sync_kind(&json!({"textDocumentSync": {"change": 2}})),
            SyncKind::Incremental
        );
        assert_eq!(sync_kind(&json!({})), SyncKind::None);
    }
}
