//! Worktree path and file-category checks for task fences.

use std::path::Path;

use ignore::Match;
use ignore::overrides::{Override, OverrideBuilder};
use krill_protocol::orch::FenceSnapshot;

use crate::store::StoreError;

use super::invalid;

/// Built-in gitignore patterns for identifying test files.
pub const TEST_PATTERNS: &[&str] = &[
    "tests/",
    "__tests__/",
    "*_test.*",
    "*.test.*",
    "*_spec.*",
    "test_*.py",
];

/// Built-in gitignore patterns for package manifests and lock files.
pub const PACKAGE_PATTERNS: &[&str] = &[
    "Cargo.toml",
    "*.lock",
    "*-lock.json",
    "*-lock.yaml",
    "*.lockb",
    "package.json",
    "pubspec.yaml",
    "go.mod",
    "go.sum",
    "pyproject.toml",
    "requirements*.txt",
    "Gemfile*",
    "Podfile*",
    "build.gradle*",
];

/// How a file differs from the dispatch base.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ChangeKind {
    /// The file was added.
    Added,
    /// The file's contents or metadata changed.
    Modified,
    /// The file was removed.
    Deleted,
}

/// A changed path and its final kind of change.
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Change {
    /// Worktree-relative path using forward slashes.
    pub path: String,
    /// How this path differs from the base.
    pub kind: ChangeKind,
}

/// Compiled path restrictions and file categories.
#[derive(Debug)]
pub struct Rules {
    allow: Option<Patterns>,
    forbidden: [Patterns; 3],
    tests: [Patterns; 2],
    packages: [Patterns; 2],
}

impl Rules {
    /// Compiles the task snapshot and the run-level contract.
    ///
    /// # Errors
    ///
    /// Returns `invalid_params` when any glob is malformed.
    pub fn compile(snapshot: &FenceSnapshot, contract: &[String]) -> Result<Self, StoreError> {
        let fence = &snapshot.fence;
        Ok(Self {
            allow: (!fence.allow.is_empty())
                .then(|| Patterns::build(&fence.allow))
                .transpose()?,
            forbidden: [
                Patterns::build(contract)?,
                Patterns::build(&snapshot.protected)?,
                Patterns::build(&fence.deny)?,
            ],
            tests: [
                Patterns::build(TEST_PATTERNS)?,
                Patterns::build(&snapshot.test_patterns)?,
            ],
            packages: [
                Patterns::build(PACKAGE_PATTERNS)?,
                Patterns::build(&snapshot.package_patterns)?,
            ],
        })
    }

    fn allows(&self, path: &Path) -> bool {
        path != Path::new("krill.toml")
            && !self.forbidden.iter().any(|rules| rules.matches(path))
            && self.allow.as_ref().is_none_or(|rules| rules.matches(path))
    }
}

#[derive(Debug)]
struct Patterns {
    entries: Override,
    negations: Override,
}

impl Patterns {
    fn build(patterns: &[impl AsRef<str>]) -> Result<Self, StoreError> {
        let invalid_glob = |error| invalid(format!("invalid fence glob: {error}"));
        let mut entries = OverrideBuilder::new(".");
        let mut negations = OverrideBuilder::new(".");
        for pattern in patterns {
            let pattern = pattern.as_ref();
            let _builder = entries.add(pattern).map_err(invalid_glob)?;
            if let Some(negation) = pattern.strip_prefix('!') {
                let literal_prefix = negation.starts_with(['!', '#']);
                let escaped = literal_prefix.then(|| format!("\\{negation}"));
                let _builder = negations
                    .add(escaped.as_deref().unwrap_or(negation))
                    .map_err(invalid_glob)?;
            }
        }
        Ok(Self {
            entries: entries.build().map_err(invalid_glob)?,
            negations: negations.build().map_err(invalid_glob)?,
        })
    }

    fn matches(&self, path: &Path) -> bool {
        if self.entries.matched(path, false).is_whitelist() {
            return true;
        }
        // For files the override API also reports Ignore when no positive glob matched.
        if self.negations.matched(path, false).is_whitelist() {
            return false;
        }
        path.ancestors()
            .skip(1)
            .find_map(|parent| match self.entries.matched(parent, true) {
                Match::Whitelist(_) => Some(true),
                Match::Ignore(_) => Some(false),
                Match::None => None,
            })
            .unwrap_or(false)
    }
}

/// Returns the changed paths covered by a run's contract, in input order.
///
/// # Errors
///
/// Returns `invalid_params` if a contract glob is malformed.
pub fn contract_paths<'a>(
    contract: &[String],
    paths: &'a [String],
) -> Result<Vec<&'a str>, StoreError> {
    let patterns = Patterns::build(contract)?;
    Ok(paths
        .iter()
        .map(String::as_str)
        .filter(|path| patterns.matches(Path::new(path)))
        .collect())
}

/// One violated fence rule.
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Violation {
    /// The changed path is outside the allowed scope or explicitly forbidden.
    Path {
        /// Worktree-relative path.
        path: String,
    },
    /// An existing test file was removed.
    TestDeleted {
        /// Worktree-relative path.
        path: String,
    },
    /// A package manifest or lock file changed.
    Package {
        /// Worktree-relative path.
        path: String,
    },
}

impl Violation {
    /// Returns the stable check identifier for this violation.
    pub fn check_key(&self) -> String {
        match self {
            Self::Path { path } => format!("path:{path}"),
            Self::TestDeleted { .. } => "tests".into(),
            Self::Package { .. } => "packages".into(),
        }
    }
}

