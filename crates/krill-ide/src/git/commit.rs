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
    let _output = checked(root, ["init", "--quiet", "-b", "main"])?;
    Ok(true)
}

/// Hooks path that holds no hooks, so the user's Git hooks never run on wiki commits.
pub(super) const NO_HOOKS: &str = if cfg!(windows) { "NUL" } else { "/dev/null" };

/// Reports whether the repository has at least one commit.
///
/// # Errors
///
/// Returns a Git error if `root` is not a repository or Git fails.
pub fn has_commits(root: &Path) -> Result<bool, GitError> {
    // `rev-list --all` succeeds with no output in a repository without commits.
    let output = checked(root, ["rev-list", "--all", "--max-count=1"])?;
    Ok(!output.is_empty())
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

/// Lists the paths that differ from `HEAD`, untracked files included, sorted and deduplicated.
///
/// Paths are relative to `root` with `/` separators. A rename lists only its new path.
///
/// # Errors
///
/// Returns a Git error if `root` is not a repository or Git fails.
pub fn dirty_paths(root: &Path) -> Result<Vec<String>, GitError> {
    let output = checked(
        root,
        ["status", "--porcelain", "-z", "--untracked-files=all"],
    )?;
    let mut paths = Vec::new();
    let mut records = output.split(|&byte| byte == 0);
    while let Some(record) = records.next() {
        let (Some(status), Some(path)) = (record.get(..2), record.get(3..)) else {
            continue;
        };
        // A rename or copy is followed by a second record holding its source path.
        if status.contains(&b'R') || status.contains(&b'C') {
            let _source = records.next();
        }
        paths.push(String::from_utf8_lossy(path).into_owned());
    }
    paths.sort();
    paths.dedup();
    Ok(paths)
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
    commit_all_with_trailer(root, message, None)
}

pub(super) fn commit_all_with_trailer(
    root: &Path,
    message: &str,
    trailer: Option<(&str, &str)>,
) -> Result<Option<String>, GitError> {
    let _output = checked(root, ["add", "-A"])?;
    if checked(root, ["status", "--porcelain"])?.is_empty() {
        return Ok(None);
    }
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    let name = format!("user.name={KRILL_NAME}");
    let email = format!("user.email={KRILL_EMAIL}");
    let mut args = vec![
        "-c",
        &name,
        "-c",
        &email,
        "-c",
        "commit.gpgsign=false",
        "-c",
        &hooks,
        "commit",
        "--quiet",
        "--no-verify",
        "-m",
        message,
    ];
    let trailer = trailer.map(|(key, value)| format!("{key}: {value}"));
    if let Some(trailer) = trailer.as_deref() {
        args.extend(["--trailer", trailer]);
    }
    let _output = checked(root, args)?;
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

    #[test]
    fn commit_skips_user_hooks() {
        let root = temp_root("hooks");
        let _created = init_if_missing(&root).unwrap();
        assert!(!has_commits(&root).unwrap());
        let hooks = root.join(".git/hooks");
        fs::create_dir_all(&hooks).unwrap();
        let marker = root.join("hook-ran");
        for hook in ["pre-commit", "commit-msg", "post-commit"] {
            let script = format!("#!/bin/sh\ntouch '{}'\nexit 1\n", marker.display());
            fs::write(hooks.join(hook), script).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                fs::set_permissions(hooks.join(hook), fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        fs::write(root.join("a.md"), "hi").unwrap();
        assert!(commit_all(&root, "first").unwrap().is_some());
        assert!(has_commits(&root).unwrap());
        assert!(!marker.exists());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn dirty_paths_lists_changes() {
        let root = temp_root("paths");
        let _created = init_if_missing(&root).unwrap();
        fs::write(root.join("a.md"), "hi").unwrap();
        fs::write(root.join("old.md"), "move me").unwrap();
        let _sha = commit_all(&root, "first").unwrap();
        assert_eq!(dirty_paths(&root).unwrap(), Vec::<String>::new());
        fs::write(root.join("a.md"), "edited").unwrap();
        fs::create_dir_all(root.join("pages/x")).unwrap();
        fs::write(root.join("pages/x/new file.md"), "new").unwrap();
        let _moved = checked(&root, ["mv", "old.md", "renamed.md"]).unwrap();
        assert_eq!(
            dirty_paths(&root).unwrap(),
            ["a.md", "pages/x/new file.md", "renamed.md"]
        );
        fs::remove_dir_all(&root).unwrap();
    }
}
