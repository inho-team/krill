//! Errors from editor helpers.

use std::fmt::{self, Display, Formatter};

/// An error constructing an editor or interpreting editor data.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EditorError {
    /// The language ID is outside the editor contract.
    UnknownLang(String),
    /// A grammar query could not be compiled.
    Query {
        /// Name of the grammar variant.
        grammar: &'static str,
        /// Query compiler error.
        message: String,
    },
    /// JSON did not match the requested input.
    Json(String),
    /// A language server response cannot be applied.
    Lsp {
        /// Machine-readable reason.
        code: &'static str,
        /// Details about the response.
        message: String,
    },
    /// A search pattern or match cannot be expanded.
    Search {
        /// Machine-readable reason.
        code: &'static str,
        /// Details about the failure.
        message: String,
    },
}

impl Display for EditorError {
    fn fmt(&self, f: &mut Formatter<'_>) -> fmt::Result {
        match self {
            Self::UnknownLang(lang) => write!(f, "lang:{lang}"),
            Self::Query { grammar, message } => write!(f, "query:{grammar}:{message}"),
            Self::Json(message) => write!(f, "json:{message}"),
            Self::Lsp { code, message } => write!(f, "lsp:{code}:{message}"),
            Self::Search { code, message } => write!(f, "search:{code}:{message}"),
        }
    }
}

impl std::error::Error for EditorError {}
