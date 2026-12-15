//! What the view knows about the language server of its document.

use krill_protocol::lsp::{Lang, LspServer};
use serde_json::Value;

/// Trigger characters kept from a server; servers list a handful.
const MAX_TRIGGERS: usize = 32;

/// Whether the document's language server answers.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) enum Availability {
    /// No answer yet.
    #[default]
    Unknown,
    /// A request was answered.
    Ready,
    /// No server is installed; `install` says how to get one.
    NotInstalled { install: String },
    /// The server could not start, with the daemon's reason.
    Failed(String),
}

impl Availability {
    /// Whether requests the user did not ask for, such as on typing, are worth sending.
    pub(crate) fn wants_automatic(&self) -> bool {
        matches!(self, Self::Unknown | Self::Ready)
    }
}

/// The capabilities of a running server that change what the editor asks.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Caps {
    /// Characters after which completion is asked at once.
    pub(crate) triggers: Vec<String>,
    /// Whether `completionItem/resolve` fills in details and extra edits.
    pub(crate) resolve: bool,
}

impl Caps {
    /// Reads the completion options of an `initialize` capabilities object.
    pub(crate) fn of(capabilities: &Value) -> Self {
        let completion = capabilities.get("completionProvider");
        let triggers = completion
            .and_then(|options| options.get("triggerCharacters"))
            .and_then(Value::as_array)
            .map_or_else(Vec::new, |chars| {
                chars
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|ch| !ch.is_empty())
                    .take(MAX_TRIGGERS)
                    .map(str::to_owned)
                    .collect()
            });
        let resolve = completion
            .and_then(|options| options.get("resolveProvider"))
            .and_then(Value::as_bool)
            .unwrap_or(false);
        Self { triggers, resolve }
    }

    /// Whether typing `text` asks for completion at once.
    pub(crate) fn triggers(&self, text: &str) -> bool {
        self.triggers.iter().any(|trigger| trigger == text)
    }
}

/// The capabilities of the server that serves `path`, among the daemon's running servers.
///
/// The daemon picks the workspace root, so the server is the one of the
/// document's language whose root holds the path, the deepest if several do.
pub(crate) fn caps_for(servers: &[LspServer], lang: Lang, path: &str) -> Option<Caps> {
    let lang = lang.server_lang().id();
    servers
        .iter()
        .filter(|server| server.lang == lang && holds(&server.root, path))
        .max_by_key(|server| server.root.len())
        .and_then(|server| server.capabilities.as_ref())
        .map(Caps::of)
}

/// Whether folder `root` holds `path`.
fn holds(root: &str, path: &str) -> bool {
    let root = root.trim_end_matches(['/', '\\']);
    path.strip_prefix(root)
        .is_some_and(|rest| rest.starts_with(['/', '\\']))
}

#[cfg(test)]
mod tests {
    use krill_protocol::lsp::LspState;
    use serde_json::json;

    use super::*;

    fn server(lang: &str, root: &str, capabilities: Value) -> LspServer {
        LspServer {
            lang: lang.to_owned(),
            root: root.to_owned(),
            server: "s".to_owned(),
            pid: Some(1),
            footprint_bytes: 0,
            state: LspState::Running,
            last_used: 0,
            capabilities: Some(capabilities),
        }
    }

    #[test]
    fn 문서를_담은_가장_깊은_폴더의_서버_트리거를_쓴다() {
        let servers = [
            server(
                "rust",
                "/r",
                json!({"completionProvider": {"triggerCharacters": [":"]}}),
            ),
            server(
                "rust",
                "/r/crates/a",
                json!({"completionProvider": {"triggerCharacters": [".", ":"], "resolveProvider": true}}),
            ),
            server("python", "/r/crates/a", json!({})),
            server("rust", "/r/crates/ab", json!({})),
        ];
        let caps = caps_for(&servers, Lang::Rust, "/r/crates/a/src/한.rs").unwrap();
        assert_eq!(caps.triggers, [".", ":"]);
        assert!(caps.resolve && caps.triggers(".") && !caps.triggers("a"));
        // JavaScript files are served by the TypeScript server.
        let ts = [server(
            "typescript",
            "/w",
            json!({"completionProvider": {}}),
        )];
        assert_eq!(
            caps_for(&ts, Lang::Javascript, "/w/a.js"),
            Some(Caps::default())
        );
        assert_eq!(caps_for(&servers, Lang::Go, "/r/a.go"), None);
    }

    #[test]
    fn 설치되지_않은_서버에는_자동_요청을_보내지_않는다() {
        assert!(Availability::Unknown.wants_automatic());
        assert!(Availability::Ready.wants_automatic());
        assert!(
            !Availability::NotInstalled {
                install: String::new()
            }
            .wants_automatic()
        );
        assert!(!Availability::Failed("failed".to_owned()).wants_automatic());
    }
}
