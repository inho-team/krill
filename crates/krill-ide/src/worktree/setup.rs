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
    let config = read_config(repo)?;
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

/// Reads the repository's `krill.toml`, or an empty table when it does not exist.
///
/// # Errors
///
/// Returns an error if the file cannot be read or is not valid TOML.
pub fn read_config(repo: &Path) -> io::Result<toml::Table> {
    let source = match fs::read_to_string(repo.join("krill.toml")) {
        Ok(source) => source,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(toml::Table::new()),
        Err(error) => return Err(error),
    };
    toml::from_str(&source).map_err(|error| io::Error::new(ErrorKind::InvalidData, error))
}
