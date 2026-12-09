//! Language-specific run targets and their source locations.

mod detect;
mod template;

pub use detect::detect;
pub use krill_protocol::editor::RunTemplate;
pub use template::{Placeholders, RunTarget, default_template, render, run_targets, shell_quote};

/// A source declaration that can be run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetKind {
    /// A test case.
    Test,
    /// A program entry point.
    Main,
}

impl TargetKind {
    /// Returns the target kind used by the editor API.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Test => "test",
            Self::Main => "main",
        }
    }
}

/// Source location and qualified-name components of a runnable declaration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Target {
    /// Zero-based document line of the name or invocation.
    pub line: u32,
    /// How this declaration can be run.
    pub kind: TargetKind,
    /// Unqualified declaration or test title.
    pub name: String,
    /// Enclosing names in outermost-first order.
    pub scopes: Vec<String>,
    /// Package or namespace, if the language declares one.
    pub package: Option<String>,
}
