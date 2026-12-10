//! Updates the agent's trust for one project without rewriting unrelated settings.

use std::collections::HashMap;
use std::io;
use std::path::{Path, PathBuf};
use std::{env, fs};

use serde_json::value::RawValue;

mod atomic;

pub(crate) use atomic::edit_private;
mod codex_hooks;

pub(super) use codex_hooks::approve as codex_hooks;

const ACCEPTED: &str = "hasTrustDialogAccepted";

/// Marks one project trusted in the user's existing Claude settings.
///
/// Returns `false` when the file is absent or already trusts the project.
///
/// # Errors
///
/// Returns an error when the path cannot be represented or settings cannot be edited safely.
pub(crate) fn claude(project: &Path) -> io::Result<bool> {
    let home = env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
        .or_else(env::home_dir)
        .ok_or_else(|| io::Error::other("cannot find the user's home"))?;
    let file = match home.join(".claude.json").canonicalize() {
        Ok(path) => path,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };
    let project = project_key(project)?;
    atomic::edit(&file, false, |text| claude_edit(text, project))
}

/// Adds an entry to the configuration of a Krill-managed private Codex home.
///
/// Returns `false` when the project already has a table.
///
/// # Errors
///
/// Returns an error when the private configuration cannot be edited safely.
pub(crate) fn codex(private_home: &Path, project: &Path) -> io::Result<bool> {
    if !fs::symlink_metadata(private_home)?.is_dir() {
        return Err(io::ErrorKind::NotADirectory.into());
    }
    let project = project_key(project)?;
    atomic::edit(&private_home.join("config.toml"), true, |text| {
        codex_edit(text, project)
    })
}

fn project_key(path: &Path) -> io::Result<&str> {
    path.to_str()
        .ok_or_else(|| invalid("project path must be UTF-8"))
}

fn claude_edit(text: &str, project: &str) -> io::Result<Option<String>> {
    let root: &RawValue = serde_json::from_str(text).map_err(invalid)?;
    let top = fields(root)?;
    let key = quoted(project)?;
    let trusted = format!("{{\"{ACCEPTED}\":true}}");
    let Some(projects) = top.get("projects") else {
        return insert_member(
            text,
            root.get(),
            top.is_empty(),
            &format!("\"projects\":{{{key}:{trusted}}}"),
        );
    };
    let project_fields = fields(projects)?;
    let Some(record) = project_fields.get(project) else {
        return insert_member(
            text,
            projects.get(),
            project_fields.is_empty(),
            &format!("{key}:{trusted}"),
        );
    };
    let record_fields = fields(record)?;
    match record_fields.get(ACCEPTED) {
        Some(value) if value.get() == "true" => Ok(None),
        Some(value) => replace_fragment(text, value.get(), "true").map(Some),
        None => insert_member(
            text,
            record.get(),
            record_fields.is_empty(),
            &format!("\"{ACCEPTED}\":true"),
        ),
    }
}

fn fields(raw: &RawValue) -> io::Result<HashMap<String, &RawValue>> {
    serde_json::from_str(raw.get()).map_err(invalid)
}

fn quoted(value: &str) -> io::Result<String> {
    serde_json::to_string(value).map_err(invalid)
}

fn insert_member(
    text: &str,
    object: &str,
    empty: bool,
    member: &str,
) -> io::Result<Option<String>> {
    let end = object
        .strip_suffix('}')
        .ok_or_else(|| invalid("expected a JSON object"))?;
    let closing = object
        .get(end.len()..)
        .ok_or_else(|| invalid("missing JSON object end"))?;
    let comma = if empty { "" } else { "," };
    replace_fragment(text, closing, &format!("{comma}{member}}}")).map(Some)
}

fn replace_fragment(text: &str, fragment: &str, replacement: &str) -> io::Result<String> {
    // serde_json borrows raw fragments directly from the original input.
    let start = fragment
        .as_ptr()
        .addr()
        .checked_sub(text.as_ptr().addr())
        .ok_or_else(|| invalid("JSON fragment is outside the document"))?;
    let end = start
        .checked_add(fragment.len())
        .ok_or_else(|| invalid("JSON fragment is too large"))?;
    let prefix = text
        .get(..start)
        .ok_or_else(|| invalid("invalid JSON fragment start"))?;
    let suffix = text
        .get(end..)
        .ok_or_else(|| invalid("invalid JSON fragment end"))?;
    Ok(format!("{prefix}{replacement}{suffix}"))
}

fn codex_edit(text: &str, project: &str) -> io::Result<Option<String>> {
    let parsed: toml::Table = toml::from_str(text).map_err(invalid)?;
    if let Some(projects) = parsed.get("projects") {
        let projects = projects
            .as_table()
            .ok_or_else(|| invalid("Codex projects must be a TOML table"))?;
        if let Some(record) = projects.get(project) {
            return if record.is_table() {
                Ok(None)
            } else {
                Err(invalid("Codex project must be a TOML table"))
            };
        }
    }
    let key = quoted(project)?.replace('\u{007f}', "\\u007f");
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let separator = if text.is_empty() || text.ends_with('\n') {
        ""
    } else {
        newline
    };
    let edited =
        format!("{text}{separator}[projects.{key}]{newline}trust_level = \"trusted\"{newline}");
    // Inline tables cannot be extended with a header. Do not overwrite them.
    let _parsed: toml::Table = toml::from_str(&edited).map_err(invalid)?;
    Ok(Some(edited))
}

fn invalid(message: impl Into<Box<dyn std::error::Error + Send + Sync>>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[cfg(test)]
mod tests;
