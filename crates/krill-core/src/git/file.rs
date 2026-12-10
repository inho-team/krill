//! File history and single-file patch operations.

use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::process::{Command, Output};

use krill_protocol::errors::{FS_TOO_LARGE, INVALID_PARAMS, NOT_FOUND, RESPONSE_TOO_LARGE};
use krill_protocol::git::{BlameLine, FileCommit};
use krill_protocol::wire::MAX_PAYLOAD;

use super::{GitError, TIMEOUT, capture, checked_output, command, toplevel};
use crate::editor::READ_MAX_BYTES;

/// A Git patch's destination.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum HunkTarget {
    /// Apply to the index without changing the working tree.
    Index,
    /// Apply to the working tree without changing the index.
    WorkTree,
}

struct GitFile {
    root: PathBuf,
    relative: String,
}

impl GitFile {
    fn locate(file: &Path) -> Result<Self, GitError> {
        if !file.is_absolute() {
            return Err(GitError::coded(
                INVALID_PARAMS,
                "expected an absolute file path",
            ));
        }
        let ancestor = file
            .ancestors()
            .skip(1)
            .find(|path| path.is_dir())
            .ok_or_else(|| GitError::coded(NOT_FOUND, "no existing parent directory"))?;
        let parent = ancestor.canonicalize()?;
        let root = toplevel(&parent)?.canonicalize()?;
        let suffix = file
            .strip_prefix(ancestor)
            .map_err(|error| GitError::message(error.to_string()))?;
        let absolute = parent.join(suffix);
        let relative = absolute
            .strip_prefix(&root)
            .map_err(|error| GitError::message(error.to_string()))?;
        let relative = relative
            .to_str()
            .ok_or_else(|| GitError::coded(INVALID_PARAMS, "file path must be UTF-8"))?;
        #[cfg(windows)]
        let relative = relative.replace('\\', "/");
        #[cfg(not(windows))]
        let relative = relative.to_owned();
        Ok(Self { root, relative })
    }

    fn command<const N: usize>(&self, args: [&str; N]) -> Command {
        command(
            &self.root,
            ["--literal-pathspecs", "-c", "core.fsmonitor=false"]
                .into_iter()
                .chain(args),
        )
    }

    fn read<const N: usize>(
        &self,
        args: [&str; N],
        limit: usize,
    ) -> Result<(Output, bool), GitError> {
        Ok(capture::run_limited(
            self.command(args),
            TIMEOUT,
            limit,
            None,
        )?)
    }
}

/// Read one blame entry per line in document order.
///
/// # Errors
/// Returns an error for Git failures, malformed blame output, or oversized results.
pub fn blame(file: &Path) -> Result<Vec<BlameLine>, GitError> {
    let file = GitFile::locate(file)?;
    let (output, overflow) = file.read(
        ["blame", "--incremental", "--", &file.relative],
        MAX_PAYLOAD,
    )?;
    let bytes = checked_output(output)?;
    if overflow {
        return Err(blame_limit());
    }
    parse_blame(&String::from_utf8_lossy(&bytes))
}

#[derive(Default)]
struct Author {
    name: String,
    time: i64,
    timezone: String,
    summary: String,
}

impl Author {
    fn record(&mut self, line: &str) {
        match line.split_once(' ') {
            Some(("author", name)) => self.name = name.into(),
            Some(("author-time", time)) => self.time = time.parse().unwrap_or(0),
            Some(("author-tz", timezone)) => self.timezone = timezone.into(),
            Some(("summary", summary)) => self.summary = summary.into(),
            _ => {}
        }
    }
}

