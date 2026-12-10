//! Language server discovery and LSP client helpers.

pub mod jsonrpc;

#[cfg(test)]
mod tests {
    use std::path::Path;

    use krill_protocol::uri::{file_uri, path_of};

    #[test]
    fn uri_round_trips_non_ascii() {
        let path = Path::new("/tmp/a b/한.rs");
        let uri = file_uri("/tmp/a b/한.rs");
        assert_eq!(path_of(&uri).as_deref(), Some(path));
        assert_eq!(
            path_of("file:///tmp/a%20b/%ed%95%9c.rs").as_deref(),
            Some(path)
        );
        assert_eq!(
            path_of("file:///tmp/x%3a.rs").as_deref(),
            Some(Path::new("/tmp/x:.rs"))
        );
    }
}
