//! Applying approved changes to wiki files.

use std::fmt::Write as _;
use std::fs::{self, OpenOptions};
use std::io::{self, Write as _};
use std::path::{Path, PathBuf};

use sha2::{Digest, Sha256};

use super::WikiError;
use super::index::render_index;
use super::model::{Change, ChangeOp, Decision};
use super::page::{scan, validate_path};
use super::share::names::split_host_path;

/// Returns the lowercase SHA-256 hex digest of `bytes`.
fn sha256_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for byte in Sha256::digest(bytes) {
        let _ = write!(out, "{byte:02x}");
    }
    out
}

/// Hashes the file at `path`; `None` when it does not exist.
///
/// # Errors
///
/// Returns [`WikiError::Io`] when the file exists but cannot be read.
pub fn hash_file(path: &Path) -> Result<Option<String>, WikiError> {
    match fs::read(path) {
        Ok(bytes) => Ok(Some(sha256_hex(&bytes))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// Resolves a page path to a file path inside `root/pages`, refusing symlinks.
///
/// Every existing component from `root/pages` down to the target must not be
/// a symbolic link, and the target's nearest existing ancestor must resolve
/// (canonically) inside `root/pages`. Nothing is created here, so this is
/// safe to run for every change before the first write.
fn resolve_target(root: &Path, rel: &str) -> Result<PathBuf, WikiError> {
    validate_path(rel)?;
    let invalid = || WikiError::PathInvalid(rel.to_owned());
    let mut current = root.to_path_buf();
    for part in rel.split('/') {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(meta) if meta.file_type().is_symlink() => return Err(invalid()),
            Ok(_) => {}
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.into()),
        }
    }
    let pages = match fs::canonicalize(root.join("pages")) {
        Ok(pages) => pages,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            fs::canonicalize(root)?.join("pages")
        }
        Err(error) => return Err(error.into()),
    };
    let mut ancestor = current.parent().ok_or_else(invalid)?;
    let mut missing = Vec::new();
    let canonical = loop {
        match fs::canonicalize(ancestor) {
            Ok(path) => break path,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                missing.push(ancestor.file_name().ok_or_else(invalid)?);
                ancestor = ancestor.parent().ok_or_else(invalid)?;
            }
            Err(error) => return Err(error.into()),
        }
    };
    let resolved = missing
        .iter()
        .rev()
        .fold(canonical, |path, part| path.join(part));
    if resolved.starts_with(&pages) {
        Ok(current)
    } else {
        Err(invalid())
    }
}

/// Creates the parent folders of an already checked `target`.
fn create_parent(target: &Path, rel: &str) -> Result<(), WikiError> {
    let parent = target
        .parent()
        .ok_or_else(|| WikiError::PathInvalid(rel.to_owned()))?;
    fs::create_dir_all(parent)?;
    Ok(())
}

/// Writes `content` to `target` through a hidden temporary file in the same folder.
///
/// # Errors
///
/// Returns [`WikiError::Io`] when the temporary file cannot be written or renamed.
pub fn write_atomic(target: &Path, content: &str) -> Result<(), WikiError> {
    let name = target
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("page");
    let temp = target.with_file_name(format!(".{name}.tmp-{}", std::process::id()));
    let result = fs::write(&temp, content).and_then(|()| fs::rename(&temp, target));
    if result.is_err() {
        drop(fs::remove_file(&temp));
    }
    result.map_err(WikiError::from)
}

/// Applies one non-excluded change, returning its decision.
///
/// A change whose result is already on disk counts as applied, so applying a batch again
/// after its files were written (and committed) but before it was settled converges.
fn apply_one(root: &Path, change: &Change) -> Result<Decision, WikiError> {
    let target = resolve_target(root, &change.path)?;
    let current = hash_file(&target)?;
    let wanted = change
        .content
        .as_deref()
        .map(|content| sha256_hex(content.as_bytes()));
    if current == wanted {
        return Ok(Decision::Applied);
    }
    if current != change.base_hash {
        return Ok(Decision::Conflict);
    }
    match change.op {
        ChangeOp::Delete => fs::remove_file(&target)?,
        ChangeOp::Create | ChangeOp::Update => {
            let content = change
                .content
                .as_deref()
                .ok_or_else(|| WikiError::PathInvalid(change.path.clone()))?;
            create_parent(&target, &change.path)?;
            write_atomic(&target, content)?;
        }
    }
    Ok(Decision::Applied)
}