fn parse_blame(output: &str) -> Result<Vec<BlameLine>, GitError> {
    let mut commits = BTreeMap::<&str, Author>::new();
    let mut lines = output.lines();
    let mut result = Vec::new();
    let mut size = 0usize;
    while let Some(header) = lines.next() {
        let mut fields = header.split_ascii_whitespace();
        let Some((commit, start, count)) = fields
            .next()
            .zip(fields.nth(1).and_then(|field| field.parse::<u32>().ok()))
            .zip(fields.next().and_then(|field| field.parse::<u32>().ok()))
            .map(|((commit, start), count)| (commit, start.saturating_sub(1), count))
        else {
            return Err(GitError::message("malformed blame record"));
        };
        let author = commits.entry(commit).or_default();
        for line in lines
            .by_ref()
            .take_while(|line| !line.starts_with("filename "))
        {
            author.record(line);
        }
        let time = rfc3339(author.time, &author.timezone);
        size = size.saturating_add(
            (count as usize).saturating_mul(125 + author.name.len() + author.summary.len()),
        );
        if size > MAX_PAYLOAD {
            return Err(blame_limit());
        }
        result.extend((start..start.saturating_add(count)).map(|line| BlameLine {
            line,
            commit: commit.into(),
            author: author.name.clone(),
            time: time.clone(),
            summary: author.summary.clone(),
        }));
    }
    result.sort_unstable_by_key(|line| line.line);
    Ok(result)
}

fn blame_limit() -> GitError {
    GitError::coded(
        RESPONSE_TOO_LARGE,
        "blame output exceeded the response budget",
    )
}

fn rfc3339(seconds: i64, tz: &str) -> String {
    let zone = tz
        .get(1..3)
        .and_then(|h| h.parse::<i64>().ok())
        .zip(tz.get(3..5).and_then(|m| m.parse::<i64>().ok()))
        .filter(|(h, m)| *h < 24 && *m < 60);
    let (hours, minutes) = zone.unwrap_or_default();
    let (sign, direction) = if tz.starts_with('-') {
        ('-', -1)
    } else {
        ('+', 1)
    };
    let local = seconds.saturating_add(direction * (hours * 3600 + minutes * 60));
    let (year, month, day) = calendar_date(local.div_euclid(86_400));
    let second = local.rem_euclid(86_400);
    let (hour, minute, sec) = (second / 3600, second / 60 % 60, second % 60);
    format!(
        "{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{sec:02}{sign}{hours:02}:{minutes:02}"
    )
}

fn calendar_date(days: i64) -> (i64, i64, i64) {
    // Start the arithmetic year in March so leap days end the year.
    let days = days + 719_468;
    let era = days.div_euclid(146_097);
    let day_of_era = days.rem_euclid(146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let march_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * march_month + 2) / 5 + 1;
    let month = (march_month + 2) % 12 + 1;
    let year = era * 400 + year_of_era + i64::from(month <= 2);
    (year, month, day)
}

/// Read commit metadata for a file, following renames with a limit of 1 to 200.
///
/// # Errors
/// Returns an error if Git fails or produces an incomplete record.
pub fn log_file(file: &Path, limit: u32) -> Result<Vec<FileCommit>, GitError> {
    let file = GitFile::locate(file)?;
    let limit = limit.clamp(1, 200).to_string();
    let (output, overflow) = file.read(
        [
            "log",
            "--follow",
            "-n",
            &limit,
            "-z",
            "--format=%H%x00%an%x00%aI%x00%s",
            "--",
            &file.relative,
        ],
        MAX_PAYLOAD,
    )?;
    let bytes = checked_output(output)?;
    if overflow {
        return Err(GitError::coded(
            RESPONSE_TOO_LARGE,
            "history exceeded the response budget",
        ));
    }
    let text = String::from_utf8_lossy(&bytes);
    let mut fields = text.split_terminator('\0');
    let mut commits = Vec::new();
    while let Some(commit) = fields.next() {
        let Some((author, time, subject)) = fields
            .next()
            .zip(fields.next())
            .zip(fields.next())
            .map(|((a, t), s)| (a, t, s))
        else {
            return Err(GitError::message("incomplete file history record"));
        };
        commits.push(FileCommit {
            commit: commit.into(),
            author: author.into(),
            time: time.into(),
            subject: subject.into(),
        });
    }
    Ok(commits)
}

