//! Executable candidates and installation hints by language.

use krill_protocol::lsp::Lang;

/// A supported language server executable.
pub struct Candidate {
    /// Display name.
    pub name: &'static str,
    /// Program to look for on PATH.
    pub program: &'static str,
    /// Arguments following the program.
    pub args: &'static [&'static str],
}

/// Discovery defaults for one server language.
pub struct ServerSpec {
    /// Language used as the instance key.
    pub lang: Lang,
    /// Candidates in precedence order.
    pub candidates: &'static [Candidate],
    /// Installation instructions shown when discovery fails.
    pub install_hint: &'static str,
}

macro_rules! server {
    ($lang:ident, $hint:literal, $(($name:literal, $program:literal $(, $arg:literal)*)),+ $(,)?) => {
        &ServerSpec {
            lang: Lang::$lang,
            install_hint: $hint,
            candidates: &[$(Candidate { name: $name, program: $program, args: &[$($arg),*] }),+],
        }
    };
}

/// Returns default executables and the installation hint for a language.
pub fn spec(lang: Lang) -> &'static ServerSpec {
    match lang {
        Lang::Rust => server!(
            Rust,
            "rustup component add rust-analyzer",
            ("rust-analyzer", "rust-analyzer")
        ),
        Lang::Typescript | Lang::Javascript => server!(
            Typescript,
            "npm i -g @vtsls/language-server",
            ("vtsls", "vtsls", "--stdio"),
            (
                "typescript-language-server",
                "typescript-language-server",
                "--stdio"
            )
        ),
        Lang::Dart => server!(
            Dart,
            "Dart 또는 Flutter SDK를 설치하세요",
            (
                "dart language-server",
                "dart",
                "language-server",
                "--protocol=lsp"
            )
        ),
        Lang::Java => server!(
            Java,
            "brew install jdtls",
            ("jdtls", "jdtls", "-data", "{data}")
        ),
        Lang::Kotlin => server!(
            Kotlin,
            "brew install JetBrains/utils/kotlin-lsp",
            ("kotlin-lsp", "kotlin-lsp", "--stdio")
        ),
        Lang::Csharp => server!(
            Csharp,
            "dotnet tool install -g csharp-ls",
            (
                "roslyn",
                "Microsoft.CodeAnalysis.LanguageServer",
                "--stdio",
                "--logLevel=Information",
                "--extensionLogDirectory",
                "{logs}"
            ),
            ("csharp-ls", "csharp-ls")
        ),
        Lang::C => server!(
            C,
            "xcode-select --install 또는 brew install llvm",
            ("clangd", "clangd")
        ),
        Lang::Python => server!(
            Python,
            "pipx install basedpyright",
            ("basedpyright", "basedpyright-langserver", "--stdio"),
            ("pyright", "pyright-langserver", "--stdio")
        ),
        Lang::Go => server!(
            Go,
            "go install golang.org/x/tools/gopls@latest",
            ("gopls", "gopls")
        ),
    }
}
