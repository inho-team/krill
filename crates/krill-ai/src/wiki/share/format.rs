//! File formats exchanged through the shared Git repository.

use std::fmt::Display;
use std::str::FromStr;

use krill_protocol::hosts::MAX_HOSTS;
use serde::{Deserialize, Deserializer, Serialize};

use super::ShareError;
use crate::bots::Party;
use crate::wiki::ledger::RawKind;
use crate::wiki::model::ChangeOp;

/// Current curator and its monotonic epoch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct CuratorFile {
    /// Curator host ID.
    pub host: String,
    /// Counter increased on each curator transfer.
    pub epoch: u64,
}

/// Participants trusted to exchange refs.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HostsFile {
    /// Hosts recorded by the curator.
    pub hosts: Vec<HostEntry>,
}

/// One participant in the curator's roster.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HostEntry {
    /// Stable host ID.
    pub id: String,
    /// Display name.
    pub name: String,
    /// Base64-encoded public identity key.
    pub public_key: String,
}

/// Material whose processing has finished, for one origin host.
#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ResolvedFile {
    /// Origin IDs of resolved notes.
    pub notes: Vec<i64>,
    /// Origin IDs of resolved raw captures.
    pub raw: Vec<i64>,
}

/// Approved changes forwarded to the host that owns the pages.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ToHostFile {
    /// Batch ID in the curator's ledger.
    pub batch: i64,
    /// Changes in batch order.
    pub changes: Vec<ToHostChange>,
}

/// One approved page change for a host.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ToHostChange {
    /// Page path relative to the host worktree.
    pub path: String,
    /// Operation to apply.
    pub op: ChangeOp,
    /// Expected hash of the prior page for an update or deletion.
    pub base_hash: Option<String>,
    /// Page content for a creation or update.
    pub content: Option<String>,
}

/// A note awaiting processing by the curator.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct OutboxNote {
    /// Note ID on the origin host.
    pub id: i64,
    /// Creation time in Unix milliseconds.
    pub at: i64,
    /// Author on the origin host.
    #[serde(deserialize_with = "deserialize_token")]
    pub actor: Party,
    /// Optional source of the note.
    pub source: Option<String>,
    /// Note text.
    pub body: String,
    /// Whether the writer suggested host scope.
    pub host_hint: bool,
    /// Explicit target host ID when the writer named a host.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_host: Option<String>,
}

/// Metadata for an outbox capture stored at `raw/<id>/<name>`.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct OutboxRaw {
    /// Capture ID on the origin host.
    pub id: i64,
    /// Kind of capture.
    #[serde(deserialize_with = "deserialize_token")]
    pub kind: RawKind,
    /// Name of the capture.
    pub name: String,
    /// Capture time in Unix milliseconds.
    pub added_at: i64,
}

/// Metadata for an edit whose patch body is stored separately.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct EditPatch {
    /// Edit ID on the origin host.
    pub id: i64,
    /// Ref the edit should be applied to.
    pub target_ref: String,
    /// Commit the edit was based on.
    pub base_commit: String,
    /// Paths touched by the edit, relative to the target worktree.
    pub paths: Vec<String>,
}

/// Results reported by the host that received an approved batch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct AppliedFile {
    /// Batch ID in the curator's ledger.
    pub batch: i64,
    /// Page paths paired with their application results.
    pub results: Vec<(String, AppliedResult)>,
}

/// Outcome of applying one forwarded page change.
#[derive(Clone, Copy, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AppliedResult {
    /// The host applied the change.
    Applied,
    /// The host's page differed from the expected base.
    Conflict,
}

/// The identity and contact information published on a host's branch.
#[derive(Clone, Debug, Deserialize, Eq, PartialEq, Serialize)]
#[serde(deny_unknown_fields)]
pub struct HostFile {
    /// Stable host ID.
    pub id: String,
    /// Display name.
    pub name: String,
    /// Candidate endpoints in connection order.
    pub addresses: Vec<String>,
    /// Version reported by the host.
    pub krill_version: String,
}

