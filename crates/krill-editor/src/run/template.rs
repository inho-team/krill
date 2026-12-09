use crate::lang::grammar_for;

use super::{Target, TargetKind, detect};
use krill_protocol::editor::RunTemplate;

mod paths;
mod shell;

pub use shell::{render, shell_quote};

/// Target location and the command to run from the supplied project directory.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RunTarget {
    /// Zero-based document line of the target.
    pub line: u32,
    /// Kind of execution.
    pub kind: TargetKind,
    /// Unqualified display name.
    pub name: String,
    /// Rendered shell command, or empty when no command is configured.
    pub command: String,
    /// Working directory passed by the caller.
    pub cwd: String,
}

/// Values that can be substituted into a run template.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Placeholders<'a> {
    /// Unqualified target name.
    pub name: &'a str,
    /// Target name including its language-specific scopes.
    pub qualified: String,
    /// Qualified name escaped for a regular expression.
    pub qualified_re: String,
    /// File path relative to the run directory, when possible.
    pub file: &'a str,
    /// Directory containing the file.
    pub dir: String,
    /// File name without its last extension.
    pub stem: &'a str,
    /// Rust-specific Cargo target flags, already shell-quoted.
    pub target: String,
}

/// Detects runnable targets and renders commands using the provided working directory.
///
/// An empty working directory falls back to the workspace root. Unknown languages and
/// detection errors yield an empty list.
pub fn run_targets(
    lang: &str,
    path: &str,
    root: &str,
    cwd: &str,
    text: &str,
    templates: &[RunTemplate],
) -> Vec<RunTarget> {
    let Some(grammar) = grammar_for(lang, Some(path)) else {
        return Vec::new();
    };
    let Ok(targets) = detect(grammar, text) else {
        return Vec::new();
    };
    let cwd = if cwd.is_empty() { root } else { cwd };
    let configured = templates.iter().find(|template| template.lang == lang);
    let vitest = text.contains("from 'vitest'") || text.contains("from \"vitest\"");

    targets
        .into_iter()
        .map(|target| {
            let template = configured
                .and_then(|template| match target.kind {
                    TargetKind::Test => template.test.as_deref(),
                    TargetKind::Main => template.main.as_deref(),
                })
                .or_else(|| default_template(lang, target.kind, vitest));
            let command = template.map_or_else(String::new, |template| {
                render(template, &placeholders(lang, path, cwd, &target))
            });
            RunTarget {
                line: target.line,
                kind: target.kind,
                name: target.name,
                command,
                cwd: cwd.into(),
            }
        })
        .collect()
}

/// Returns the built-in shell template for a language and target kind.
pub fn default_template(lang: &str, kind: TargetKind, vitest: bool) -> Option<&'static str> {
    Some(match (lang, kind) {
        ("rust", TargetKind::Test) => "cargo test {target} {qualified} -- --exact",
        ("rust", TargetKind::Main) => "cargo run {target}",
        ("go", TargetKind::Test) => "go test -run '^{name}$' {dir}",
        ("go", TargetKind::Main) => "go run {dir}",
        ("python", TargetKind::Test) => "pytest {qualified}",
        ("python", TargetKind::Main) => "python3 {file}",
        ("dart", TargetKind::Test) => "dart test {file} --plain-name {qualified}",
        ("dart", TargetKind::Main) => "dart run {file}",
        ("typescript" | "javascript", TargetKind::Test) if vitest => {
            "npx vitest run {file} -t {qualified_re}"
        }
        ("typescript" | "javascript", TargetKind::Test) => "npx jest {file} -t {qualified_re}",
        ("java" | "kotlin", TargetKind::Test) => "./gradlew test --tests {qualified}",
        ("java", TargetKind::Main) => "java {file}",
        ("kotlin", TargetKind::Main) => "./gradlew run",
        ("csharp", TargetKind::Test) => "dotnet test --filter FullyQualifiedName={qualified}",
        ("csharp", TargetKind::Main) => "dotnet run",
        _ => return None,
    })
}

fn placeholders<'a>(lang: &str, path: &'a str, cwd: &str, target: &'a Target) -> Placeholders<'a> {
    let relative = paths::relative(path, cwd);
    let file = relative.unwrap_or(path);
    let file_name = file.rsplit(['/', '\\']).next().unwrap_or(file);
    let stem = file_name
        .rsplit_once('.')
        .map_or(file_name, |(stem, _)| stem);
    let dir = paths::directory(file, relative.is_some());
    let qualified = qualified_name(lang, path, file, target);
    let qualified_re = escape_regex(&qualified);
    let cargo_target = if lang == "rust" {
        paths::rust_target(path, stem)
    } else {
        String::new()
    };

    Placeholders {
        name: &target.name,
        qualified,
        qualified_re,
        file,
        dir,
        stem,
        target: cargo_target,
    }
}

fn qualified_name(lang: &str, path: &str, file: &str, target: &Target) -> String {
    match lang {
        "rust" => {
            let mut parts = paths::rust_module(path);
            parts.extend(target.scopes.iter().map(String::as_str));
            parts.push(&target.name);
            parts.join("::")
        }
        "python" => std::iter::once(file)
            .chain(target.scopes.iter().map(String::as_str))
            .chain(std::iter::once(target.name.as_str()))
            .collect::<Vec<_>>()
            .join("::"),
        "dart" | "typescript" | "javascript" => target
            .scopes
            .iter()
            .map(String::as_str)
            .chain(std::iter::once(target.name.as_str()))
            .collect::<Vec<_>>()
            .join(" "),
        "java" | "kotlin" => class_name(target, "$"),
        "csharp" => class_name(target, "+"),
        _ => target.name.clone(),
    }
}

fn class_name(target: &Target, separator: &str) -> String {
    let mut qualified = target
        .package
        .as_ref()
        .map_or_else(String::new, |package| format!("{package}."));
    if !target.scopes.is_empty() {
        qualified.push_str(&target.scopes.join(separator));
        if target.kind == TargetKind::Main {
            return qualified;
        }
        qualified.push('.');
    }
    qualified.push_str(&target.name);
    qualified
}

fn escape_regex(text: &str) -> String {
    let mut escaped = String::with_capacity(text.len());
    for ch in text.chars() {
        if matches!(
            ch,
            '\\' | '.' | '+' | '*' | '?' | '(' | ')' | '[' | ']' | '{' | '}' | '^' | '$' | '|'
        ) {
            escaped.push('\\');
        }
        escaped.push(ch);
    }
    escaped
}
