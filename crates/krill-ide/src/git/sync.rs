//! Request-scoped Git operations for sharing wiki history between local repositories.

use std::collections::BTreeSet;
use std::ffi::{OsStr, OsString};
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf, absolute};
use std::process::Output;
use std::sync::atomic::{AtomicU64, Ordering};

use super::commit::{NO_HOOKS, commit_all_with_trailer};
use super::{
    GitError, TIMEOUT, capture, checked, checked_output, command, ensure_idle, git_dir, git_path,
    optional_text, path_output, run, toplevel, verify_commit,
};

/// The first Git release supporting a three-way apply into a temporary index.
pub const MIN_GIT: (u32, u32, u32) = (2, 32, 0);

/// Reads the system Git version, ignoring vendor and build suffixes.
///
/// # Errors
///
/// Returns a Git error if Git is unavailable or reports a malformed version.
pub fn version() -> Result<(u32, u32, u32), GitError> {
    let bytes = checked(&std::env::current_dir()?, ["--version"])?;
    let text = String::from_utf8_lossy(&bytes);
    let mut parts = text
        .strip_prefix("git version ")
        .and_then(|value| value.split_ascii_whitespace().next())
        .unwrap_or_default()
        .split('.');
    let mut component = || {
        parts
            .next()
            .and_then(|part| part.parse().ok())
            .ok_or_else(|| GitError::message("unrecognized Git version"))
    };
    Ok((component()?, component()?, component()?))
}

/// Checks that system Git is at least `min`.
///
/// # Errors
///
/// Returns `git_too_old` for an older version, or a Git error if it cannot be read.
pub fn require_version(min: (u32, u32, u32)) -> Result<(), GitError> {
    let (major, minor, patch) = version()?;
    if (major, minor, patch) >= min {
        return Ok(());
    }
    let (required_major, required_minor, required_patch) = min;
    Err(GitError::coded(
        "git_too_old",
        format!(
            "Git {required_major}.{required_minor}.{required_patch} or later is required; found {major}.{minor}.{patch}"
        ),
    ))
}

/// Resolves a revision to an object ID, or returns `None` if it cannot be resolved.
///
/// # Errors
///
/// Returns an error if Git cannot inspect the repository.
pub fn rev_parse(repo: &Path, rev: &str) -> Result<Option<String>, GitError> {
    let object = format!("{rev}^{{object}}");
    optional_text(
        repo,
        [
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &object,
        ],
    )
}

/// Reports whether `sha` resolves to a commit object.
///
/// # Errors
///
/// Returns an error if Git cannot inspect the repository.
pub fn has_commit(repo: &Path, sha: &str) -> Result<bool, GitError> {
    if sha.is_empty() || sha.len() > 64 || !sha.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Ok(false);
    }
    let input = format!("{sha}\n");
    let (output, _) = capture::run_limited(
        command(repo, ["cat-file", "--batch-check=%(objecttype)"]),
        TIMEOUT,
        128,
        Some(input.as_bytes()),
    )?;
    Ok(checked_output(output)?.trim_ascii() == b"commit")
}

/// Reports whether `ancestor` is reachable from `descendant`, including equality.
///
/// # Errors
///
/// Returns an error if either revision is missing or Git cannot walk the commit graph.
pub fn is_ancestor(repo: &Path, ancestor: &str, descendant: &str) -> Result<bool, GitError> {
    let ancestor = verify_commit(repo, ancestor)?;
    let descendant = verify_commit(repo, descendant)?;
    let output = run(
        repo,
        ["merge-base", "--is-ancestor", &ancestor, &descendant],
    )?;
    if output.status.code() == Some(1) {
        return Ok(false);
    }
    checked_output(output).map(|_| true)
}

/// Updates a full ref if it still has `old`. With `None`, the ref must be absent.
///
/// # Errors
///
/// Returns `ref_moved` if the previous value does not match, or a Git error if the
/// ref or object IDs are invalid or the ref cannot be written.
pub fn update_ref(repo: &Path, name: &str, new: &str, old: Option<&str>) -> Result<(), GitError> {
    validate_ref(name)?;
    let new = verify_commit(repo, new)?;
    if old.is_some_and(|value| value.is_empty() || value.contains('\0')) {
        return Err(GitError::message("invalid Git object ID"));
    }
    let input = old.map_or_else(
        || format!("create {name}\0{new}\0"),
        |old| format!("update {name}\0{new}\0{old}\0"),
    );
    let (output, _) = capture::run_limited(
        command(repo, ["update-ref", "--no-deref", "--stdin", "-z"]),
        TIMEOUT,
        capture::STDOUT_LIMIT,
        Some(input.as_bytes()),
    )?;
    if !output.status.success() && ref_mismatch(&output, name) {
        return Err(GitError::coded(
            "ref_moved",
            format!("Git ref {name} changed"),
        ));
    }
    checked_output(output).map(|_| ())
}

fn ref_mismatch(output: &Output, name: &str) -> bool {
    let prefix = format!("fatal: cannot lock ref '{name}': ");
    String::from_utf8_lossy(&output.stderr).lines().any(|line| {
        line.strip_prefix(&prefix).is_some_and(|reason| {
            (reason.starts_with("is at ") && reason.contains(" but expected "))
                || reason == "reference already exists"
                || reason.starts_with("unable to resolve reference ")
        })
    })
}

fn validate_ref(name: &str) -> Result<(), GitError> {
    // Git validates ref names. Disallow refspec syntax and stdin record delimiters first.
    if !name.starts_with("refs/") || name.contains([':', '*', '\0']) {
        return Err(GitError::message(format!(
            "expected a full Git ref: {name}"
        )));
    }
    Ok(())
}