/// Applies `changes` under `root`, skipping the paths in `excluded`.
///
/// A change whose current file hash differs from its `base_hash` (for
/// `create`, any existing file) is a conflict and writes nothing. When at
/// least one change is applied, `index.md` is regenerated from the pages on
/// disk. All paths are checked before the first write.
///
/// # Errors
///
/// Returns [`WikiError::PathInvalid`] when a path is invalid or resolves
/// through a symbolic link outside `root/pages`, and [`WikiError::Io`] when a
/// filesystem operation fails.
pub fn apply(
    root: &Path,
    changes: &[Change],
    excluded: &[String],
) -> Result<Vec<(i64, Decision)>, WikiError> {
    let is_excluded = |change: &Change| excluded.contains(&change.path);
    for change in changes.iter().filter(|change| !is_excluded(change)) {
        if change.host.is_some() {
            if split_host_path(&change.path).is_none() {
                return Err(WikiError::PathInvalid(change.path.clone()));
            }
        } else {
            drop(resolve_target(root, &change.path)?);
        }
    }
    let mut decisions = Vec::with_capacity(changes.len());
    let mut any_applied = false;
    for change in changes {
        let decision = if is_excluded(change) {
            Decision::Excluded
        } else if change.host.is_some() {
            Decision::Forwarded
        } else {
            apply_one(root, change)?
        };
        any_applied |= decision == Decision::Applied;
        decisions.push((change.id, decision));
    }
    if any_applied {
        write_atomic(&root.join("index.md"), &render_index(&scan(root)?))?;
    }
    Ok(decisions)
}

