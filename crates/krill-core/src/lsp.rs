//! Language server discovery and LSP client helpers.

pub mod client;
pub mod config;
pub mod discover;
pub mod jsonrpc;
pub mod root;
pub mod servers;

pub use discover::load_shell_env;

#[cfg(test)]
mod tests {
    use std::path::Path;

    use krill_protocol::uri::{file_uri, path_of};

    pub(super) struct TempDir(pub(super) std::path::PathBuf);

    impl TempDir {
        pub(super) fn new() -> Self {
            use std::sync::atomic::{AtomicU64, Ordering};
            static NEXT: AtomicU64 = AtomicU64::new(0);
            let id = NEXT.fetch_add(1, Ordering::Relaxed);
            let path = std::env::temp_dir().join(format!("krill-lsp-{}-{id}", std::process::id()));
            std::fs::create_dir(&path).unwrap();
            Self(path)
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _removed = std::fs::remove_dir_all(&self.0);
        }
    }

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