/// Writes an incremental bundle of full ref names, excluding commits reachable from `not`.
///
/// Git omits refs whose tips are covered by the exclusions. Keep such tips out of the
/// excluded history when the peer needs the ref name itself. Returns `false` when Git
/// has no references to send. File paths are relative to the caller.
///
/// # Errors
///
/// Returns a Git error if a revision is invalid or Git cannot write the file.
pub fn bundle_create(
    repo: &Path,
    out: &Path,
    refs: &[&str],
    not: &[&str],
) -> Result<bool, GitError> {
    if refs.is_empty() {
        return Ok(false);
    }
    for name in refs {
        validate_ref(name)?;
    }
    let out = absolute(out)?;
    let out = git_path(&out);
    let exclusions = not
        .iter()
        .map(|revision| verify_commit(repo, revision))
        .collect::<Result<Vec<_>, _>>()?;
    let args = [OsStr::new("bundle"), OsStr::new("create"), out.as_os_str()]
        .into_iter()
        .chain(refs.iter().map(OsStr::new))
        .chain([OsStr::new("--not")])
        .chain(exclusions.iter().map(OsStr::new))
        .chain([OsStr::new("--")]);
    let output = run(repo, args)?;
    if !output.status.success()
        && output.stderr.trim_ascii() == b"fatal: Refusing to create empty bundle."
    {
        return Ok(false);
    }
    checked_output(output).map(|_| true)
}

/// Verifies the bundle header and prerequisites against `repo`.
///
/// # Errors
///
/// Returns an error if Git cannot read the bundle or required commits are missing.
pub fn bundle_verify(repo: &Path, file: &Path) -> Result<(), GitError> {
    let file = absolute(file)?;
    checked(
        repo,
        [
            OsStr::new("bundle"),
            OsStr::new("verify"),
            git_path(&file).as_os_str(),
        ],
    )
    .map(|_| ())
}

/// Imports a bundle and atomically updates the explicitly mapped full destination refs.
///
/// Pass staging refs as destinations. This can replace their previous values.
///
/// # Errors
///
/// Returns an error if the bundle cannot be imported or any mapping cannot be updated.
pub fn bundle_fetch(
    repo: &Path,
    file: &Path,
    mapping: &[(String, String)],
) -> Result<(), GitError> {
    if mapping.is_empty() {
        return Ok(());
    }
    let mut refspecs = Vec::new();
    for (source, dest) in mapping {
        validate_ref(source)?;
        validate_ref(dest)?;
        refspecs.push(format!("+{source}:{dest}"));
    }
    let file = absolute(file)?;
    if !fs::metadata(&file)?.is_file() {
        return Err(GitError::message("expected a Git bundle file"));
    }
    let args = [
        "-c",
        "protocol.allow=never",
        "-c",
        "protocol.file.allow=always",
        "fetch",
        "--atomic",
        "--no-tags",
        "--no-prune",
        "--no-write-fetch-head",
        "--no-auto-gc",
        "--no-recurse-submodules",
        "--refmap=",
        "--",
    ];
    checked(
        repo,
        args.into_iter()
            .map(OsStr::new)
            .chain([git_path(&file).as_os_str()])
            .chain(refspecs.iter().map(OsStr::new)),
    )
    .map(|_| ())
}

/// Adds a linked worktree with detached HEAD at `commit`.
///
/// # Errors
///
/// Returns an error if the commit is missing or Git cannot create the worktree.
pub fn worktree_add_detached(repo: &Path, path: &Path, commit: &str) -> Result<(), GitError> {
    let commit = verify_commit(repo, commit)?;
    let path = absolute(path)?;
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    checked(
        repo,
        ["-c", &hooks, "worktree", "add", "--detach", "--"]
            .into_iter()
            .map(OsStr::new)
            .chain([git_path(&path).as_os_str(), OsStr::new(&commit)]),
    )
    .map(|_| ())
}

/// Moves a worktree to a detached commit using Git's dirty-file checks.
///
/// # Errors
///
/// Returns an error if the commit is missing or Git cannot switch without losing edits.
pub fn checkout_detached(worktree: &Path, commit: &str) -> Result<(), GitError> {
    let commit = verify_commit(worktree, commit)?;
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    checked(
        worktree,
        [
            "-c",
            &hooks,
            "checkout",
            "--detach",
            "--no-overwrite-ignore",
            &commit,
            "--",
        ],
    )
    .map(|_| ())
}

/// Refreshes the selected paths in the index and worktree while leaving HEAD where it is.
///
/// Exclude dirty paths that must be preserved. Paths absent from `commit` are removed.
///
/// # Errors
///
/// Returns an error if the commit or paths cannot be checked out.
pub fn checkout_paths(worktree: &Path, commit: &str, paths: &[&str]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Ok(());
    }
    let root = toplevel(worktree)?;
    let commit = verify_commit(&root, commit)?;
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    checked(
        &root,
        [
            "--literal-pathspecs",
            "-c",
            &hooks,
            "checkout",
            "--no-overlay",
            &commit,
            "--",
        ]
        .into_iter()
        .chain(paths.iter().copied()),
    )
    .map(|_| ())
}

const PATCH_DIFF: [&str; 13] = [
    "-c",
    "diff.relative=false",
    "diff",
    "--cached",
    "--binary",
    "--full-index",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--no-renames",
    "--submodule=short",
    "--src-prefix=a/",
    "--dst-prefix=b/",
];

/// Builds a Git patch of tracked and non-ignored worktree files relative to `base`.
///
/// # Errors
///
/// Returns an error if Git cannot read the files or the patch exceeds 1 MiB.
pub fn diff_patch(worktree: &Path, base: &str) -> Result<Vec<u8>, GitError> {
    let root = toplevel(worktree)?;
    let base = verify_commit(&root, base)?;
    let index = TempIndex::copy(&root)?;
    let _output = checked_output(index.run(&root, ["add", "-A"])?)?;
    let output = index.run(&root, PATCH_DIFF.into_iter().chain([base.as_str(), "--"]))?;
    checked_output(output)
}

/// The result of applying a patch to the current worktree.
#[derive(Debug, PartialEq, Eq)]
pub enum ApplyOutcome {
    /// All changes were staged and applied.
    Clean,
    /// The listed paths conflict. The worktree and its index were left untouched.
    Conflict(Vec<String>),
}

