//! Reads the setup command from a repository's `krill.toml`.

use std::io;
use std::path::Path;
use std::{fs, io::ErrorKind};

/// Returns the configured setup command without executing it.
///
/// A missing file or setup key returns `None`.
///
/// # Errors
///
/// Returns an error for unreadable files, invalid TOML, or an invalid setup value.
pub fn read(repo: &Path) -> io::Result<Option<String>> {
    let source = match fs::read_to_string(repo.join("krill.toml")) {
        Ok(source) => source,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    let config: toml::Table =
        toml::from_str(&source).map_err(|error| io::Error::new(ErrorKind::InvalidData, error))?;
    let Some(worktree) = config.get("worktree") else {
        return Ok(None);
    };
    let table = worktree
        .as_table()
        .ok_or_else(|| io::Error::new(ErrorKind::InvalidData, "worktree must be a TOML table"))?;
    table
        .get("setup")
        .map(|setup| {
            setup.as_str().map(str::to_owned).ok_or_else(|| {
                io::Error::new(ErrorKind::InvalidData, "worktree.setup must be a string")
            })
        })
        .transpose()
}
