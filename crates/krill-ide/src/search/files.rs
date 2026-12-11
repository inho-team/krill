use std::collections::BinaryHeap;
use std::path::Path;

use super::{MAX_FILES, SearchError, is_file, walk};

/// A sorted list of paths relative to a search root.
pub struct FileList {
    /// Paths using slash separators on every platform.
    pub paths: Vec<String>,
    /// Whether more paths matched than fit into the list.
    pub truncated: bool,
}

/// Return the sorted, bounded file paths under a search root.
///
/// # Errors
/// Returns an error if the root does not exist or is not a directory.
pub fn files(root: &Path) -> Result<FileList, SearchError> {
    let mut paths = BinaryHeap::new();
    let mut truncated = false;
    for entry in walk(root, &[], &[])?.filter_map(Result::ok).filter(is_file) {
        let Some(path) = relative_path(entry.path(), root) else {
            continue;
        };
        paths.push(path);
        if paths.len() > MAX_FILES {
            let _omitted = paths.pop();
            truncated = true;
        }
    }
    Ok(FileList {
        paths: paths.into_sorted_vec(),
        truncated,
    })
}

fn relative_path(path: &Path, root: &Path) -> Option<String> {
    let relative = path.strip_prefix(root).ok()?;
    let mut result = String::new();
    for component in relative.components() {
        if !result.is_empty() {
            result.push('/');
        }
        result.push_str(component.as_os_str().to_str()?);
    }
    Some(result)
}