/// Stages and applies a three-way patch without writing conflicts to the worktree.
///
/// # Errors
///
/// Returns an error for malformed patches, dirty affected paths, or Git I/O failures.
pub fn apply_3way(worktree: &Path, patch: &Path) -> Result<ApplyOutcome, GitError> {
    let root = toplevel(worktree)?;
    ensure_idle(&root)?;
    let patch = absolute(patch)?;
    let index = TempIndex::copy(&root)?;
    let before = path_output(checked_output(index.run(&root, ["write-tree"])?)?)?;
    let result = index.apply(&root, &patch)?;
    if !result.status.success() {
        let mut conflicts = index.conflicts(&root)?;
        conflicts.extend(patch_conflicts(&root, &patch, &result)?);
        if conflicts.is_empty() {
            return Err(GitError::from_output(&result));
        }
        conflicts.sort_unstable();
        conflicts.dedup();
        return Ok(ApplyOutcome::Conflict(conflicts));
    }
    // Replay the merged delta without three-way fallback. Git then checks the
    // live index and worktree before writing rather than ever leaving conflicts.
    let merged = index.0.join("merged.patch");
    let mut output_file = OsString::from("--output=");
    output_file.push(git_path(&merged).as_os_str());
    let args = PATCH_DIFF.into_iter().map(OsStr::new).chain([
        output_file.as_os_str(),
        OsStr::new(before.trim_end()),
        OsStr::new("--"),
    ]);
    let _output = checked_output(index.run(&root, args)?)?;
    if fs::metadata(&merged)?.len() != 0 {
        let _output = checked(
            &root,
            ["apply", "--index", "--whitespace=nowarn", "--"]
                .into_iter()
                .map(OsStr::new)
                .chain([git_path(&merged).as_os_str()]),
        )?;
    }
    Ok(ApplyOutcome::Clean)
}

fn patch_conflicts(
    worktree: &Path,
    patch: &Path,
    result: &Output,
) -> Result<Vec<String>, GitError> {
    // A modify/delete or file-type conflict can fail before Git writes unmerged index entries.
    const REASONS: [&str; 4] = [
        "does not exist in index",
        "already exists in index",
        "wrong type",
        "patch does not apply",
    ];
    let stderr = String::from_utf8_lossy(&result.stderr).replace("\r\n", "\n");
    if !REASONS.iter().any(|reason| stderr.contains(reason)) {
        return Ok(Vec::new());
    }
    let output = checked(
        worktree,
        ["apply", "--numstat", "-z", "--"]
            .into_iter()
            .map(OsStr::new)
            .chain([git_path(patch).as_os_str()]),
    )?;
    // Read paths from Git's NUL-delimited records, since spaces and newlines can be in a path.
    let records = path_output(output)?;
    Ok(records
        .split_terminator('\0')
        .filter_map(|record| record.splitn(3, '\t').nth(2))
        .filter(|path| {
            REASONS
                .iter()
                .any(|reason| stderr.contains(&format!("error: {path}: {reason}\n")))
                || stderr.contains(&format!("Applied patch to '{path}' with conflicts.\n"))
        })
        .map(str::to_owned)
        .collect())
}

struct TempIndex(PathBuf);

impl TempIndex {
    fn copy(worktree: &Path) -> Result<Self, GitError> {
        static NEXT: AtomicU64 = AtomicU64::new(0);
        let admin = git_dir(worktree)?;
        let index = loop {
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let dir = admin.join(format!("krill-index-{}-{id}", std::process::id()));
            match fs::create_dir(&dir) {
                Ok(()) => break Self(dir),
                Err(error) if error.kind() == ErrorKind::AlreadyExists => {}
                Err(error) => return Err(error.into()),
            }
        };
        match fs::copy(admin.join("index"), index.0.join("index")) {
            Ok(_) => Ok(index),
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(index),
            Err(error) => Err(error.into()),
        }
    }

    fn run(
        &self,
        worktree: &Path,
        args: impl IntoIterator<Item = impl AsRef<OsStr>>,
    ) -> Result<Output, GitError> {
        let path = self.0.join("index");
        let mut command = command(worktree, args);
        let _command = command.env("GIT_INDEX_FILE", git_path(&path).as_os_str());
        Ok(capture::run(command, TIMEOUT)?)
    }

    fn conflicts(&self, worktree: &Path) -> Result<Vec<String>, GitError> {
        let output = self.run(worktree, ["ls-files", "--unmerged", "-z"])?;
        let records = path_output(checked_output(output)?)?;
        let mut paths = records
            .split_terminator('\0')
            .map(|record| {
                record
                    .split_once('\t')
                    .map(|(_, path)| path.to_owned())
                    .ok_or_else(|| GitError::message("invalid Git conflict record"))
            })
            .collect::<Result<Vec<_>, _>>()?;
        paths.dedup();
        Ok(paths)
    }

    fn apply(&self, worktree: &Path, patch: &Path) -> Result<Output, GitError> {
        // Older versions can report a binary conflict even when the preimage matches.
        let patch = git_path(patch);
        let direct = ["apply", "--cached", "--whitespace=nowarn", "--"];
        let output = self.run(
            worktree,
            direct
                .into_iter()
                .map(OsStr::new)
                .chain([patch.as_os_str()]),
        )?;
        if output.status.success() {
            return Ok(output);
        }
        self.run(
            worktree,
            ["apply", "--cached", "--3way", "--whitespace=nowarn", "--"]
                .into_iter()
                .map(OsStr::new)
                .chain([patch.as_os_str()]),
        )
    }
}

impl Drop for TempIndex {
    fn drop(&mut self) {
        let _removed = fs::remove_dir_all(&self.0);
    }
}

/// Renames a local branch, preserving any preexisting destination branch.
///
/// # Errors
///
/// Returns an error if the source does not exist or Git cannot rename it.
pub fn rename_branch(repo: &Path, from: &str, to: &str) -> Result<(), GitError> {
    checked(repo, ["branch", "-m", "--", from, to]).map(|_| ())
}