/// Read an exact blob from the index, HEAD, a commit ID, or its first parent.
///
/// # Errors
/// Returns an error for an invalid revision, a missing blob, or a Git or size failure.
pub fn show(file: &Path, commit: &str) -> Result<Vec<u8>, GitError> {
    let commit_id = commit.strip_suffix('^').unwrap_or(commit);
    if !(matches!(commit, "HEAD" | "INDEX")
        || (4..=40).contains(&commit_id.len())
            && commit_id
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)))
    {
        return Err(GitError::coded(INVALID_PARAMS, "invalid Git revision"));
    }
    let file = GitFile::locate(file)?;
    let revision = if commit == "INDEX" { "" } else { commit };
    if let Some(bytes) = blob(&file, revision, &file.relative)? {
        return Ok(bytes);
    }
    if !revision.is_empty()
        && let Some(old_path) = old_path(&file, revision)?
        && let Some(bytes) = blob(&file, revision, &old_path)?
    {
        return Ok(bytes);
    }
    Err(GitError::coded(
        NOT_FOUND,
        "file does not exist at the requested revision",
    ))
}

fn blob(file: &GitFile, revision: &str, path: &str) -> Result<Option<Vec<u8>>, GitError> {
    let object = format!("{revision}:{path}");
    let limit =
        usize::try_from(READ_MAX_BYTES).map_err(|error| GitError::message(error.to_string()))?;
    let (output, overflow) = file.read(["cat-file", "blob", &object], limit)?;
    if !output.status.success() {
        return Ok(None);
    }
    if overflow {
        return Err(GitError::coded(
            FS_TOO_LARGE,
            "Git blob exceeded the read limit",
        ));
    }
    Ok(Some(output.stdout))
}

fn old_path(file: &GitFile, revision: &str) -> Result<Option<String>, GitError> {
    let rev = format!("{revision}^{{commit}}");
    let (id, _) = file.read(
        ["rev-parse", "--verify", "--quiet", "--end-of-options", &rev],
        128,
    )?;
    if !id.status.success() {
        return Ok(None);
    }
    let id = String::from_utf8_lossy(&id.stdout);
    let (log, _) = file.read(
        [
            "log",
            "--follow",
            "--name-only",
            "-z",
            "--format=%x00%H",
            "--",
            &file.relative,
        ],
        MAX_PAYLOAD,
    )?;
    let bytes = checked_output(log)?;
    let history = String::from_utf8_lossy(&bytes);
    let mut fields = history.split('\0');
    Ok(fields
        .find(|field| *field == id.trim_end())
        .and_then(|_| fields.next())
        .and_then(|field| field.strip_prefix('\n'))
        .map(str::to_owned))
}

/// Return the distinct file paths named by the Git patch headers.
///
/// Paths are returned relative to the repository, without Git's side prefixes.
pub fn patch_paths(patch: &str) -> Vec<String> {
    let mut paths = BTreeSet::new();
    let mut hunk = false;
    for line in patch.lines() {
        if let Some(header) = line.strip_prefix("diff --git ") {
            hunk = false;
            if let Some((left, right)) = diff_paths(header) {
                paths.extend([left, right]);
            }
        } else if line.starts_with("@@") {
            hunk = true;
        } else if !hunk
            && let Some(side) = line
                .strip_prefix("--- ")
                .or_else(|| line.strip_prefix("+++ "))
            && let Some(path) = side_path(side.split('\t').next().unwrap_or(side))
        {
            let _inserted = paths.insert(path);
        }
    }
    paths.into_iter().collect()
}

fn diff_paths(header: &str) -> Option<(String, String)> {
    if header.starts_with('"') {
        let (left, tail) = unquote(header)?;
        return Some((
            left.strip_prefix("a/")?.to_owned(),
            side_path(tail.strip_prefix(' ')?)?,
        ));
    }
    let split = header.rfind(" b/").or_else(|| header.rfind(" \"b/"))?;
    let (left, right) = header.split_at(split);
    // Unquoted spaces are legal. A standard diff names the same path twice.
    if let Some((left, right)) = header.match_indices(" b/").find_map(|(at, _)| {
        let (left, right) = header.split_at(at);
        let left = left.strip_prefix("a/")?;
        let right = right.strip_prefix(" b/")?;
        (left == right).then_some((left, right))
    }) {
        return Some((left.to_owned(), right.to_owned()));
    }
    Some((side_path(left)?, side_path(right.strip_prefix(' ')?)?))
}