/// Reports violations in change order, skipping path restrictions for a takeover.
pub fn classify(rules: &Rules, changes: &[Change], skip_paths: bool) -> Vec<Violation> {
    let mut violations = Vec::new();
    for change in changes {
        let path = Path::new(&change.path);
        if !skip_paths && !rules.allows(path) {
            violations.push(Violation::Path {
                path: change.path.clone(),
            });
        }
        if change.kind == ChangeKind::Deleted && rules.tests.iter().any(|test| test.matches(path)) {
            violations.push(Violation::TestDeleted {
                path: change.path.clone(),
            });
        }
        if rules.packages.iter().any(|package| package.matches(path)) {
            violations.push(Violation::Package {
                path: change.path.clone(),
            });
        }
    }
    violations
}

#[cfg(test)]
mod tests {
    use krill_protocol::orch::{Fence, FenceSnapshot};

    use super::{Change, ChangeKind, Rules, Violation, classify};

    fn rules(allow: &[&str], deny: &[&str]) -> Rules {
        let snapshot = FenceSnapshot {
            fence: Fence {
                allow: allow.iter().map(|s| (*s).into()).collect(),
                deny: deny.iter().map(|s| (*s).into()).collect(),
                ..Fence::default()
            },
            ..FenceSnapshot::default()
        };
        Rules::compile(&snapshot, &[]).unwrap()
    }

    fn modified(path: &str) -> Change {
        Change {
            path: path.into(),
            kind: ChangeKind::Modified,
        }
    }

    fn deleted(path: &str) -> Change {
        Change {
            path: path.into(),
            kind: ChangeKind::Deleted,
        }
    }

    fn keys(violations: &[Violation]) -> Vec<String> {
        violations.iter().map(Violation::check_key).collect()
    }

    #[test]
    fn lock_and_clock_sources_are_not_packages() {
        let r = rules(&[], &[]);
        let changes = [
            modified("crates/krill-daemon/src/lock.rs"),
            modified("crates/krill-daemon/src/bots/clock.rs"),
        ];
        assert!(classify(&r, &changes, false).is_empty());
    }

    #[test]
    fn package_manifests_and_locks_are_caught() {
        let r = rules(&[], &[]);
        for path in [
            "Cargo.lock",
            "app/pubspec.lock",
            "web/package-lock.json",
            "pnpm-lock.yaml",
            "bun.lockb",
            "crates/x/Cargo.toml",
            "requirements-dev.txt",
        ] {
            assert_eq!(
                keys(&classify(&r, &[modified(path)], false)),
                ["packages"],
                "{path}"
            );
        }
    }

    #[test]
    fn deny_beats_allow_and_krill_toml_is_always_denied() {
        let r = rules(&["src/**", "krill.toml"], &["src/api.rs", "!krill.toml"]);
        assert_eq!(
            keys(&classify(&r, &[modified("src/api.rs")], false)),
            ["path:src/api.rs"]
        );
        assert_eq!(
            keys(&classify(&r, &[modified("krill.toml")], false)),
            ["path:krill.toml"]
        );
        assert!(classify(&r, &[modified("src/ui.rs")], false).is_empty());
    }

    #[test]
    fn deleted_test_files_are_violations_but_edits_are_not() {
        let r = rules(&[], &[]);
        for path in ["tests/rpc.rs", "web/__tests__/rpc.js", "src/rpc_test.rs"] {
            assert_eq!(keys(&classify(&r, &[deleted(path)], false)), ["tests"]);
            assert!(classify(&r, &[modified(path)], false).is_empty());
        }
        assert!(classify(&r, &[deleted("tests")], false).is_empty());
    }

    #[test]
    fn takeover_skips_path_rules_only() {
        let r = rules(&["src/**"], &[]);
        let changes = [
            modified("docs/a.md"),
            deleted("src/a_test.rs"),
            modified("Cargo.lock"),
        ];
        assert_eq!(keys(&classify(&r, &changes, true)), ["tests", "packages"]);
    }

    #[test]
    fn contract_and_config_paths_cannot_be_exempted_by_task_patterns() {
        let snapshot = FenceSnapshot {
            fence: Fence {
                allow: vec!["src/".into(), "!src/local.rs".into()],
                deny: vec!["!src/api.rs".into(), "!src/schema.rs".into()],
                ..Fence::default()
            },
            protected: vec!["src/schema.rs".into()],
            test_patterns: vec!["checks/".into(), "!tests/rpc.rs".into()],
            package_patterns: vec!["deps.list".into(), "!Cargo.lock".into()],
        };
        let r = Rules::compile(&snapshot, &["src/api.rs".into()]).unwrap();
        let changes = [
            modified("src/api.rs"),
            modified("src/schema.rs"),
            modified("src/local.rs"),
            modified("src/view.rs"),
        ];
        assert_eq!(
            keys(&classify(&r, &changes, false)),
            ["path:src/api.rs", "path:src/schema.rs", "path:src/local.rs"]
        );
        let changes = [
            deleted("checks/smoke.rs"),
            deleted("tests/rpc.rs"),
            modified("deps.list"),
            modified("Cargo.lock"),
        ];
        assert_eq!(
            keys(&classify(&r, &changes, true)),
            ["tests", "tests", "packages", "packages"]
        );
    }

    #[test]
    fn malformed_patterns_return_invalid_params() {
        let err = Rules::compile(&FenceSnapshot::default(), &["[".into()]);
        assert!(matches!(
            err,
            Err(crate::store::StoreError::Orchestration {
                code: krill_protocol::errors::INVALID_PARAMS,
                ..
            })
        ));
    }
}