/// Commits all worktree changes, optionally adding a Git trailer.
///
/// Returns the commit ID, or `None` for a clean worktree.
///
/// # Errors
///
/// Returns an error if the worktree is busy or Git cannot stage or commit the changes.
pub fn commit_with_trailer(
    worktree: &Path,
    message: &str,
    trailer: Option<(&str, &str)>,
) -> Result<Option<String>, GitError> {
    let root = toplevel(worktree)?;
    ensure_idle(&root)?;
    commit_all_with_trailer(&root, message, trailer)
}

/// Lists changed paths between two committed trees, or all paths when no base is given.
///
/// Renames are reported as a removal and an addition.
///
/// # Errors
///
/// Returns an error if Git cannot compare the revisions or decode the paths.
pub fn changed_paths(repo: &Path, from: Option<&str>, to: &str) -> Result<Vec<String>, GitError> {
    let to = verify_commit(repo, to)?;
    let output = if let Some(from) = from {
        let from = verify_commit(repo, from)?;
        checked(
            repo,
            [
                "diff-tree",
                "--no-commit-id",
                "--name-only",
                "--no-renames",
                "--no-relative",
                "--ignore-submodules=none",
                "-r",
                "-z",
                &from,
                &to,
                "--",
            ],
        )?
    } else {
        checked(
            repo,
            ["ls-tree", "--full-tree", "-r", "--name-only", "-z", &to],
        )?
    };
    let records = path_output(output)?;
    Ok(records.split_terminator('\0').map(str::to_owned).collect())
}

/// Lists full ref names and object IDs under the given prefixes, with an explicit count cap.
///
/// # Errors
///
/// Returns an error if Git cannot list the refs or if the limit would truncate the result.
pub fn list_refs(
    repo: &Path,
    prefixes: &[&str],
    limit: usize,
) -> Result<Vec<(String, String)>, GitError> {
    for prefix in prefixes {
        validate_ref(prefix)?;
    }
    let count = format!("--count={}", limit.saturating_add(1));
    let args = ["for-each-ref", "--format=%(objectname) %(refname)", &count]
        .into_iter()
        .chain(prefixes.iter().copied());
    let output = checked(repo, args)?;
    parse_ref_list(&output, limit)
}

/// Lists the full ref names and object IDs carried in a bundle.
///
/// # Errors
///
/// Returns an error if Git cannot read the bundle, or the header exceeds the count cap.
pub fn bundle_refs(
    repo: &Path,
    file: &Path,
    limit: usize,
) -> Result<Vec<(String, String)>, GitError> {
    let file = absolute(file)?;
    let output = checked(
        repo,
        [
            OsStr::new("bundle"),
            OsStr::new("list-heads"),
            git_path(&file).as_os_str(),
        ],
    )?;
    parse_ref_list(&output, limit)
}

fn parse_ref_list(output: &[u8], limit: usize) -> Result<Vec<(String, String)>, GitError> {
    let text = std::str::from_utf8(output).map_err(|error| GitError::message(error.to_string()))?;
    let mut refs = Vec::new();
    for line in text.lines() {
        if refs.len() == limit {
            return Err(GitError::message("too many Git refs"));
        }
        let (oid, name) = line
            .split_once(' ')
            .ok_or_else(|| GitError::message("invalid ref listing"))?;
        refs.push((name.into(), oid.into()));
    }
    Ok(refs)
}

/// Reads one exact blob from a commit, with an explicit byte cap.
///
/// # Errors
///
/// Returns an error if Git fails or the path is larger than the limit.
pub fn read_blob(
    repo: &Path,
    commit: &str,
    path: &str,
    limit: usize,
) -> Result<Option<Vec<u8>>, GitError> {
    let commit = verify_commit(repo, commit)?;
    let Some(blob) = optional_text(
        repo,
        [
            "rev-parse",
            "--verify",
            "--quiet",
            "--end-of-options",
            &format!("{commit}:{path}"),
        ],
    )?
    else {
        return Ok(None);
    };
    let (output, truncated) = capture::run_limited(
        command(repo, ["cat-file", "blob", &blob]),
        TIMEOUT,
        limit,
        None,
    )?;
    if truncated {
        return Err(GitError::message("Git blob exceeds the read limit"));
    }
    checked_output(output).map(Some)
}

/// Deletes temporary full ref names in one transaction.
///
/// # Errors
///
/// Returns an error if Git cannot delete the refs.
pub fn delete_refs(repo: &Path, names: &[&str]) -> Result<(), GitError> {
    use std::fmt::Write as _;

    if names.is_empty() {
        return Ok(());
    }
    let mut input = String::new();
    for name in names {
        validate_ref(name)?;
        write!(input, "delete {name}\0\0").map_err(|error| GitError::message(error.to_string()))?;
    }
    let (output, _) = capture::run_limited(
        command(repo, ["update-ref", "--no-deref", "--stdin", "-z"]),
        TIMEOUT,
        capture::STDOUT_LIMIT,
        Some(input.as_bytes()),
    )?;
    checked_output(output).map(|_| ())
}

#[cfg(test)]
mod session_helpers_tests {
    use std::fs;
    use std::path::Path;

    use super::{
        bundle_create, bundle_refs, checked, delete_refs, list_refs, read_blob, rev_parse,
    };

    #[test]
    fn sync_lists_capped_refs_and_reads_only_the_requested_blob() {
        let repo = std::env::temp_dir().join(format!("krill-sync-helpers-{}", std::process::id()));
        fs::create_dir(&repo).unwrap();
        let result = std::panic::catch_unwind(|| exercise(&repo));
        fs::remove_dir_all(&repo).unwrap();
        result.unwrap();
    }

