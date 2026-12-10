//! Editor language identifiers shared by LSP clients and the daemon.

use std::str::FromStr;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::editor::EditKey;

use crate::uri::has_drive;

/// Keys shared by the shell snapshot writer and reader.
pub const ENV_KEYS: &[&str] = &[
    "PATH",
    "HOME",
    "USER",
    "SHELL",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "TMPDIR",
    "JAVA_HOME",
    "GOPATH",
    "GOROOT",
    "GOFLAGS",
    "CARGO_HOME",
    "RUSTUP_HOME",
    "RUSTUP_TOOLCHAIN",
    "DOTNET_ROOT",
    "NVM_DIR",
    "VOLTA_HOME",
    "PYENV_ROOT",
    "VIRTUAL_ENV",
    "CONDA_PREFIX",
    "FLUTTER_ROOT",
    "PUB_CACHE",
    "ANDROID_HOME",
    "ANDROID_SDK_ROOT",
    "XDG_CONFIG_HOME",
    "XDG_CACHE_HOME",
    "XDG_DATA_HOME",
];

/// Forwards a request to a language server.
pub const LSP_REQUEST: &str = "lsp.request";
/// Cancels a forwarded request.
pub const LSP_CANCEL: &str = "lsp.cancel";
/// Forwards a notification to a language server.
pub const LSP_NOTIFY: &str = "lsp.notify";
/// Answers a request from a language server.
pub const LSP_REPLY: &str = "lsp.reply";
/// Lists language server status.
pub const LSP_STATUS: &str = "lsp.status";
/// Stops a language server.
pub const LSP_STOP: &str = "lsp.stop";

/// Identifies an open document or an active language workspace.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(untagged)]
pub enum LspTarget {
    /// Address the server for an open document.
    Path {
        /// Absolute document path.
        path: String,
    },
    /// Address a server by language and workspace root.
    Workspace {
        /// Editor language ID.
        lang: String,
        /// Absolute workspace root.
        root: String,
    },
}

/// Forwards an LSP request and assigns a connection-local cancellation ID.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspRequestParams {
    /// Connection-local request ID.
    pub request_id: String,
    /// Open document or workspace to address.
    pub target: LspTarget,
    /// LSP method name.
    pub method: String,
    /// Original LSP request parameters.
    pub params: Value,
}

/// Contains the original result of a forwarded LSP request.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspRequestResult {
    /// Result returned by the language server.
    pub result: Value,
}

/// Cancels a pending request on the calling connection.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspCancelParams {
    /// Connection-local request ID to cancel.
    pub request_id: String,
}

/// Forwards an LSP notification.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspNotifyParams {
    /// Open document or workspace to address.
    pub target: LspTarget,
    /// LSP notification name.
    pub method: String,
    /// Original LSP notification parameters.
    pub params: Value,
}

/// Answers a server request previously delivered as an event.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspReplyParams {
    /// Reply token from the event.
    pub token: String,
    /// Successful result, when supplied.
    pub result: Option<Value>,
    /// LSP error, when the request failed.
    pub error: Option<LspReplyError>,
}

/// Carries an error to the language server.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspReplyError {
    /// JSON-RPC error code.
    pub code: i64,
    /// JSON-RPC error message.
    pub message: String,
}

/// Stops a language server for a workspace.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspStopParams {
    /// Connection-local idempotency key.
    pub key: EditKey,
    /// Editor language ID.
    pub lang: String,
    /// Absolute workspace root.
    pub root: String,
}

/// Lists the tracked language servers.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspStatusResult {
    /// Current server status entries.
    pub servers: Vec<LspServer>,
}

/// Describes one language server and its workspace.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
pub struct LspServer {
    /// Server language ID.
    pub lang: String,
    /// Absolute workspace root.
    pub root: String,
    /// Display name of the executable.
    pub server: String,
    /// Process ID, when a process exists.
    pub pid: Option<u32>,
    /// Measured memory footprint of the server and its subprocesses.
    pub footprint_bytes: u64,
    /// Current lifecycle state.
    pub state: LspState,
    /// Most recent use in Unix milliseconds.
    pub last_used: i64,
    /// Initialize capabilities, available while running.
    pub capabilities: Option<Value>,
}

