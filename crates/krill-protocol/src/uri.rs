//! File URI conversion shared by the daemon and editor clients.

use std::fmt::Write as _;
use std::path::PathBuf;

/// Converts an absolute daemon path to a file URI.
///
/// Windows drive paths get an upper-case drive letter, verbatim `\\?\` prefixes
/// are dropped, and UNC paths put their server in the authority, so every
/// spelling of one Windows file yields one URI. Paths must be absolute; a
/// relative path produces a URI that [`path_of`] does not accept.
pub fn file_uri(path: &str) -> String {
    let owned = strip_windows_verbatim_prefix(path);
    let path = owned.as_ref();
    let mut uri = String::from("file://");
    uri.reserve(path.len() + 1);
    if let Some(unc) = path.strip_prefix(r"\\") {
        let (host, rest) = unc.split_once('\\').unwrap_or((unc, ""));
        encode_into(&mut uri, host, true);
        uri.push('/');
        encode_into(&mut uri, rest, true);
    } else if has_drive(path.as_bytes()) {
        uri.push('/');
        let mut chars = path.chars();
        if let Some(drive) = chars.next() {
            uri.push(drive.to_ascii_uppercase());
        }
        uri.push(':');
        encode_into(&mut uri, chars.as_str().get(1..).unwrap_or_default(), true);
    } else {
        encode_into(&mut uri, path, false);
    }
    uri
}

/// Decodes a file URI back to a daemon path.
///
/// An empty or `localhost` authority gives a local path and any other authority a
/// UNC path. A decoded path that starts with a drive (`/c:/…` or `/c%3A/…`) is a
/// Windows path with an upper-case drive and backslashes on every platform.
/// Returns none for non-file URIs, queries and fragments, malformed escapes,
/// encoded slashes, null bytes, and non-UTF-8 paths.
pub fn path_of(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    if rest.contains(['?', '#']) {
        return None;
    }
    let slash = rest.find('/')?;
    let (host, path) = rest.split_at(slash);
    let decoded = decode_path(path)?;
    if !host.is_empty() && host != "localhost" {
        let host = decode_path(host)?;
        if host.contains(['/', '\\']) {
            return None;
        }
        return Some(PathBuf::from(format!(
            r"\\{host}{}",
            decoded.replace('/', "\\")
        )));
    }
    let after_slash = decoded.get(1..).unwrap_or_default();
    if has_drive(after_slash.as_bytes()) || is_bare_drive(after_slash.as_bytes()) {
        let mut windows = after_slash.replace('/', "\\");
        if let Some(drive) = windows.get_mut(..1) {
            drive.make_ascii_uppercase();
        }
        if windows.len() == 2 {
            windows.push('\\');
        }
        return Some(PathBuf::from(windows));
    }
    Some(PathBuf::from(decoded))
}

/// Removes the Windows verbatim prefix, preserving the leading UNC separators.
pub fn strip_windows_verbatim_prefix(path: &str) -> std::borrow::Cow<'_, str> {
    if let Some(unc) = path.strip_prefix(r"\\?\UNC\") {
        return std::borrow::Cow::Owned(format!(r"\\{unc}"));
    }
    std::borrow::Cow::Borrowed(path.strip_prefix(r"\\?\").unwrap_or(path))
}

fn encode_into(uri: &mut String, part: &str, windows: bool) {
    for mut byte in part.bytes() {
        if windows && byte == b'\\' {
            byte = b'/';
        }
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/') {
            uri.push(char::from(byte));
        } else {
            let _ = write!(uri, "%{byte:02X}");
        }
    }
}

pub(crate) fn has_drive(bytes: &[u8]) -> bool {
    matches!(bytes, [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic())
}

fn is_bare_drive(bytes: &[u8]) -> bool {
    matches!(bytes, [drive, b':'] if drive.is_ascii_alphabetic())
}

fn decode_path(path: &str) -> Option<String> {
    let mut decoded = Vec::with_capacity(path.len());
    let mut bytes = path.bytes();
    while let Some(byte) = bytes.next() {
        let value = if byte == b'%' {
            (hex_value(bytes.next()?)? << 4) | hex_value(bytes.next()?)?
        } else {
            byte
        };
        if value == 0 || (byte == b'%' && value == b'/') {
            return None;
        }
        decoded.push(value);
    }
    String::from_utf8(decoded).ok()
}

fn hex_value(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::{file_uri, path_of};

    #[test]
    fn file_uri_percent_encodes() {
        assert_eq!(file_uri("/tmp/a b/한.rs"), "file:///tmp/a%20b/%ED%95%9C.rs");
        assert_eq!(file_uri("/x/#?%.rs"), "file:///x/%23%3F%25.rs");
        assert_eq!(file_uri(r"C:\src\a.rs"), "file:///C:/src/a.rs");
        assert_eq!(file_uri(r"c:\src\a b.rs"), "file:///C:/src/a%20b.rs");
        assert_eq!(file_uri(r"\\?\C:\src\a.rs"), "file:///C:/src/a.rs");
        assert_eq!(file_uri(r"\\srv\share\a.rs"), "file://srv/share/a.rs");
        assert_eq!(file_uri(r"\\?\UNC\srv\share\a.rs"), "file://srv/share/a.rs");
    }

    #[test]
    fn windows_uris_from_language_servers_decode_to_one_path() {
        let expected = Some(PathBuf::from(r"C:\src\a.rs"));
        for uri in [
            "file:///C:/src/a.rs",
            "file:///c:/src/a.rs",
            "file:///c%3A/src/a.rs",
            "file:///C%3a/src/a.rs",
        ] {
            assert_eq!(path_of(uri), expected, "{uri}");
        }
        assert_eq!(path_of("file:///c%3A"), Some(PathBuf::from(r"C:\")));
        assert_eq!(
            path_of("file://srv/share/a%20b.rs"),
            Some(PathBuf::from(r"\\srv\share\a b.rs"))
        );
        for p in [r"C:\src\a.rs", r"\\srv\share\a.rs"] {
            assert_eq!(path_of(&file_uri(p)), Some(PathBuf::from(p)), "{p}");
        }
    }

    #[test]
    fn path_of_round_trips_and_rejects_ambiguous_forms() {
        for p in ["/a/b.rs", "/tmp/a b/한.rs", "/x/#?%.rs", r"/x/a\b"] {
            assert_eq!(path_of(&file_uri(p)), Some(PathBuf::from(p)));
        }
        assert_eq!(path_of("file:///a/%ed%95%9c"), Some(PathBuf::from("/a/한")));
        assert_eq!(
            path_of("file://localhost/tmp/x%3a.rs"),
            Some(PathBuf::from("/tmp/x:.rs"))
        );
        assert_eq!(
            path_of("file:///C:/src/a.rs"),
            Some(PathBuf::from(r"C:\src\a.rs"))
        );
        assert_eq!(
            path_of(&file_uri("z:/a b/한")),
            Some(PathBuf::from(r"Z:\a b\한"))
        );
        for uri in [
            "untitled:1",
            "http://x/a",
            "file://host",
            "file://h%2Fx/a",
            "file:///a%2Fb",
            "file:///a%2fb",
            "file:///a%00",
            "file:///a/%FF",
            "file:///a%",
            "file:///a%G0",
            "file:///a?b",
            "file:///a#b",
        ] {
            assert_eq!(path_of(uri), None, "{uri}");
        }
    }
}
