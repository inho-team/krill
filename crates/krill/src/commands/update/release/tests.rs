use super::{Version, archive_name, expected_sum, parse};

#[test]
fn parses_tag_with_prefix() {
    assert_eq!(Version::parse("v0.2.0"), Some(Version(0, 2, 0)));
    assert_eq!(Version::parse("1.10.3"), Some(Version(1, 10, 3)));
}

#[test]
fn rejects_prerelease_and_malformed() {
    for text in ["v0.2.0-rc1", "0.2", "0.2.0.1", "v", "", "0..1", "+1.0.0"] {
        assert_eq!(Version::parse(text), None, "{text}");
    }
}

#[test]
fn orders_versions_numerically() {
    assert!(Version(0, 10, 0) > Version(0, 9, 9));
    assert!(Version(1, 0, 0) > Version(0, 99, 99));
    assert_eq!(Version(0, 2, 0).to_string(), "0.2.0");
}

#[test]
fn names_archives_per_target() {
    assert_eq!(
        archive_name("v0.2.0", "universal-apple-darwin"),
        "krill-v0.2.0-universal-apple-darwin.tar.gz"
    );
    assert_eq!(
        archive_name("v0.2.0", "x86_64-pc-windows-msvc"),
        "krill-v0.2.0-x86_64-pc-windows-msvc.zip"
    );
}

#[test]
fn finds_sum_for_asset() {
    let digest = "ab".repeat(32);
    let sums = format!(
        "{}  other.zip\n{}  krill-v0.2.0-universal-apple-darwin.tar.gz\n",
        "cd".repeat(32),
        digest.to_uppercase()
    );
    assert_eq!(
        expected_sum(&sums, "krill-v0.2.0-universal-apple-darwin.tar.gz"),
        Some(digest)
    );
    assert_eq!(expected_sum(&sums, "missing.tar.gz"), None);
    assert_eq!(expected_sum("short  a.zip\n", "a.zip"), None);
}

#[test]
fn release_without_target_asset_is_reported() {
    let release = parse(br#"{"tag_name":"v0.2.0","assets":[{"name":"SHA256SUMS","browser_download_url":"https://x/s"}]}"#)
        .ok()
        .unwrap();
    assert_eq!(release.version, Version(0, 2, 0));
    assert_eq!(release.asset("SHA256SUMS").ok(), Some("https://x/s"));
    let error = release
        .asset("krill-v0.2.0-universal-apple-darwin.tar.gz")
        .err()
        .unwrap();
    assert!(error.message.contains("v0.2.0"), "{}", error.message);
}

#[test]
fn rejects_unversioned_tag() {
    assert!(parse(br#"{"tag_name":"nightly"}"#).is_err());
}