fn deserialize_token<'de, D, T>(deserializer: D) -> Result<T, D::Error>
where
    D: Deserializer<'de>,
    T: FromStr<Err: Display>,
{
    String::deserialize(deserializer)?
        .parse()
        .map_err(serde::de::Error::custom)
}

macro_rules! toml_files {
    ($($file:ty),+ $(,)?) => {
        $(
            impl $file {
                /// Parses the TOML document, rejecting unknown fields.
                ///
                /// # Errors
                /// Returns an error if the document is invalid for this format.
                pub fn parse(text: &str) -> Result<Self, ShareError> {
                    toml::from_str(text).map_err(ShareError::Parse)
                }

                /// Renders the complete document as TOML.
                ///
                /// # Errors
                /// Returns an error if the document cannot be represented in TOML.
                pub fn render(&self) -> Result<String, ShareError> {
                    toml::to_string(self).map_err(ShareError::Render)
                }
            }
        )+
    };
}

toml_files!(
    CuratorFile,
    ResolvedFile,
    ToHostFile,
    OutboxNote,
    OutboxRaw,
    EditPatch,
    AppliedFile,
    HostFile
);

impl HostsFile {
    /// Parses a roster in TOML, rejecting unknown fields.
    ///
    /// # Errors
    /// Returns an error if the document is malformed or lists more than 16 hosts.
    pub fn parse(text: &str) -> Result<Self, ShareError> {
        let file: Self = toml::from_str(text).map_err(ShareError::Parse)?;
        file.check_limit()?;
        Ok(file)
    }

    /// Renders the complete roster as TOML.
    ///
    /// # Errors
    /// Returns an error if the roster exceeds 16 hosts or serialization fails.
    pub fn render(&self) -> Result<String, ShareError> {
        self.check_limit()?;
        toml::to_string(self).map_err(ShareError::Render)
    }