/// Lifecycle of a language server.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LspState {
    /// Waiting for initialization.
    Starting,
    /// Ready to handle requests.
    Running,
    /// Waiting to restart after an exit.
    Restarting,
    /// Restart attempts are exhausted.
    Failed,
    /// Shutting down.
    Stopping,
}

/// Language supported by the editor.
#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, Ord, PartialEq, PartialOrd, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Lang {
    /// Rust.
    Rust,
    /// TypeScript, including TSX.
    Typescript,
    /// JavaScript, including JSX.
    Javascript,
    /// Dart.
    Dart,
    /// Java.
    Java,
    /// Kotlin.
    Kotlin,
    /// C#.
    Csharp,
    /// C, including headers.
    C,
    /// Python.
    Python,
    /// Go.
    Go,
}

impl Lang {
    /// All supported languages in declaration order.
    pub const ALL: [Self; 10] = [
        Self::Rust,
        Self::Typescript,
        Self::Javascript,
        Self::Dart,
        Self::Java,
        Self::Kotlin,
        Self::Csharp,
        Self::C,
        Self::Python,
        Self::Go,
    ];

    /// Returns the stable lowercase editor language identifier.
    pub fn id(self) -> &'static str {
        match self {
            Self::Rust => "rust",
            Self::Typescript => "typescript",
            Self::Javascript => "javascript",
            Self::Dart => "dart",
            Self::Java => "java",
            Self::Kotlin => "kotlin",
            Self::Csharp => "csharp",
            Self::C => "c",
            Self::Python => "python",
            Self::Go => "go",
        }
    }

    /// Returns the language used as the server instance key.
    #[must_use]
    pub fn server_lang(self) -> Self {
        match self {
            Self::Javascript => Self::Typescript,
            other => other,
        }
    }

    /// Returns the LSP language identifier for a path, distinguishing TSX and JSX.
    pub fn language_id(path: &str) -> Option<&'static str> {
        let extension = extension(path)?;
        match extension.as_str() {
            "tsx" => Some("typescriptreact"),
            "jsx" => Some("javascriptreact"),
            other => lang_from_extension(other).map(Self::id),
        }
    }
}

impl FromStr for Lang {
    type Err = ();

    fn from_str(id: &str) -> Result<Self, Self::Err> {
        Self::ALL.into_iter().find(|lang| lang.id() == id).ok_or(())
    }
}

/// Detects an editor language by a case-insensitive file extension.
pub fn lang_of(path: &str) -> Option<Lang> {
    lang_from_extension(&extension(path)?)
}

/// Returns the language used as the server instance key.
pub fn server_lang(lang: Lang) -> Lang {
    lang.server_lang()
}

/// Returns the LSP language identifier for a path, distinguishing TSX and JSX.
pub fn language_id(path: &str) -> Option<&'static str> {
    Lang::language_id(path)
}

fn extension(path: &str) -> Option<String> {
    let windows = has_drive(path.as_bytes());
    let name = path
        .rsplit(|ch| ch == '/' || (windows && ch == '\\'))
        .next()?;
    let (stem, extension) = name.rsplit_once('.')?;
    (!stem.is_empty()).then(|| extension.to_ascii_lowercase())
}

