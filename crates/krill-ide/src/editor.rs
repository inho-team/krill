//! File handling and project configuration for the editor.

pub mod file;
pub mod project;
pub mod settings;

/// Largest editable text size in bytes.
pub const EDIT_MAX_BYTES: usize = 5 * 1024 * 1024;
/// Largest editable line count.
pub const EDIT_MAX_LINES: usize = 50_000;
/// Largest file the editor will load.
pub const READ_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// Maximum number of document buffers open at once.
pub const MAX_OPEN_DOCS: usize = 200;

#[cfg(test)]
struct TempDir(std::path::PathBuf);

#[cfg(test)]
impl TempDir {
    fn new(label: &str) -> Self {
        let path =
            std::env::temp_dir().join(format!("krill-editor-{label}-{}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
}

#[cfg(test)]
impl Drop for TempDir {
    fn drop(&mut self) {
        let _result = std::fs::remove_dir_all(&self.0);
    }
}