    fn check_limit(&self) -> Result<(), ShareError> {
        if self.hosts.len() > MAX_HOSTS {
            return Err(ShareError::HostLimit);
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::{
        AppliedFile, AppliedResult, CuratorFile, EditPatch, HostEntry, HostFile, HostsFile,
        OutboxNote, OutboxRaw, ResolvedFile, ToHostChange, ToHostFile,
    };

    const LOCAL: &str = "h_laptop";

    macro_rules! format_tests {
        ($round_trip:ident, $rejects:ident, $ty:ty, $text:expr) => {
            #[test]
            fn $round_trip() {
                let parsed = <$ty>::parse($text).unwrap();
                let rendered = parsed.render().unwrap();
                assert_eq!(<$ty>::parse(&rendered).unwrap(), parsed);
            }

            #[test]
            fn $rejects() {
                let input = format!("extra = true\n{}", $text);
                assert!(<$ty>::parse(&input).is_err());
            }
        };
    }

    format_tests!(
        curator_round_trip,
        curator_rejects_unknown_key,
        CuratorFile,
        "host = \"h_laptop\"\nepoch = 1\n"
    );
    format_tests!(
        hosts_round_trip,
        hosts_reject_unknown_key,
        HostsFile,
        "[[hosts]]\nid = \"h_laptop\"\nname = \"Jin’s Mac\"\npublic_key = \"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\"\n"
    );
    format_tests!(
        resolved_round_trip,
        resolved_rejects_unknown_key,
        ResolvedFile,
        "notes = [1, 3]\nraw = []\n"
    );
    format_tests!(
        to_host_round_trip,
        to_host_rejects_unknown_key,
        ToHostFile,
        r##"batch = 7
[[changes]]
path = "pages/one.md"
op = "create"
content = "# Note\nHere"
[[changes]]
path = "pages/two.md"
op = "update"
base_hash = "abc"
content = "# Updated"
[[changes]]
path = "pages/three.md"
op = "delete"
base_hash = "abc"
"##
    );
    format_tests!(
        note_round_trip,
        note_rejects_unknown_key,
        OutboxNote,
        "id = 1\nat = 100\nactor = \"me\"\nsource = \"ticket:1\"\nbody = \"한글\\n\\\"quote\\\"\"\nhost_hint = true\n"
    );
    format_tests!(
        raw_round_trip,
        raw_rejects_unknown_key,
        OutboxRaw,
        "id = 1\nkind = \"file\"\nname = \"data.bin\"\nadded_at = 100\n"
    );
    format_tests!(
        edit_patch_round_trip,
        edit_patch_rejects_unknown_key,
        EditPatch,
        "id = 1\ntarget_ref = \"refs/heads/main\"\nbase_commit = \"abc\"\npaths = [\"pages/one.md\"]\n"
    );
    format_tests!(
        applied_round_trip,
        applied_rejects_unknown_key,
        AppliedFile,
        "batch = 3\nresults = [[\"pages/one.md\", \"applied\"], [\"pages/two.md\", \"conflict\"]]\n"
    );
    format_tests!(
        host_round_trip,
        host_rejects_unknown_key,
        HostFile,
        "id = \"h_laptop\"\nname = \"Jin’s Mac\"\naddresses = [\"127.0.0.1:9876\", \"[::1]:9876\"]\nkrill_version = \"0.3.0\"\n"
    );

    #[test]
    fn old_outbox_note_without_target_host_parses() {
        let note = OutboxNote::parse(
            "id = 1\nat = 100\nactor = \"me\"\nbody = \"fact\"\nhost_hint = true\n",
        )
        .unwrap();
        assert!(note.host_hint);
        assert!(!note.render().unwrap().contains("target_host"));
        let with_target = format!("{}target_host = \"h_laptop\"\n", note.render().unwrap());
        assert!(OutboxNote::parse(&with_target).is_ok());
    }

    #[test]
    fn nested_format_keys_are_strict() {
        let host = "[[hosts]]\nid = \"h_laptop\"\nname = \"Jin’s Mac\"\npublic_key = \"AA==\"\nextra = true\n";
        assert!(HostsFile::parse(host).is_err());
        let change = "batch = 1\n[[changes]]\npath = \"pages/a.md\"\nop = \"create\"\ncontent = \"a\"\nextra = true\n";
        assert!(ToHostFile::parse(change).is_err());
    }

    #[test]
    fn host_limit_applies_to_reading_and_writing() {
        let mut hosts = HostsFile {
            hosts: (0..16)
                .map(|n| HostEntry {
                    id: format!("h_{n}"),
                    name: format!("Mac {n}"),
                    public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".into(),
                })
                .collect(),
        };
        let valid = hosts.render().unwrap();
        assert_eq!(HostsFile::parse(&valid).unwrap(), hosts);
        let overflow = format!(
            "{valid}\n[[hosts]]\nid = \"h_16\"\nname = \"Mac 16\"\npublic_key = \"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\""
        );
        assert_eq!(
            HostsFile::parse(&overflow).unwrap_err().code(),
            "host_limit"
        );
        hosts.hosts.push(HostEntry {
            id: "h_16".into(),
            name: "Mac 16".into(),
            public_key: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=".into(),
        });
        assert_eq!(hosts.render().unwrap_err().code(), "host_limit");
    }

    #[test]
    fn nested_records_carry_typed_values() {
        let file = ToHostFile::parse(
            "batch = 1\n[[changes]]\npath = \"pages/a.md\"\nop = \"delete\"\nbase_hash = \"abc\"\n",
        )
        .unwrap();
        assert!(matches!(
            file.changes.as_slice(),
            [ToHostChange { content: None, .. }]
        ));
        let applied =
            AppliedFile::parse("batch = 1\nresults = [[\"pages/a.md\", \"conflict\"]]\n").unwrap();
        assert_eq!(
            applied.results,
            [("pages/a.md".into(), AppliedResult::Conflict)]
        );
    }

    #[test]
    fn largest_curator_epoch_round_trips() {
        let curator = CuratorFile {
            host: LOCAL.into(),
            epoch: u64::MAX,
        };
        assert_eq!(
            CuratorFile::parse(&curator.render().unwrap()).unwrap(),
            curator
        );
    }
}
