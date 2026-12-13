//! Host folder names and shared wiki path classification.

use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write as _;

use sha2::{Digest, Sha256};

use super::rules::is_host_id;
use crate::wiki::page::validate_path;

const MAX_FOLDER_BYTES: usize = 32;

/// Derives a host ID from the first six bytes of the public key's SHA-256 hash.
pub fn host_id(public_key: &[u8; 32]) -> String {
    let mut id = String::from("h_");
    for byte in Sha256::digest(public_key).iter().take(6) {
        let _result = write!(id, "{byte:02x}");
    }
    id
}

/// Returns a folder stem of up to 32 lowercase ASCII letters, digits or hyphens.
///
/// An empty stem lets [`assign_folders`] fall back to the host ID.
pub fn folder_name(name: &str) -> String {
    let mut folder = String::new();
    for ch in name.chars() {
        if ch.is_ascii_alphanumeric() {
            folder.push(ch.to_ascii_lowercase());
        } else if !folder.is_empty() && !folder.ends_with('-') {
            folder.push('-');
        }
        if folder.len() == MAX_FOLDER_BYTES {
            break;
        }
    }
    folder.truncate(folder.trim_end_matches('-').len());
    folder
}

/// Assigns distinct folder names to `(id, name, paired_at)` entries.
///
/// Earlier pairings take precedence, with ties broken by host ID. The host ID
/// is used when the name sanitizes to an empty string.
pub fn assign_folders(hosts: &[(String, String, i64)]) -> BTreeMap<String, String> {
    let mut ordered: Vec<_> = hosts.iter().collect();
    ordered.sort_unstable_by(|(a_id, _, a_at), (b_id, _, b_at)| (a_at, a_id).cmp(&(b_at, b_id)));
    let mut used = BTreeSet::new();
    let mut folders = BTreeMap::new();
    for (id, name, _) in ordered {
        let mut stem = folder_name(name);
        if stem.is_empty() {
            stem.clone_from(id);
        }
        let mut folder = stem.clone();
        let mut suffix = 2;
        while !used.insert(folder.clone()) {
            let tail = format!("-{suffix}");
            let prefix = stem
                .get(..stem.len().min(MAX_FOLDER_BYTES - tail.len()))
                .unwrap_or(&stem)
                .trim_end_matches('-');
            folder = format!("{prefix}{tail}");
            suffix += 1;
        }
        let _previous = folders.insert(id.clone(), folder);
    }
    folders
}

/// Builds a host page path from a validated folder and path relative to `pages/`.
pub fn host_page_path(folder: &str, rel: &str) -> String {
    format!("hosts/{folder}/pages/{rel}")
}

/// Returns a folder and the path within its `pages/` directory.
///
/// Invalid folder names and paths rejected by the wiki page validator are
/// refused. This does not check whether the folder is registered.
pub fn split_host_path(path: &str) -> Option<(&str, &str)> {
    let (folder, page) = path.strip_prefix("hosts/")?.split_once('/')?;
    let valid_stem = folder
        .bytes()
        .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-');
    if folder.is_empty() || folder.len() > MAX_FOLDER_BYTES || !(valid_stem || is_host_id(folder)) {
        return None;
    }
    validate_path(page).ok()?;
    Some((folder, page.strip_prefix("pages/")?))
}

/// Reports whether a Git-relative path is the root `.krill/` directory or a child.
pub fn is_internal(path: &str) -> bool {
    path == ".krill" || path.starts_with(".krill/")
}

#[cfg(test)]
mod tests {
    use super::{
        assign_folders, folder_name, host_id, host_page_path, is_internal, split_host_path,
    };

    const LOCAL: &str = "h_laptop";
    const PEER: &str = "h_mini";

    #[test]
    fn folder_names_sanitize_and_disambiguate() {
        let name = "Jin's MacBook Pro";
        assert_eq!(folder_name(name), "jin-s-macbook-pro");
        assert_eq!(folder_name("  --Jin한글-!!Book--  "), "jin-book");
        let hosts = [
            (PEER.into(), name.into(), 20),
            (LOCAL.into(), name.into(), 10),
        ];
        let folders = assign_folders(&hosts);
        assert_eq!(
            folders.get(LOCAL).map(String::as_str),
            Some("jin-s-macbook-pro")
        );
        assert_eq!(
            folders.get(PEER).map(String::as_str),
            Some("jin-s-macbook-pro-2")
        );
    }

    #[test]
    fn folder_collision_suffix_fits_limit_and_empty_name_uses_id() {
        let name = "ABC".repeat(20);
        let hosts = [
            (PEER.into(), name.clone(), 20),
            (LOCAL.into(), name, 10),
            ("h_fallback".into(), "서울!!".into(), 30),
        ];
        let folders = assign_folders(&hosts);
        let early = &folders[LOCAL];
        let late = &folders[PEER];
        assert_eq!(early.len(), 32);
        assert_eq!(late.len(), 32);
        assert!(late.ends_with("-2"));
        assert_eq!(
            folders.get("h_fallback").map(String::as_str),
            Some("h_fallback")
        );
    }

    #[test]
    fn host_id_uses_sha256_key_prefix() {
        assert_eq!(host_id(&[0; 32]), "h_66687aadf862");
    }

    #[test]
    fn host_page_paths_round_trip_and_reject_traversal() {
        let path = host_page_path("h_fallback", "sub/page.md");
        assert_eq!(path, "hosts/h_fallback/pages/sub/page.md");
        assert_eq!(split_host_path(&path), Some(("h_fallback", "sub/page.md")));
        for path in [
            "hosts/../pages/sub/page.md",
            "hosts//pages/a.md",
            "hosts/mini/pages/../page.md",
            "hosts/mini/pages/x.txt",
            "hosts/mini/bots/x.md",
        ] {
            assert_eq!(split_host_path(path), None);
        }
        assert!(is_internal(".krill/outbox/notes/1.toml"));
        assert!(!is_internal(".krilly/outbox.toml"));
        assert!(!is_internal("pages/.krill.md"));
    }
}
