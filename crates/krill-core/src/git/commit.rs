//! Git operations that version the wiki folder.

use std::path::Path;

use super::{GitError, checked};

const KRILL_NAME: &str = "krill";
const KRILL_EMAIL: &str = "krill@localhost";

/// Runs `git init` in `root` unless it already holds a `.git` entry.
///
/// Returns `true` only when this call created the repository.
///
/// # Errors
///
/// Returns a Git error if `root` is unusable or `git init` fails.
pub fn init_if_missing(root: &Path) -> Result<bool, GitError> {
    if root.join(".git").exists() {
        return Ok(false);
    }
    let _output = checked(root, ["init", "--quiet"])?;
    Ok(true)
}

/// Reports whether the working tree has staged, unstaged, or untracked changes.
///
/// # Errors
///
/// Returns a Git error if `root` is not a repository or Git fails.
pub fn is_dirty(root: &Path) -> Result<bool, GitError> {
    let output = checked(root, ["status", "--porcelain"])?;
    Ok(!output.is_empty())
}

/// Stages everything and commits it as `krill <krill@localhost>`.
///
/// Returns the new commit SHA, or `None` when there was nothing to commit.
/// Commit signing is disabled so a global `commit.gpgsign` cannot block it.
///
/// # Errors
///
/// Returns a Git error if staging, committing, or reading the new SHA fails.
pub fn commit_all(root: &Path, message: &str) -> Result<Option<String>, GitError> {
    let _output = checked(root, ["add", "-A"])?;
    if checked(root, ["status", "--porcelain"])?.is_empty() {
        return Ok(None);
    }
    let name = format!("user.name={KRILL_NAME}");
    let email = format!("user.email={KRILL_EMAIL}");
    let _output = checked(
        root,
        [
            "-c",
            &name,
            "-c",
            &email,
            "-c",
            "commit.gpgsign=false",
            "commit",
            "--quiet",
            "-m",
            message,
        ],
    )?;
    let head = checked(root, ["rev-parse", "HEAD"])?;
    let sha = String::from_utf8(head).map_err(|error| GitError::message(error.to_string()))?;
    Ok(Some(sha.trim().to_owned()))
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::PathBuf;

    use super::*;

    fn temp_root(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("krill-wiki-git-{name}-{}", std::process::id()));
        let _removed = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    #[test]
    fn init_is_idempotent() {
        let root = temp_root("init");
        assert!(init_if_missing(&root).unwrap());
        assert!(!init_if_missing(&root).unwrap());
        assert!(root.join(".git").exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn commit_all_returns_none_when_clean() {
        let root = temp_root("clean");
        let _created = init_if_missing(&root).unwrap();
        assert_eq!(commit_all(&root, "empty").unwrap(), None);
        fs::write(root.join("a.md"), "hi").unwrap();
        assert!(commit_all(&root, "first").unwrap().is_some());
        assert_eq!(commit_all(&root, "again").unwrap(), None);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn commit_uses_krill_author() {
        let root = temp_root("author");
        let _created = init_if_missing(&root).unwrap();
        fs::write(root.join("a.md"), "hi").unwrap();
        let sha = commit_all(&root, "first").unwrap().unwrap();
        let log = checked(&root, ["log", "-1", "--format=%an <%ae>|%cn <%ce>|%H"]).unwrap();
        let log = String::from_utf8(log).unwrap();
        assert_eq!(
            log.trim(),
            format!("krill <krill@localhost>|krill <krill@localhost>|{sha}")
        );
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn dirty_after_user_edit() {
        let root = temp_root("dirty");
        let _created = init_if_missing(&root).unwrap();
        assert!(!is_dirty(&root).unwrap());
        fs::write(root.join("a.md"), "hi").unwrap();
        assert!(is_dirty(&root).unwrap());
        let _sha = commit_all(&root, "first").unwrap();
        assert!(!is_dirty(&root).unwrap());
        fs::write(root.join("a.md"), "edited").unwrap();
        assert!(is_dirty(&root).unwrap());
        fs::remove_dir_all(&root).unwrap();
    }
}