fn lang_from_extension(extension: &str) -> Option<Lang> {
    match extension {
        "rs" => Some(Lang::Rust),
        "ts" | "mts" | "cts" | "tsx" => Some(Lang::Typescript),
        "js" | "mjs" | "cjs" | "jsx" => Some(Lang::Javascript),
        "dart" => Some(Lang::Dart),
        "java" => Some(Lang::Java),
        "kt" | "kts" => Some(Lang::Kotlin),
        "cs" => Some(Lang::Csharp),
        "c" | "h" => Some(Lang::C),
        "py" | "pyi" => Some(Lang::Python),
        "go" => Some(Lang::Go),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::{Lang, lang_of, language_id, server_lang};

    #[test]
    fn lang_of_covers_ten_languages() {
        for (path, lang) in [
            ("a.rs", "rust"),
            ("a.TSX", "typescript"),
            ("a.mjs", "javascript"),
            ("b.jsx", "javascript"),
            ("a.dart", "dart"),
            ("A.java", "java"),
            ("b.kts", "kotlin"),
            ("c.cs", "csharp"),
            ("d.h", "c"),
            ("e.pyi", "python"),
            ("f.go", "go"),
        ] {
            assert_eq!(lang_of(path).map(Lang::id), Some(lang), "{path}");
        }
        assert_eq!(lang_of("Makefile"), None);
        assert_eq!(lang_of("a.cpp"), None);
        assert_eq!(lang_of(r"C:\src\a.RS"), Some(Lang::Rust));
        assert_eq!(lang_of(r"C:\src\.rs"), None);
    }

    #[test]
    fn lang_ids_round_trip() {
        for lang in Lang::ALL {
            assert_eq!(lang.id().parse::<Lang>(), Ok(lang));
            let value = serde_json::to_value(lang).unwrap();
            assert_eq!(value, json!(lang.id()));
            assert_eq!(serde_json::from_value::<Lang>(value).unwrap(), lang);
        }
        assert!("cpp".parse::<Lang>().is_err());
        assert!("Rust".parse::<Lang>().is_err());
    }

    #[test]
    fn javascript_uses_typescript_server() {
        assert_eq!(server_lang(Lang::Javascript), Lang::Typescript);
        assert_eq!(Lang::Javascript.server_lang(), Lang::Typescript);
        for lang in Lang::ALL.into_iter().filter(|l| *l != Lang::Javascript) {
            assert_eq!(server_lang(lang), lang);
        }
    }

    #[test]
    fn language_id_distinguishes_jsx_and_tsx() {
        for (path, id) in [
            ("a.tsx", "typescriptreact"),
            ("a.JSX", "javascriptreact"),
            ("a.ts", "typescript"),
            ("a.mjs", "javascript"),
            ("a.rs", "rust"),
        ] {
            assert_eq!(language_id(path), Some(id), "{path}");
            assert_eq!(Lang::language_id(path), Some(id), "{path}");
        }
        assert_eq!(language_id("Makefile"), None);
    }
}

#[cfg(test)]
mod wire_tests {
    use serde_json::json;

    use super::{LspReplyParams, LspServer, LspState, LspTarget};
    use crate::api::{Event, METHODS};

    #[test]
    fn lsp_event_wire_shape() {
        let event = Event::Lsp {
            lang: "rust".into(),
            root: "/r".into(),
            method: "$/progress".into(),
            params: json!({"token": 1}),
            token: None,
        };
        assert_eq!(
            serde_json::to_value(event).unwrap(),
            json!({"type": "lsp",
            "lang": "rust", "root": "/r", "method": "$/progress", "params": {"token": 1}})
        );
    }

    #[test]
    fn target_is_path_or_workspace() {
        assert_eq!(
            serde_json::from_value::<LspTarget>(json!({"path": "/r/a.rs"})).unwrap(),
            LspTarget::Path {
                path: "/r/a.rs".into()
            }
        );
        assert_eq!(
            serde_json::from_value::<LspTarget>(json!({"lang": "go", "root": "/r"})).unwrap(),
            LspTarget::Workspace {
                lang: "go".into(),
                root: "/r".into()
            }
        );
        assert!(serde_json::from_value::<LspTarget>(json!({"root": "/r"})).is_err());
    }

    #[test]
    fn reply_carries_result_or_error() {
        let p: LspReplyParams = serde_json::from_value(
            json!({"token": "1:1", "error": {"code": -32800, "message": "no"}}),
        )
        .unwrap();
        assert_eq!((p.result, p.error.map(|e| e.code)), (None, Some(-32800)));
    }

    #[test]
    fn status_server_wire_shape() {
        let server = LspServer {
            lang: "rust".into(),
            root: "/r".into(),
            server: "rust-analyzer".into(),
            pid: None,
            footprint_bytes: 0,
            state: LspState::Restarting,
            last_used: 5,
            capabilities: None,
        };
        assert_eq!(
            serde_json::to_value(server).unwrap(),
            json!({"lang": "rust", "root": "/r",
            "server": "rust-analyzer", "pid": null, "footprint_bytes": 0, "state": "restarting",
            "last_used": 5, "capabilities": null})
        );
    }

    #[test]
    fn every_lsp_method_is_advertised() {
        for method in [
            "lsp.request",
            "lsp.cancel",
            "lsp.notify",
            "lsp.reply",
            "lsp.status",
            "lsp.stop",
        ] {
            assert!(METHODS.contains(&method), "{method}");
        }
    }
}
