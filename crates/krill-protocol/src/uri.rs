//! File URI conversion shared by the daemon and editor clients.

use std::fmt::Write as _;
use std::path::PathBuf;

/// Converts an absolute daemon path to a file URI.
pub fn file_uri(path: &str) -> String {
    let windows = has_drive(path.as_bytes());
    let mut uri = String::from("file://");
    uri.reserve(path.len());
    if windows {
        uri.push('/');
    }
    for (index, mut byte) in path.bytes().enumerate() {
        if windows && byte == b'\\' {
            byte = b'/';
        }
        if byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/')
            || (windows && index == 1)
        {
            uri.push(char::from(byte));
        } else {
            let _ = write!(uri, "%{byte:02X}");
        }
    }
    uri
}

/// Decodes a local file URI with an empty or `localhost` authority.
///
/// Returns none for non-file URIs, remote authorities, malformed escapes, encoded
/// slashes, null bytes, and non-UTF-8 paths. Windows drive paths use backslashes
/// in the result on every platform.
pub fn path_of(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    let path = rest.strip_prefix("localhost").unwrap_or(rest);
    let after_slash = path.strip_prefix('/')?;
    if path.contains(['?', '#']) {
        return None;
    }

    // A POSIX path can start with an escaped colon, so detect drives before decoding.
    let windows = has_drive(after_slash.as_bytes());
    let path = if windows { after_slash } else { path };
    let decoded = decode_path(path)?;
    if windows {
        Some(PathBuf::from(decoded.replace('/', "\\")))
    } else {
        Some(PathBuf::from(decoded))
    }
}

pub(crate) fn has_drive(bytes: &[u8]) -> bool {
    matches!(bytes, [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic())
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
    }

    #[test]
    fn path_of_round_trips_and_rejects_ambiguous_forms() {
        for p in [
            "/a/b.rs",
            "/tmp/a b/한.rs",
            "/x/#?%.rs",
            "/C:/literal",
            r"/x/a\b",
        ] {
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
            Some(PathBuf::from(r"z:\a b\한"))
        );
        for uri in [
            "untitled:1",
            "http://x/a",
            "file://host/a",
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