fn side_path(side: &str) -> Option<String> {
    let name = if side.starts_with('"') {
        unquote(side)?.0
    } else {
        side.to_owned()
    };
    name.strip_prefix("a/")
        .or_else(|| name.strip_prefix("b/"))
        .map(str::to_owned)
}

fn unquote(value: &str) -> Option<(String, &str)> {
    let mut bytes = value.strip_prefix('"')?.bytes();
    let mut decoded = Vec::new();
    while let Some(byte) = bytes.next() {
        match byte {
            b'"' => {
                let tail = value.get(value.len() - bytes.len()..)?;
                return String::from_utf8(decoded).ok().map(|path| (path, tail));
            }
            b'\\' => decoded.push(escaped_byte(&mut bytes)?),
            _ => decoded.push(byte),
        }
    }
    None
}

fn escaped_byte(bytes: &mut std::str::Bytes<'_>) -> Option<u8> {
    match bytes.next()? {
        b'n' => Some(b'\n'),
        b'r' => Some(b'\r'),
        b't' => Some(b'\t'),
        b'a' => Some(7),
        b'b' => Some(8),
        b'f' => Some(12),
        b'v' => Some(11),
        literal @ (b'"' | b'\\') => Some(literal),
        first @ b'0'..=b'3' => {
            let second = bytes.next()?.checked_sub(b'0').filter(|digit| *digit < 8)?;
            let third = bytes.next()?.checked_sub(b'0').filter(|digit| *digit < 8)?;
            Some((first - b'0') * 64 + second * 8 + third)
        }
        _ => None,
    }
}

/// Apply a single file's patch using Git.
///
/// # Errors
/// Returns an error if Git rejects the patch or it applies to a different file.
pub fn apply_hunk(
    file: &Path,
    patch: &str,
    target: HunkTarget,
    reverse: bool,
) -> Result<(), GitError> {
    let file = GitFile::locate(file)?;
    check_patch(&file, patch)?;
    let mut command = file.command(["apply"]);
    if target == HunkTarget::Index {
        let _flag = command.arg("--cached");
    }
    if reverse {
        let _flag = command.arg("--reverse");
    }
    let _args = command.args(["--recount", "--whitespace=nowarn", "-"]);
    let (output, _) = capture::run_limited(
        command,
        TIMEOUT,
        capture::STDOUT_LIMIT,
        Some(patch.as_bytes()),
    )?;
    checked_output(output).map(|_| ())
}

fn check_patch(file: &GitFile, patch: &str) -> Result<(), GitError> {
    let invalid_path =
        || GitError::coded(INVALID_PARAMS, "patch must name only the requested file");
    if patch.len() > 1024 * 1024
        || patch_paths(patch) != [file.relative.as_str()]
        || patch
            .lines()
            .any(|line| line.starts_with("rename ") || line.starts_with("copy "))
    {
        return Err(invalid_path());
    }
    // Git can also recognize traditional unified patches without a diff header.
    let command = file.command(["apply", "--numstat", "--recount", "-z", "-"]);
    let (output, overflow) = capture::run_limited(
        command,
        TIMEOUT,
        capture::STDOUT_LIMIT,
        Some(patch.as_bytes()),
    )?;
    let bytes = checked_output(output)?;
    let paths = bytes.strip_suffix(&[0]).ok_or_else(&invalid_path)?;
    let valid = |record: &[u8]| {
        record.splitn(3, |byte| *byte == b'\t').nth(2) == Some(file.relative.as_bytes())
    };
    if overflow || !paths.split(|byte| *byte == 0).all(valid) {
        return Err(invalid_path());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::rfc3339;

    #[test]
    fn rfc3339_formats_offsets() {
        assert_eq!(rfc3339(0, "+0900"), "1970-01-01T09:00:00+09:00");
        assert_eq!(rfc3339(951_782_400, "-0130"), "2000-02-28T22:30:00-01:30");
    }
}
