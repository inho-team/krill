//! Naming, base selection, and selectors for worktree records.

use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::{env, fmt, io};

use krill_protocol::errors::{INVALID_PARAMS, NOT_FOUND, SELECTOR_AMBIGUOUS};

use crate::git::GitError;

pub mod setup;

/// A worktree name or selector could not be resolved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum WorktreeError {
    /// The input has no usable name characters.
    InvalidName,
    /// The selector is malformed.
    InvalidSelector,
    /// The current selector cannot be used for removal.
    CurrentRemoval,
    /// No record matched.
    NotFound,
    /// More than one record matched.
    Ambiguous,
}

impl WorktreeError {
    /// Stable error code for CLI and RPC mapping.
    pub fn code(self) -> &'static str {
        match self {
            Self::NotFound => NOT_FOUND,
            Self::Ambiguous => SELECTOR_AMBIGUOUS,
            _ => INVALID_PARAMS,
        }
    }
}

impl fmt::Display for WorktreeError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(match self {
            Self::InvalidName => "worktree name has no letters or numbers",
            Self::InvalidSelector => "invalid worktree selector",
            Self::CurrentRemoval => "removal requires an explicit worktree selector",
            Self::NotFound => "worktree selector did not match",
            Self::Ambiguous => "worktree selector matched multiple worktrees",
        })
    }
}

impl std::error::Error for WorktreeError {}

/// Resolves the worktree root from `KRILL_WORKTREES` or the user's home.
///
/// # Errors
///
/// Returns an error if the worktree root cannot be resolved.
pub fn root() -> io::Result<PathBuf> {
    let override_path = env::var_os("KRILL_WORKTREES").filter(|path| !path.is_empty());
    let root = override_path
        .map(PathBuf::from)
        .or_else(|| env::home_dir().map(|home| home.join("krill/worktrees")));
    std::path::absolute(root.ok_or_else(|| io::Error::other("worktree home is unavailable"))?)
}

/// Produces a lowercase, filesystem-safe branch name from a display name.
///
/// # Errors
///
/// Returns an error when there are no usable name characters.
pub fn sanitize_name(input: &str) -> Result<String, WorktreeError> {
    let mut name = String::new();
    let mut separator = false;
    for character in input.chars().flat_map(char::to_lowercase) {
        if character.is_alphanumeric() || character == '_' {
            if separator && !name.is_empty() {
                name.push('-');
            }
            name.push(character);
            separator = false;
        } else {
            separator = true;
        }
        if name.len() >= 96 {
            break;
        }
    }
    if !name.chars().any(char::is_alphanumeric) {
        return Err(WorktreeError::InvalidName);
    }
    if reserved_name(&name) {
        name.insert_str(0, "wt-");
    }
    Ok(name)
}

