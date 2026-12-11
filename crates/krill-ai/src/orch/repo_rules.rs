//! Repository fence settings read from the coordinator's checkout.

use std::io::{self, ErrorKind};
use std::path::Path;

use krill_protocol::orch::{Fence, FenceSnapshot};

use krill_ide::worktree::setup::read_config;

/// Repository defaults and extra path patterns for fenced tasks.
#[derive(Debug, Default, Eq, PartialEq)]
pub struct RepoRules {
    /// Glob patterns that workers may not edit.
    pub protected: Vec<String>,
    /// Default completion commands for a task with an allow list.
    pub done_cmds: Vec<String>,
    /// Extra glob patterns that identify test files.
    pub test_patterns: Vec<String>,
    /// Extra glob patterns that identify package files.
    pub package_patterns: Vec<String>,
}

/// Reads the orchestration table in the repository's `krill.toml`.
///
/// A missing file or orchestration table yields empty rules.
///
/// # Errors
///
/// Returns an error for an unreadable file, invalid TOML, or invalid orchestration values.
pub fn read(repo_root: &Path) -> io::Result<RepoRules> {
    let config = read_config(repo_root)?;
    let Some(orch) = config.get("orch") else {
        return Ok(RepoRules::default());
    };
    let table = orch
        .as_table()
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidData, "orch must be a TOML table"))?;
    Ok(RepoRules {
        protected: strings(table, "protected")?,
        done_cmds: strings(table, "done_cmds")?,
        test_patterns: strings(table, "test_patterns")?,
        package_patterns: strings(table, "package_patterns")?,
    })
}

fn strings(table: &toml::Table, key: &str) -> io::Result<Vec<String>> {
    let Some(value) = table.get(key) else {
        return Ok(Vec::new());
    };
    let invalid = || {
        io::Error::new(
            ErrorKind::InvalidData,
            format!("orch.{key} must be an array of strings"),
        )
    };
    value
        .as_array()
        .ok_or_else(invalid)?
        .iter()
        .map(|entry| entry.as_str().map(str::to_owned).ok_or_else(invalid))
        .collect()
}

/// Captures effective task rules, filling default commands only for an explicit allow list.
pub fn snapshot(fence: &Fence, rules: &RepoRules) -> FenceSnapshot {
    let mut fence = fence.clone();
    if !fence.allow.is_empty() && fence.done_cmds.is_empty() {
        fence.done_cmds.clone_from(&rules.done_cmds);
    }
    FenceSnapshot {
        fence,
        protected: rules.protected.clone(),
        test_patterns: rules.test_patterns.clone(),
        package_patterns: rules.package_patterns.clone(),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::orch::Fence;

    use super::{RepoRules, read, snapshot};
    use crate::orch::tests::TempRepo;

    #[test]
    fn repo_defaults_fill_commands_only_when_allow_is_set() {
        let rules = RepoRules {
            done_cmds: vec!["make check".into()],
            ..RepoRules::default()
        };
        assert!(!snapshot(&Fence::default(), &rules).fence.is_active());
        let mut fence = Fence {
            allow: vec!["src/**".into()],
            ..Fence::default()
        };
        assert_eq!(snapshot(&fence, &rules).fence.done_cmds, ["make check"]);
        fence.done_cmds.push("make lint".into());
        assert_eq!(snapshot(&fence, &rules).fence.done_cmds, ["make lint"]);
    }

    #[test]
    fn invalid_values_name_the_orchestration_key() {
        let repo = TempRepo::new();
        assert_eq!(read(&repo.0).unwrap(), RepoRules::default());
        let file = repo.0.join("krill.toml");
        std::fs::write(&file, "[worktree]\nsetup = 'make'\n").unwrap();
        assert_eq!(read(&repo.0).unwrap(), RepoRules::default());
        std::fs::write(file, "[orch]\nprotected = [123]\n").unwrap();
        let error = read(&repo.0).unwrap_err();
        assert_eq!(error.kind(), std::io::ErrorKind::InvalidData);
        assert!(error.to_string().contains("orch.protected"));
    }
}