    fn exercise(repo: &Path) {
        const MAIN: &str = "refs/heads/main";
        const TEST: &str = "refs/krill/incoming/test";
        let _output = checked(repo, ["init", "-b", "main"]).unwrap();
        fs::write(repo.join("page.md"), "fixture").unwrap();
        let _output = checked(repo, ["add", "page.md"]).unwrap();
        let _output = checked(
            repo,
            [
                "-c",
                "user.name=Test",
                "-c",
                "user.email=test@example.invalid",
                "commit",
                "-m",
                "seed",
            ],
        )
        .unwrap();
        let tip = rev_parse(repo, MAIN).unwrap().unwrap();
        assert_eq!(
            list_refs(repo, &[MAIN], 1).unwrap(),
            [(MAIN.into(), tip.clone())]
        );
        assert!(list_refs(repo, &[MAIN], 0).is_err());
        assert_eq!(
            read_blob(repo, &tip, "page.md", 7).unwrap(),
            Some(b"fixture".to_vec())
        );
        assert!(read_blob(repo, &tip, "page.md", 6).is_err());
        assert_eq!(read_blob(repo, &tip, "missing", 100).unwrap(), None);
        let file = repo.join("sample.bundle");
        assert!(bundle_create(repo, &file, &[MAIN], &[]).unwrap());
        assert_eq!(bundle_refs(repo, &file, 1).unwrap(), [(MAIN.into(), tip)]);
        assert!(bundle_refs(repo, &file, 0).is_err());
        let _output = checked(repo, ["update-ref", TEST, MAIN]).unwrap();
        delete_refs(repo, &[TEST]).unwrap();
        assert_eq!(rev_parse(repo, TEST).unwrap(), None);
        assert!(rev_parse(repo, MAIN).unwrap().is_some());
    }
}

/// Writes a parentless, empty commit without changing any ref or checkout.
///
/// # Errors
///
/// Returns a Git error if the objects cannot be written.
pub fn create_empty_host_commit(repo: &Path) -> Result<String, GitError> {
    let tree = path_output(checked(repo, ["mktree"])?)?;
    let commit = checked(
        repo,
        [
            "-c",
            "user.name=krill",
            "-c",
            "user.email=krill@localhost",
            "-c",
            "commit.gpgsign=false",
            "commit-tree",
            tree.trim(),
            "-m",
            "호스트 위키 시작",
        ],
    )?;
    Ok(path_output(commit)?.trim().to_owned())
}

/// Commits only the given literal paths in a detached host worktree.
///
/// Other staged work stays staged. An unchanged selection returns `None`.
///
/// # Errors
///
/// Returns a Git error if a path is invalid, the worktree is attached or busy, or
/// Git cannot stage or commit the selected files.
pub fn commit_host_paths(
    worktree: &Path,
    message: &str,
    paths: &[&str],
) -> Result<Option<String>, GitError> {
    if paths.is_empty() {
        return Ok(None);
    }
    let root = toplevel(worktree)?;
    ensure_idle(&root)?;
    if super::current_branch(&root)?.is_some() {
        return Err(GitError::message("host worktree must have detached HEAD"));
    }
    let mut pathspec = Vec::new();
    for path in paths {
        if !super::status::relative_file(Path::new(path)) || path.contains('\0') {
            return Err(GitError::message("invalid host worktree path"));
        }
        if pathspec.len() + path.len() + 1 > capture::STDOUT_LIMIT {
            return Err(GitError::message("host path selection exceeds 1 MiB"));
        }
        pathspec.extend_from_slice(path.as_bytes());
        pathspec.push(0);
    }
    let options = ["--pathspec-from-file=-", "--pathspec-file-nul"];
    let add = command(
        &root,
        ["--literal-pathspecs", "add", "-A", "-f"]
            .into_iter()
            .chain(options),
    );
    let (output, _) = capture::run_limited(add, TIMEOUT, capture::STDOUT_LIMIT, Some(&pathspec))?;
    let _added = checked_output(output)?;
    let selected: BTreeSet<_> = paths.iter().map(|path| path.as_bytes()).collect();
    let staged = checked(
        &root,
        [
            "diff",
            "--cached",
            "--name-only",
            "--no-renames",
            "--no-ext-diff",
            "-z",
            "--",
        ],
    )?;
    if !staged
        .split(|&byte| byte == 0)
        .any(|file| selected.contains(file))
    {
        return Ok(None);
    }
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    let args = [
        "--literal-pathspecs",
        "-c",
        "user.name=krill",
        "-c",
        "user.email=krill@localhost",
        "-c",
        "commit.gpgsign=false",
        "-c",
        &hooks,
        "commit",
        "--only",
        "--quiet",
        "-m",
        message,
    ];
    let commit = command(&root, args.into_iter().chain(options));
    let (output, _) =
        capture::run_limited(commit, TIMEOUT, capture::STDOUT_LIMIT, Some(&pathspec))?;
    let _committed = checked_output(output)?;
    super::head(&root).map(Some)
}

/// The first-parent identity and subject of a commit in a divergent history.
pub struct HistoryCommit {
    /// Commit object ID.
    pub id: String,
    /// First parent, if the commit is a root.
    pub parent: Option<String>,
    /// Single-line commit subject.
    pub subject: String,
}

/// Reads at most `limit` first-parent commits on `tip` that are absent from `base`, newest first.
///
/// # Errors
///
/// Returns an error on an invalid commit, invalid Git output, or output beyond the Git limit.
pub fn divergent_history(
    repo: &Path,
    base: &str,
    tip: &str,
    limit: usize,
) -> Result<Vec<HistoryCommit>, GitError> {
    let base = verify_commit(repo, base)?;
    let tip = verify_commit(repo, tip)?;
    let output = checked(
        repo,
        [
            "log",
            "--first-parent",
            "-z",
            "--format=%H%x00%P%x00%s",
            &format!("--max-count={limit}"),
            &format!("{base}..{tip}"),
            "--",
        ],
    )?;
    let history = path_output(output)?;
    let mut fields = history.split_terminator('\0');
    let mut commits = Vec::new();
    while let Some(id) = fields.next() {
        let parents = fields
            .next()
            .ok_or_else(|| GitError::message("missing commit parents"))?;
        let subject = fields
            .next()
            .ok_or_else(|| GitError::message("missing commit subject"))?;
        commits.push(HistoryCommit {
            id: id.into(),
            parent: parents.split_ascii_whitespace().next().map(str::to_owned),
            subject: subject.into(),
        });
    }
    Ok(commits)
}