fn reserved_name(name: &str) -> bool {
    matches!(name, "con" | "prn" | "aux" | "nul")
        || name
            .strip_prefix("com")
            .or_else(|| name.strip_prefix("lpt"))
            .is_some_and(|suffix| {
                matches!(
                    suffix,
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
}

/// Occupied names, local branches, and paths to consider when allocating.
#[derive(Default)]
pub struct Occupied {
    /// Worktree names registered for the repository.
    pub names: HashSet<String>,
    /// Local branches, including branches not checked out.
    pub branches: HashSet<String>,
    /// Existing filesystem paths or registered worktree locations.
    pub paths: HashSet<PathBuf>,
}

impl Occupied {
    fn contains(&self, directory: &Path, name: &str) -> bool {
        self.names.iter().any(|existing| same_name(existing, name))
            || self.branches.iter().any(|branch| {
                // Git cannot create a ref whose name is already a ref prefix.
                branch
                    .split('/')
                    .next()
                    .is_some_and(|existing| same_name(existing, name))
            })
            || self.paths.iter().any(|path| {
                path.parent() == Some(directory)
                    && path
                        .file_name()
                        .and_then(|name| name.to_str())
                        .is_some_and(|existing| same_name(existing, name))
            })
    }
}

fn same_name(existing: &str, candidate: &str) -> bool {
    existing
        .chars()
        .flat_map(char::to_lowercase)
        .eq(candidate.chars())
}

/// A free worktree name and its derived Git branch and path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Allocation {
    /// Unique name.
    pub name: String,
    /// Local branch name.
    pub branch: String,
    /// Worktree path below the selected root.
    pub path: PathBuf,
}

/// Chooses the requested name or the first unused `-2`, `-3`, and later suffix.
///
/// # Errors
///
/// Returns an error if the repository or worktree name is unusable.
pub fn allocate(
    root: &Path,
    repo_name: &str,
    requested_name: &str,
    occupied: &Occupied,
) -> Result<Allocation, WorktreeError> {
    let directory = root.join(sanitize_name(repo_name)?);
    let name = sanitize_name(requested_name)?;
    let attempts = 1 + occupied.names.len() + occupied.branches.len() + occupied.paths.len();
    for index in 1..=attempts {
        let candidate = if index == 1 {
            name.clone()
        } else {
            format!("{name}-{index}")
        };
        if !occupied.contains(&directory, &candidate) {
            return Ok(Allocation {
                branch: candidate.clone(),
                path: directory.join(&candidate),
                name: candidate,
            });
        }
    }
    Err(WorktreeError::InvalidName)
}

/// Chooses an explicit base, the default branch on `origin`, or the local default.
///
/// # Errors
///
/// Returns a Git error if the requested base is absent or no default ref exists.
pub fn resolve_base(
    explicit: Option<&str>,
    default_branch: &str,
    mut exists: impl FnMut(&str) -> Result<bool, GitError>,
) -> Result<String, GitError> {
    if let Some(reference) = explicit {
        return if exists(reference)? {
            Ok(reference.to_owned())
        } else {
            Err(GitError::message(format!(
                "base ref '{reference}' does not resolve to a commit"
            )))
        };
    }
    let remote = format!("origin/{default_branch}");
    if exists(&remote)? {
        return Ok(remote);
    }
    if exists(default_branch)? {
        return Ok(default_branch.to_owned());
    }
    Err(GitError::message(format!(
        "no base ref found for '{default_branch}'"
    )))
}

/// A parsed worktree selector.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Selector {
    /// Numeric record identifier.
    Id(u64),
    /// Exact worktree path, relative to the caller when needed.
    Path(PathBuf),
    /// Exact local branch name.
    Branch(String),
    /// Exact registered name.
    Name(String),
    /// Innermost worktree containing the caller.
    Current,
}

impl Selector {
    /// Parses a selector, treating an unprefixed value as a name.
    ///
    /// # Errors
    ///
    /// Returns an error for empty values or invalid IDs.
    pub fn parse(input: &str) -> Result<Self, WorktreeError> {
        if input == "current" {
            return Ok(Self::Current);
        }
        if input.trim().is_empty() {
            return Err(WorktreeError::InvalidSelector);
        }
        match input.split_once(':') {
            Some(("id", value)) => parse_id(value),
            Some(("path", value)) if !value.is_empty() => Ok(Self::Path(value.into())),
            Some(("branch", value)) if !value.trim().is_empty() => Ok(Self::Branch(value.into())),
            Some(("name", value)) if !value.trim().is_empty() => Ok(Self::Name(value.into())),
            Some(("path" | "branch" | "name", _)) => Err(WorktreeError::InvalidSelector),
            _ => Ok(Self::Name(input.into())),
        }
    }

    /// Requires an explicit target before removing a worktree.
    ///
    /// # Errors
    ///
    /// Returns an error for the `current` selector.
    pub fn require_explicit(&self) -> Result<(), WorktreeError> {
        if *self == Self::Current {
            return Err(WorktreeError::CurrentRemoval);
        }
        Ok(())
    }
}

fn parse_id(value: &str) -> Result<Selector, WorktreeError> {
    if !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(WorktreeError::InvalidSelector);
    }
    value
        .parse()
        .ok()
        .filter(|id| *id > 0)
        .map(Selector::Id)
        .ok_or(WorktreeError::InvalidSelector)
}

/// Fields needed to resolve a selector independently of storage.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    /// Stable ID.
    pub id: u64,
    /// Registered worktree name.
    pub name: String,
    /// Checked-out local branch name.
    pub branch: String,
    /// Absolute worktree path.
    pub path: PathBuf,
}

/// Resolves a selector against records relative to the caller's absolute cwd.
///
/// # Errors
///
/// Returns an error when the selector has no match or has multiple best matches.
pub fn select<'a>(
    records: &'a [Record],
    selector: &Selector,
    cwd: &Path,
) -> Result<&'a Record, WorktreeError> {
    let cwd = normalized(cwd);
    if let Selector::Path(path) = selector {
        let path = normalized(&cwd.join(path));
        return unique(records.iter().filter(|row| normalized(&row.path) == path));
    }
    if *selector == Selector::Current {
        return current(records, &cwd);
    }
    unique(records.iter().filter(|row| match selector {
        Selector::Id(id) => row.id == *id,
        Selector::Branch(branch) => row.branch == *branch,
        Selector::Name(name) => row.name == *name,
        Selector::Current | Selector::Path(_) => false,
    }))
}

fn unique<'a>(mut matches: impl Iterator<Item = &'a Record>) -> Result<&'a Record, WorktreeError> {
    let first = matches.next().ok_or(WorktreeError::NotFound)?;
    if matches.next().is_some() {
        return Err(WorktreeError::Ambiguous);
    }
    Ok(first)
}

fn current<'a>(records: &'a [Record], cwd: &Path) -> Result<&'a Record, WorktreeError> {
    let candidates: Vec<_> = records
        .iter()
        .filter_map(|row| {
            let path = normalized(&row.path);
            cwd.starts_with(&path)
                .then(|| (path.components().count(), row))
        })
        .collect();
    let depth = candidates
        .iter()
        .map(|(depth, _)| *depth)
        .max()
        .ok_or(WorktreeError::NotFound)?;
    unique(
        candidates
            .into_iter()
            .filter_map(|(size, row)| (size == depth).then_some(row)),
    )
}

fn normalized(path: &Path) -> PathBuf {
    let mut result = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                let _parent = result.pop();
            }
            _ => result.push(part),
        }
    }
    result
}
