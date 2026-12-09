//! GitHub release metadata, version ordering, and asset naming.

use std::fmt;

use serde::Deserialize;

use crate::commands::Error;

/// Name of the checksum asset published with every release.
pub(super) const SUMS: &str = "SHA256SUMS";

/// A plain `MAJOR.MINOR.PATCH` version.
#[derive(Clone, Copy, Debug, Eq, Ord, PartialEq, PartialOrd)]
pub(super) struct Version(u64, u64, u64);

impl Version {
    /// Parses `X.Y.Z` with an optional leading `v`; pre-release tags are rejected.
    pub(super) fn parse(text: &str) -> Option<Self> {
        let text = text.strip_prefix('v').unwrap_or(text);
        let mut parts = text.split('.').map(|part| {
            if part.is_empty() || !part.bytes().all(|byte| byte.is_ascii_digit()) {
                return None;
            }
            part.parse::<u64>().ok()
        });
        let version = Self(parts.next()??, parts.next()??, parts.next()??);
        parts.next().is_none().then_some(version)
    }
}

impl fmt::Display for Version {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(formatter, "{}.{}.{}", self.0, self.1, self.2)
    }
}

/// A downloadable file attached to a release.
#[derive(Debug, Deserialize)]
pub(super) struct Asset {
    pub(super) name: String,
    #[serde(rename = "browser_download_url")]
    pub(super) url: String,
}

/// The latest published release.
#[derive(Debug)]
pub(super) struct Release {
    pub(super) version: Version,
    pub(super) tag: String,
    pub(super) assets: Vec<Asset>,
}

impl Release {
    /// Returns the download URL of the asset with this exact name.
    pub(super) fn asset(&self, name: &str) -> Result<&str, Error> {
        self.assets
            .iter()
            .find(|asset| asset.name == name)
            .map(|asset| asset.url.as_str())
            .ok_or_else(|| {
                Error::failure(format!(
                    "릴리스 {}에 {name} 파일이 없습니다. 릴리스 빌드가 끝났는지 확인하세요",
                    self.tag
                ))
            })
    }
}

/// Parses the GitHub `releases/latest` response.
pub(super) fn parse(body: &[u8]) -> Result<Release, Error> {
    #[derive(Deserialize)]
    struct Raw {
        tag_name: String,
        #[serde(default)]
        assets: Vec<Asset>,
    }

    let raw: Raw = serde_json::from_slice(body)
        .map_err(|error| Error::failure(format!("릴리스 정보를 해석하지 못했습니다 ({error})")))?;
    let version = Version::parse(&raw.tag_name).ok_or_else(|| {
        Error::failure(format!(
            "최신 릴리스 태그 {}를 버전으로 해석할 수 없습니다",
            raw.tag_name
        ))
    })?;
    Ok(Release {
        version,
        tag: raw.tag_name,
        assets: raw.assets,
    })
}

/// Returns the release target triple of this build, if releases exist for it.
pub(super) const fn target() -> Option<&'static str> {
    // One universal macOS archive serves Apple Silicon and Intel alike.
    if cfg!(target_os = "macos") {
        Some("universal-apple-darwin")
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        Some("x86_64-pc-windows-msvc")
    } else {
        None
    }
}

/// Returns the archive asset name for a release tag and target.
pub(super) fn archive_name(tag: &str, target: &str) -> String {
    let extension = if target.contains("windows") {
        "zip"
    } else {
        "tar.gz"
    };
    format!("krill-{tag}-{target}.{extension}")
}

/// Finds the lowercase hex digest listed for `name` in a `sha256sum` file.
pub(super) fn expected_sum(sums: &str, name: &str) -> Option<String> {
    sums.lines().find_map(|line| {
        let (digest, file) = line.split_once(char::is_whitespace)?;
        let file = file.trim_start().trim_start_matches('*');
        (file == name && digest.len() == 64 && digest.bytes().all(|b| b.is_ascii_hexdigit()))
            .then(|| digest.to_ascii_lowercase())
    })
}

#[cfg(test)]
mod tests;