/// Counts the commits reachable from `tip` but absent from `base`.
///
/// # Errors
///
/// Returns an error if Git cannot read the history or returns an invalid count.
pub fn divergent_count(repo: &Path, base: &str, tip: &str) -> Result<u64, GitError> {
    let base = verify_commit(repo, base)?;
    let tip = verify_commit(repo, tip)?;
    let output = checked(
        repo,
        ["rev-list", "--count", &format!("{base}..{tip}"), "--"],
    )?;
    path_output(output)?
        .trim()
        .parse()
        .map_err(|_| GitError::message("invalid commit count"))
}

/// Returns the latest inherited shared wiki batch date recorded in a Git trailer.
///
/// # Errors
///
/// Returns an error if Git cannot read the current shared history.
pub fn last_batch_trailer(repo: &Path, tip: &str) -> Result<Option<String>, GitError> {
    let tip = verify_commit(repo, tip)?;
    let output = checked(
        repo,
        [
            "log",
            "--first-parent",
            "--max-count=1",
            "--grep=^Krill-Last-Batch:",
            "--format=%(trailers:key=Krill-Last-Batch,valueonly,unfold)",
            &tip,
            "--",
        ],
    )?;
    let output = path_output(output)?;
    let value = output.trim();
    Ok((!value.is_empty()).then(|| value.to_owned()))
}

/// Builds a binary-capable patch between two commits restricted to literal paths.
///
/// # Errors
///
/// Returns an error on an invalid revision or when the patch exceeds the Git output limit.
pub fn committed_patch(
    repo: &Path,
    base: &str,
    tip: &str,
    paths: &[String],
) -> Result<Vec<u8>, GitError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let base = verify_commit(repo, base)?;
    let tip = verify_commit(repo, tip)?;
    checked(
        repo,
        ["--literal-pathspecs"]
            .into_iter()
            .chain(
                PATCH_DIFF
                    .into_iter()
                    .filter(|option| *option != "--cached"),
            )
            .chain([base.as_str(), tip.as_str(), "--"])
            .chain(paths.iter().map(String::as_str)),
    )
}

#[cfg(test)]
mod host_commit_tests {
    use std::fs;
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::{changed_paths, checkout_detached, commit_host_paths, create_empty_host_commit};
    use crate::git::commit::{commit_all, init_if_missing};
    use crate::git::{checked, head, stage};

    struct Repo(PathBuf);