/// Appends `entry` to `root/log.md`, separated from earlier entries by a blank line.
///
/// # Errors
///
/// Returns [`WikiError::Io`] when the log cannot be opened or written.
pub fn append_log(root: &Path, entry: &str) -> Result<(), WikiError> {
    fs::create_dir_all(root)?;
    let path = root.join("log.md");
    let separator = if fs::metadata(&path).is_ok_and(|meta| meta.len() > 0) {
        "\n"
    } else {
        ""
    };
    let mut file = OpenOptions::new().create(true).append(true).open(&path)?;
    file.write_all(format!("{separator}{entry}").as_bytes())?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wiki::model::{Change, ChangeOp, Decision};
    use std::fs;

    fn temp_root(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("krill-wiki-apply-{name}-{}", std::process::id()));
        drop(fs::remove_dir_all(&root));
        fs::create_dir_all(root.join("pages")).expect("mkdir");
        root
    }

    fn change(
        id: i64,
        path: &str,
        op: ChangeOp,
        base: Option<String>,
        content: Option<&str>,
    ) -> Change {
        Change {
            id,
            path: path.to_owned(),
            host: None,
            op,
            base_hash: base,
            content: content.map(str::to_owned),
            reason: "r".to_owned(),
        }
    }

    #[test]
    fn rejects_paths_outside_pages() {
        let root = temp_root("outside");
        for bad in [
            "../x.md",
            "/etc/x.md",
            "pages/../index.md",
            "index.md",
            "pages/a.txt",
        ] {
            let result = apply(
                &root,
                &[change(1, bad, ChangeOp::Create, None, Some("x"))],
                &[],
            );
            assert_eq!(result.expect_err(bad).code(), "wiki_path_invalid", "{bad}");
        }
        assert!(!root.join("index.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_escaping_pages_are_rejected() {
        let root = temp_root("symlink");
        let outside = temp_root("symlink-outside");
        fs::write(outside.join("secret.md"), "secret").expect("write");
        std::os::unix::fs::symlink(outside.join("secret.md"), root.join("pages/link.md"))
            .expect("link");
        std::os::unix::fs::symlink(&outside, root.join("pages/dir")).expect("dirlink");
        let hash = hash_file(&outside.join("secret.md")).expect("hash");
        let update = change(1, "pages/link.md", ChangeOp::Update, hash, Some("pwned"));
        assert_eq!(
            apply(&root, &[update], &[]).expect_err("file").code(),
            "wiki_path_invalid"
        );
        let create = change(2, "pages/dir/new.md", ChangeOp::Create, None, Some("pwned"));
        assert_eq!(
            apply(&root, &[create], &[]).expect_err("dir").code(),
            "wiki_path_invalid"
        );
        assert_eq!(
            fs::read_to_string(outside.join("secret.md")).expect("read"),
            "secret"
        );
        assert!(!outside.join("new.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
        fs::remove_dir_all(&outside).expect("cleanup");
    }

    #[cfg(unix)]
    #[test]
    fn delete_through_symlinked_dir_is_rejected() {
        let root = temp_root("delete-link");
        let outside = temp_root("delete-link-outside");
        fs::write(outside.join("victim.md"), "v").expect("write");
        std::os::unix::fs::symlink(&outside, root.join("pages/dir")).expect("dirlink");
        let hash = hash_file(&outside.join("victim.md")).expect("hash");
        let delete = change(1, "pages/dir/victim.md", ChangeOp::Delete, hash, None);
        assert_eq!(
            apply(&root, &[delete], &[]).expect_err("delete").code(),
            "wiki_path_invalid"
        );
        assert!(outside.join("victim.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
        fs::remove_dir_all(&outside).expect("cleanup");
    }

    #[cfg(unix)]
    #[test]
    fn pages_dir_symlink_is_rejected() {
        let root = temp_root("pages-link");
        let outside = temp_root("pages-link-outside");
        fs::remove_dir_all(root.join("pages")).expect("rm pages");
        std::os::unix::fs::symlink(&outside, root.join("pages")).expect("link");
        let create = change(1, "pages/new/a.md", ChangeOp::Create, None, Some("x"));
        assert_eq!(
            apply(&root, &[create], &[]).expect_err("create").code(),
            "wiki_path_invalid"
        );
        assert!(!outside.join("new").exists());
        fs::remove_file(root.join("pages")).expect("cleanup");
        fs::remove_dir_all(&root).expect("cleanup");
        fs::remove_dir_all(&outside).expect("cleanup");
    }

    #[test]
    fn bad_later_path_writes_nothing() {
        let root = temp_root("atomic");
        let changes = [
            change(1, "pages/a.md", ChangeOp::Create, None, Some("x")),
            change(2, "pages/C:/x.md", ChangeOp::Create, None, Some("x")),
        ];
        assert!(apply(&root, &changes, &[]).is_err());
        assert!(!root.join("pages/a.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn changed_page_becomes_conflict() {
        let root = temp_root("conflict");
        fs::write(root.join("pages/a.md"), "one").expect("write");
        fs::write(root.join("pages/b.md"), "two").expect("write");
        let a_hash = hash_file(&root.join("pages/a.md")).expect("hash");
        let b_hash = hash_file(&root.join("pages/b.md")).expect("hash");
        fs::write(root.join("pages/a.md"), "changed").expect("write");
        let changes = [
            change(1, "pages/a.md", ChangeOp::Update, a_hash, Some("new a")),
            change(2, "pages/b.md", ChangeOp::Update, b_hash, Some("new b")),
        ];
        let decisions = apply(&root, &changes, &[]).expect("apply");
        assert_eq!(
            decisions,
            vec![(1, Decision::Conflict), (2, Decision::Applied)]
        );
        assert_eq!(
            fs::read_to_string(root.join("pages/a.md")).expect("read"),
            "changed"
        );
        assert_eq!(
            fs::read_to_string(root.join("pages/b.md")).expect("read"),
            "new b"
        );
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn reapplying_written_changes_is_applied() {
        let root = temp_root("reapply");
        fs::write(root.join("pages/a.md"), "one").expect("write");
        fs::write(root.join("pages/gone.md"), "bye").expect("write");
        let a_hash = hash_file(&root.join("pages/a.md")).expect("hash");
        let gone_hash = hash_file(&root.join("pages/gone.md")).expect("hash");
        let changes = [
            change(1, "pages/a.md", ChangeOp::Update, a_hash, Some("new a")),
            change(2, "pages/new.md", ChangeOp::Create, None, Some("new")),
            change(3, "pages/gone.md", ChangeOp::Delete, gone_hash, None),
        ];
        let applied = vec![
            (1, Decision::Applied),
            (2, Decision::Applied),
            (3, Decision::Applied),
        ];
        assert_eq!(apply(&root, &changes, &[]).expect("first"), applied);
        // Files written by an earlier attempt are already the wanted result, not conflicts.
        assert_eq!(apply(&root, &changes, &[]).expect("again"), applied);
        assert_eq!(
            fs::read_to_string(root.join("pages/a.md")).expect("read"),
            "new a"
        );
        assert!(!root.join("pages/gone.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn create_over_existing_is_conflict() {
        let root = temp_root("create-existing");
        fs::write(root.join("pages/a.md"), "one").expect("write");
        let decisions = apply(
            &root,
            &[change(1, "pages/a.md", ChangeOp::Create, None, Some("x"))],
            &[],
        )
        .expect("apply");
        assert_eq!(decisions, vec![(1, Decision::Conflict)]);
        assert_eq!(
            fs::read_to_string(root.join("pages/a.md")).expect("read"),
            "one"
        );
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn excluded_change_is_not_written() {
        let root = temp_root("excluded");
        let changes = [
            change(1, "pages/a.md", ChangeOp::Create, None, Some("a")),
            change(2, "pages/b.md", ChangeOp::Create, None, Some("b")),
        ];
        let decisions = apply(&root, &changes, &["pages/a.md".to_owned()]).expect("apply");
        assert_eq!(
            decisions,
            vec![(1, Decision::Excluded), (2, Decision::Applied)]
        );
        assert!(!root.join("pages/a.md").exists());
        assert!(root.join("pages/b.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn apply_creates_nested_and_deletes() {
        let root = temp_root("nested");
        fs::write(root.join("pages/old.md"), "old").expect("write");
        let old = hash_file(&root.join("pages/old.md")).expect("hash");
        let changes = [
            change(
                1,
                "pages/people/kim.md",
                ChangeOp::Create,
                None,
                Some("kim"),
            ),
            change(2, "pages/old.md", ChangeOp::Delete, old, None),
        ];
        let decisions = apply(&root, &changes, &[]).expect("apply");
        assert_eq!(
            decisions,
            vec![(1, Decision::Applied), (2, Decision::Applied)]
        );
        assert!(root.join("pages/people/kim.md").exists());
        assert!(!root.join("pages/old.md").exists());
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn apply_regenerates_index() {
        let root = temp_root("index");
        let changes = [change(
            1,
            "pages/a.md",
            ChangeOp::Create,
            None,
            Some("+++\ntitle = \"Alpha\"\n+++\nbody"),
        )];
        drop(apply(&root, &changes, &[]).expect("apply"));
        let index = fs::read_to_string(root.join("index.md")).expect("index");
        assert!(index.contains("[Alpha](pages/a.md)"), "{index}");
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn hash_file_known_value_and_missing() {
        let root = temp_root("hash");
        fs::write(root.join("pages/a.md"), "abc").expect("write");
        assert_eq!(
            hash_file(&root.join("pages/a.md"))
                .expect("hash")
                .as_deref(),
            Some("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad")
        );
        assert_eq!(hash_file(&root.join("pages/none.md")).expect("hash"), None);
        fs::remove_dir_all(&root).expect("cleanup");
    }

    #[test]
    fn append_log_appends() {
        let root = temp_root("log");
        append_log(&root, "## one\n").expect("log");
        append_log(&root, "## two\n").expect("log");
        assert_eq!(
            fs::read_to_string(root.join("log.md")).expect("read"),
            "## one\n\n## two\n"
        );
        fs::remove_dir_all(&root).expect("cleanup");
    }
}
