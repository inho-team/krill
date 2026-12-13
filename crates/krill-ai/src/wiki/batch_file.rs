//! Parsing and validation of the change batch file a bot writes.

use std::collections::HashSet;

use serde::Deserialize;

use super::WikiError;
use super::model::ChangeOp;
use super::page::validate_path;
use super::share::names::split_host_path;

/// One entry of a batch file, before it is stored in the ledger.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct OwnedChange {
    /// Page path relative to the wiki root.
    pub path: String,
    /// What the change does.
    pub op: ChangeOp,
    /// SHA-256 hex of the page the proposal was based on.
    pub base_hash: Option<String>,
    /// New page text for `create` and `update`.
    pub content: Option<String>,
    /// Why the change was proposed.
    pub reason: String,
    /// Ids of notes that motivated the change.
    #[serde(default)]
    pub notes: Vec<i64>,
    /// Ids of raw captures that motivated the change.
    #[serde(default)]
    pub raw: Vec<i64>,
}

/// A parsed batch file: page changes and the material it proposes to drop.
#[derive(Debug, Clone, Default, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct BatchFile {
    /// Page changes in file order.
    #[serde(default)]
    pub changes: Vec<OwnedChange>,
    /// Ids of notes that belong on no page.
    #[serde(default)]
    pub dismiss: Vec<i64>,
    /// Ids of raw captures that belong on no page.
    #[serde(default)]
    pub dismiss_raw: Vec<i64>,
}

/// Checks the `base_hash` and `content` presence rules for the change's op.
fn validate_fields(change: &OwnedChange) -> Result<(), WikiError> {
    let (needs_base, needs_content) = match change.op {
        ChangeOp::Create => (false, true),
        ChangeOp::Update => (true, true),
        ChangeOp::Delete => (true, false),
    };
    if change.base_hash.is_some() == needs_base && change.content.is_some() == needs_content {
        Ok(())
    } else {
        Err(WikiError::PathInvalid(change.path.clone()))
    }
}

/// Parses and validates a batch file.
///
/// `changes`, `dismiss` and `dismiss_raw` are each optional, so a batch may only dismiss
/// material. Whether the batch holds anything at all, and whether the ids are open material,
/// is checked when it is stored.
///
/// # Errors
///
/// Returns [`WikiError::PathInvalid`] when the JSON is malformed or has unknown fields, any
/// path fails [`validate_path`], a path repeats, or an entry's `base_hash` and `content` do
/// not match its op. One bad entry rejects the whole batch.
pub fn parse_batch_file(text: &str) -> Result<BatchFile, WikiError> {
    let file: BatchFile = serde_json::from_str(text)
        .map_err(|error| WikiError::PathInvalid(format!("batch file: {error}")))?;
    let mut seen = HashSet::new();
    for change in &file.changes {
        if split_host_path(&change.path).is_none() {
            validate_path(&change.path)?;
        }
        validate_fields(change)?;
        if !seen.insert(change.path.as_str()) {
            return Err(WikiError::PathInvalid(change.path.clone()));
        }
    }
    Ok(file)
}

/// Checks that every host-scoped path names a registered host worktree.
///
/// # Errors
///
/// Returns `WikiError::PathInvalid` when a host folder is unknown.
pub fn validate_host_paths(
    file: &BatchFile,
    exists: impl Fn(&str) -> bool,
) -> Result<(), WikiError> {
    for change in &file.changes {
        if let Some((folder, _)) = split_host_path(&change.path)
            && !exists(folder)
        {
            return Err(WikiError::PathInvalid(change.path.clone()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn batch(changes: &str) -> String {
        format!("{{\"changes\":[{changes}]}}")
    }

    #[test]
    fn parses_valid_batch() {
        let text = batch(
            r#"{"path":"pages/a.md","op":"create","base_hash":null,"content":"x","reason":"r","notes":[1],"raw":[2]},
               {"path":"pages/b.md","op":"update","base_hash":"abc","content":"y","reason":"r","notes":[],"raw":[]},
               {"path":"pages/c.md","op":"delete","base_hash":"abc","content":null,"reason":"r"}"#,
        );
        let changes = parse_batch_file(&text).expect("parse").changes;
        assert_eq!(changes.len(), 3);
        assert_eq!(changes[0].notes, vec![1]);
        assert_eq!(changes[0].raw, vec![2]);
        assert_eq!(changes[2].notes, Vec::<i64>::new());
    }

    #[test]
    fn rejects_paths_outside_pages() {
        for bad in [
            "../x.md",
            "/etc/x.md",
            "pages/../index.md",
            "index.md",
            "pages/a.txt",
            "pages/.hidden.md",
            "pages\\a.md",
            "pages/C:/x.md",
            "pages/a.md:s.md",
        ] {
            let text = batch(&format!(
                r#"{{"path":{bad:?},"op":"create","base_hash":null,"content":"x","reason":"r"}}"#
            ));
            let error = parse_batch_file(&text).expect_err(bad);
            assert_eq!(error.code(), "wiki_path_invalid", "{bad}");
        }
    }

    #[test]
    fn one_bad_path_rejects_whole_batch() {
        let text = batch(
            r#"{"path":"pages/a.md","op":"create","base_hash":null,"content":"x","reason":"r"},
               {"path":"../b.md","op":"create","base_hash":null,"content":"x","reason":"r"}"#,
        );
        assert!(parse_batch_file(&text).is_err());
    }

    #[test]
    fn duplicate_path_rejected() {
        let text = batch(
            r#"{"path":"pages/a.md","op":"create","base_hash":null,"content":"x","reason":"r"},
               {"path":"pages/a.md","op":"update","base_hash":"h","content":"y","reason":"r"}"#,
        );
        assert!(parse_batch_file(&text).is_err());
    }

    #[test]
    fn op_field_rules_enforced() {
        for bad in [
            r#"{"path":"pages/a.md","op":"create","base_hash":"h","content":"x","reason":"r"}"#,
            r#"{"path":"pages/a.md","op":"create","base_hash":null,"content":null,"reason":"r"}"#,
            r#"{"path":"pages/a.md","op":"update","base_hash":null,"content":"x","reason":"r"}"#,
            r#"{"path":"pages/a.md","op":"update","base_hash":"h","content":null,"reason":"r"}"#,
            r#"{"path":"pages/a.md","op":"delete","base_hash":null,"content":null,"reason":"r"}"#,
            r#"{"path":"pages/a.md","op":"delete","base_hash":"h","content":"x","reason":"r"}"#,
            r#"{"path":"pages/a.md","op":"rename","base_hash":null,"content":"x","reason":"r"}"#,
        ] {
            assert!(parse_batch_file(&batch(bad)).is_err(), "{bad}");
        }
        assert!(parse_batch_file("not json").is_err());
    }

    #[test]
    fn parses_dismissals() {
        let only = parse_batch_file(r#"{"dismiss":[3,4],"dismiss_raw":[5]}"#).expect("parse");
        assert_eq!(only.changes, []);
        assert_eq!((only.dismiss, only.dismiss_raw), (vec![3, 4], vec![5]));
        let both = parse_batch_file(&format!(
            r#"{{"changes":[{}],"dismiss":[1]}}"#,
            r#"{"path":"pages/a.md","op":"create","base_hash":null,"content":"x","reason":"r"}"#
        ))
        .expect("parse");
        assert_eq!((both.changes.len(), both.dismiss), (1, vec![1]));
        assert_eq!(both.dismiss_raw, Vec::<i64>::new());
        // A misspelled field is refused rather than silently ignored.
        assert!(parse_batch_file(r#"{"dismissed":[1]}"#).is_err());
    }
}