    impl Repo {
        fn new() -> Self {
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("khost-git-{}-{id}", std::process::id()));
            fs::create_dir(&path).unwrap();
            assert!(init_if_missing(&path).unwrap());
            // Runner-wide autocrlf would rewrite checked-out bytes on Windows.
            let _config = checked(&path, ["config", "core.autocrlf", "false"]).unwrap();
            fs::write(path.join("draft.md"), "original\n").unwrap();
            let _head = commit_all(&path, "initial").unwrap().unwrap();
            Self(path)
        }
    }

    impl Drop for Repo {
        fn drop(&mut self) {
            let _removed = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn empty_host_commit_has_no_parent_or_paths_and_keeps_head() {
        let repo = Repo::new();
        let before = head(&repo.0).unwrap();
        let empty = create_empty_host_commit(&repo.0).unwrap();
        assert_eq!(
            changed_paths(&repo.0, None, &empty).unwrap(),
            Vec::<String>::new()
        );
        let parents = checked(&repo.0, ["rev-list", "--parents", "-1", &empty]).unwrap();
        assert_eq!(parents.trim_ascii(), empty.as_bytes());
        assert_eq!(head(&repo.0).unwrap(), before);
    }

    #[test]
    fn host_commit_ignores_other_staged_changes() {
        let repo = Repo::new();
        let before = head(&repo.0).unwrap();
        checkout_detached(&repo.0, &before).unwrap();
        fs::write(repo.0.join("draft.md"), "staged\n").unwrap();
        stage(&repo.0, &["draft.md".into()]).unwrap();
        fs::write(repo.0.join("facts.md"), "generated\n").unwrap();
        let generated = commit_host_paths(&repo.0, "facts", &["facts.md"])
            .unwrap()
            .unwrap();
        assert_eq!(
            changed_paths(&repo.0, Some(&before), &generated).unwrap(),
            ["facts.md"]
        );
        assert_eq!(
            checked(&repo.0, ["diff", "--cached", "--name-only"]).unwrap(),
            b"draft.md\n"
        );
        assert_eq!(
            commit_host_paths(&repo.0, "unchanged", &["facts.md"]).unwrap(),
            None
        );
        assert_eq!(head(&repo.0).unwrap(), generated);
        fs::remove_file(repo.0.join("facts.md")).unwrap();
        let removed = commit_host_paths(&repo.0, "remove", &["facts.md"])
            .unwrap()
            .unwrap();
        assert_eq!(
            changed_paths(&repo.0, Some(&generated), &removed).unwrap(),
            ["facts.md"]
        );
    }

    #[test]
    fn divergent_history_stops_at_the_range_and_limit() {
        let repo = Repo::new();
        let base = head(&repo.0).unwrap();
        fs::write(repo.0.join("draft.md"), "middle\n").unwrap();
        let parent = commit_all(&repo.0, "middle").unwrap().unwrap();
        fs::write(repo.0.join("draft.md"), "final\n").unwrap();
        let tip = commit_all(&repo.0, "last").unwrap().unwrap();
        let history = super::divergent_history(&repo.0, &base, &tip, 1).unwrap();
        assert_eq!(history.len(), 1);
        let commit = history.first().unwrap();
        assert_eq!(commit.id, tip);
        assert_eq!(commit.parent.as_deref(), Some(parent.as_str()));
        assert_eq!(commit.subject, "last");
        assert_eq!(super::divergent_count(&repo.0, &base, &tip).unwrap(), 2);
        assert!(
            super::divergent_history(&repo.0, &tip, &tip, 1)
                .unwrap()
                .is_empty()
        );
    }

    #[test]
    fn replica_patch_uses_literal_paths_and_preserves_existing_stage() {
        let repo = Repo::new();
        let before = head(&repo.0).unwrap();
        fs::write(repo.0.join("draft.md"), "staged\n").unwrap();
        stage(&repo.0, &["draft.md".into()]).unwrap();
        let file = "source[1].md";
        fs::write(repo.0.join(file), "new\n").unwrap();
        let patch = super::diff_patch_paths(&repo.0, &before, &[file]).unwrap();
        let patch_file = super::git_dir(&repo.0).unwrap().join("replica.patch");
        fs::write(&patch_file, patch).unwrap();
        assert_eq!(super::patch_paths(&repo.0, &patch_file).unwrap(), [file]);
        assert_eq!(
            checked(&repo.0, ["diff", "--cached", "--name-only"]).unwrap(),
            b"draft.md\n"
        );
    }

    #[test]
    fn advance_detached_head_keeps_deferred_worktree_files() {
        let repo = Repo::new();
        let before = head(&repo.0).unwrap();
        fs::write(repo.0.join("draft.md"), "owner\n").unwrap();
        let new = commit_all(&repo.0, "owner edit").unwrap().unwrap();
        let scratch = super::git_dir(&repo.0).unwrap().join("scratch");
        super::worktree_add_detached(&repo.0, &scratch, &before).unwrap();
        fs::write(scratch.join("draft.md"), "replica\n").unwrap();
        super::reset_index_paths(&scratch, &new, &["draft.md"]).unwrap();
        super::advance_detached_head(&scratch, &before, &new).unwrap();
        assert_eq!(head(&scratch).unwrap(), new);
        assert_eq!(fs::read(scratch.join("draft.md")).unwrap(), b"replica\n");
        assert_eq!(
            super::tree_paths(&repo.0, &new, "draft.md").unwrap(),
            ["draft.md"]
        );
        assert!(super::advance_detached_head(&repo.0, &before, &new).is_err());
        super::remove_scratch_worktree(&repo.0, &scratch).unwrap();
        assert!(!scratch.exists());
    }

    #[test]
    fn patch_preview_materializes_only_affected_files() {
        let repo = Repo::new();
        fs::write(repo.0.join("unrelated.md"), "unrelated\n").unwrap();
        let base = commit_all(&repo.0, "seed").unwrap().unwrap();
        let scratch = super::git_dir(&repo.0).unwrap().join("preview");
        super::worktree_add_patch_preview(&repo.0, &scratch, &base, &["draft.md", "new.md"])
            .unwrap();
        assert_eq!(fs::read(scratch.join("draft.md")).unwrap(), b"original\n");
        assert!(!scratch.join("new.md").exists());
        assert!(!scratch.join("unrelated.md").exists());
        super::remove_scratch_worktree(&repo.0, &scratch).unwrap();
    }
}

/// Builds a bounded patch for just the selected worktree files.
///
/// # Errors
/// Returns an error if Git cannot read the paths or the patch exceeds 1 MiB.
pub fn diff_patch_paths(worktree: &Path, base: &str, paths: &[&str]) -> Result<Vec<u8>, GitError> {
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let root = toplevel(worktree)?;
    let base = verify_commit(&root, base)?;
    let index = TempIndex::copy(&root)?;
    for path in paths {
        if !super::status::relative_file(Path::new(path)) || path.contains('\0') {
            return Err(GitError::message("invalid patch path"));
        }
    }
    let _added = checked_output(
        index.run(
            &root,
            ["--literal-pathspecs", "add", "-A", "--"]
                .into_iter()
                .chain(paths.iter().copied()),
        )?,
    )?;
    let args = ["--literal-pathspecs"]
        .into_iter()
        .chain(PATCH_DIFF)
        .chain([base.as_str(), "--"])
        .chain(paths.iter().copied());
    checked_output(index.run(&root, args)?)
}

/// Lists a patch's literal affected paths without applying it.
///
/// # Errors
/// Returns an error for a malformed patch, a rename, or non-UTF-8 paths.
pub fn patch_paths(repo: &Path, patch: &Path) -> Result<Vec<String>, GitError> {
    let patch = absolute(patch)?;
    let output = checked(
        repo,
        ["apply", "--numstat", "-z", "--"]
            .into_iter()
            .map(OsStr::new)
            .chain([git_path(&patch).as_os_str()]),
    )?;
    let output = path_output(output)?;
    output
        .split_terminator('\0')
        .map(|record| {
            record
                .splitn(3, '\t')
                .nth(2)
                .filter(|path| !path.is_empty())
                .map(str::to_owned)
                .ok_or_else(|| GitError::message("invalid patch path record"))
        })
        .collect()
}

/// Moves only a detached HEAD after the caller refreshed the selected checkout paths.
///
/// # Errors
/// Returns an error if HEAD is attached, busy, or no longer matches `old`.
pub fn advance_detached_head(worktree: &Path, old: &str, new: &str) -> Result<(), GitError> {
    let root = toplevel(worktree)?;
    ensure_idle(&root)?;
    if super::current_branch(&root)?.is_some() {
        return Err(GitError::message("expected a detached worktree"));
    }
    let new = verify_commit(&root, new)?;
    let old = verify_commit(&root, old)?;
    checked(&root, ["update-ref", "--no-deref", "HEAD", &new, &old]).map(|_| ())
}

/// Removes an isolated scratch worktree created for checking a patch.
///
/// # Errors
/// Returns an error if Git cannot remove the registration or worktree.
pub fn remove_scratch_worktree(repo: &Path, worktree: &Path) -> Result<(), GitError> {
    let worktree = absolute(worktree)?;
    checked(
        repo,
        ["worktree", "remove", "--force", "--"]
            .into_iter()
            .map(OsStr::new)
            .chain([git_path(&worktree).as_os_str()]),
    )
    .map(|_| ())
}

/// Lists committed file names below one literal directory.
///
/// # Errors
/// Returns an error for an invalid commit, undecodable path, or more than 1 MiB of names.
pub fn tree_paths(repo: &Path, commit: &str, directory: &str) -> Result<Vec<String>, GitError> {
    let commit = verify_commit(repo, commit)?;
    let output = checked(
        repo,
        [
            "--literal-pathspecs",
            "ls-tree",
            "-r",
            "-z",
            "--name-only",
            &commit,
            "--",
            directory,
        ],
    )?;
    Ok(path_output(output)?
        .split_terminator('\0')
        .map(str::to_owned)
        .collect())
}

/// Updates the selected index paths from a commit without changing working files.
///
/// # Errors
/// Returns an error if Git cannot restore a selected path.
pub fn reset_index_paths(worktree: &Path, commit: &str, paths: &[&str]) -> Result<(), GitError> {
    if paths.is_empty() {
        return Ok(());
    }
    let commit = verify_commit(worktree, commit)?;
    let args = ["--literal-pathspecs", "reset", &commit, "--"];
    checked(worktree, args.into_iter().chain(paths.iter().copied())).map(|_| ())
}

/// Returns paths whose index or working contents differ from HEAD, including both sides of moves.
/// # Errors
/// Returns an error if status output is invalid or exceeds 1 MiB.
pub fn replica_dirty_paths(worktree: &Path) -> Result<BTreeSet<String>, GitError> {
    let output = checked(
        worktree,
        [
            "status",
            "--porcelain",
            "-z",
            "--no-renames",
            "--untracked-files=all",
        ],
    )?;
    path_output(output)?
        .split_terminator('\0')
        .map(|entry| {
            entry
                .get(3..)
                .map(str::to_owned)
                .ok_or_else(|| GitError::message("invalid replica status"))
        })
        .collect()
}

/// Returns working paths changed since the index state, including non-ignored new files.
/// # Errors
/// Returns an error if Git cannot inspect the files or the list exceeds 1 MiB.
pub fn unstaged_paths(worktree: &Path) -> Result<BTreeSet<String>, GitError> {
    let output = checked(
        worktree,
        [
            "ls-files",
            "--modified",
            "--others",
            "--exclude-standard",
            "-z",
        ],
    )?;
    Ok(path_output(output)?
        .split_terminator('\0')
        .map(str::to_owned)
        .collect())
}

/// Creates a scratch worktree containing only the existing files affected by a patch.
/// # Errors
/// Returns an error if Git cannot initialize the checkout or inspect the selected paths.
pub fn worktree_add_patch_preview(
    repo: &Path,
    worktree: &Path,
    commit: &str,
    paths: &[&str],
) -> Result<(), GitError> {
    let commit = verify_commit(repo, commit)?;
    let worktree = absolute(worktree)?;
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    let _added = checked(
        repo,
        [
            "-c",
            &hooks,
            "worktree",
            "add",
            "--no-checkout",
            "--detach",
            "--",
        ]
        .into_iter()
        .map(OsStr::new)
        .chain([git_path(&worktree).as_os_str(), OsStr::new(&commit)]),
    )?;
    let _index = checked(&worktree, ["read-tree", &commit])?;
    let mut existing = Vec::new();
    for path in paths {
        if tree_paths(repo, &commit, path)?
            .iter()
            .any(|item| item == path)
        {
            existing.push(*path);
        }
    }
    checkout_paths(&worktree, &commit, &existing)
}

/// Lists regular tracked files and their blob IDs in a bounded Git tree listing.
///
/// # Errors
///
/// Returns an error if the commit, path encoding, or bounded listing is invalid.
pub fn regular_tree_entries(
    repo: &Path,
    commit: &str,
    paths: &[&str],
) -> Result<Vec<(String, String)>, GitError> {
    let commit = verify_commit(repo, commit)?;
    let mut args = vec!["ls-tree", "-r", "-z", &commit, "--"];
    args.extend(paths);
    let output = path_output(checked(repo, args)?)?;
    Ok(output
        .split_terminator('\0')
        .filter_map(|record| {
            let (meta, path) = record.split_once('\t')?;
            let oid = meta
                .strip_prefix("100644 blob ")
                .or_else(|| meta.strip_prefix("100755 blob "))?;
            Some((path.to_owned(), oid.to_owned()))
        })
        .collect())
}

/// Hashes the worktree version of a file with Git's clean filters and writes no object.
///
/// # Errors
///
/// Returns an error if the file cannot be hashed.
pub fn worktree_blob_id(repo: &Path, path: &str) -> Result<String, GitError> {
    path_output(checked(repo, ["hash-object", "--", path])?).map(|oid| oid.trim().to_owned())
}

/// Replaces a standalone main with the authenticated initial shared main.
///
/// # Errors
///
/// Returns an error if the expected branch tip moved, the worktree is dirty, or Git cannot
/// switch without overwriting untracked files. The caller must preserve the old tip first.
pub fn switch_migration_main(repo: &Path, old: &str, new: &str) -> Result<(), GitError> {
    ensure_idle(repo)?;
    if rev_parse(repo, "refs/heads/main")?.as_deref() != Some(old)
        || super::current_branch(repo)?.as_deref() != Some("main")
        || crate::git::commit::is_dirty(repo)?
    {
        return Err(GitError::coded(
            "ref_moved",
            "local wiki changed during migration",
        ));
    }
    let new = verify_commit(repo, new)?;
    let hooks = format!("core.hooksPath={NO_HOOKS}");
    let _output = checked(
        repo,
        [
            "-c",
            &hooks,
            "checkout",
            "--no-overwrite-ignore",
            "-B",
            "main",
            &new,
        ],
    )?;
    Ok(())
}
