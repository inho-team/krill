//! Editor language identifiers shared by LSP clients and the daemon.

use std::str::FromStr;

use serde::{Deserialize, Serialize};

use crate::uri::has_drive;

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
