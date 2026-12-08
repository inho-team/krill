use std::fs::{self, DirBuilder, File, OpenOptions, Permissions};
use std::io;
use std::os::unix::fs::{DirBuilderExt, FileTypeExt, OpenOptionsExt, PermissionsExt};
use std::path::Path;
use std::process::Command;

pub(crate) use std::os::unix::net::UnixStream as Stream;

pub(crate) fn private_dir(path: &Path) -> io::Result<()> {
    DirBuilder::new().mode(0o700).recursive(true).create(path)?;
    if !fs::symlink_metadata(path)?.is_dir() {
        return Err(io::Error::from(io::ErrorKind::NotADirectory));
    }
    fs::set_permissions(path, Permissions::from_mode(0o700))
}

pub(crate) fn private_file(path: &Path) -> io::Result<File> {
    OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(path)
}

pub(crate) fn endpoint_is_socket(path: &Path) -> io::Result<bool> {
    Ok(fs::symlink_metadata(path)?.file_type().is_socket())
}

pub(crate) fn holder_command(executable: &Path) -> Command {
    use std::os::unix::process::CommandExt;

    // A core launched from a shell may be in the foreground process group.
    // Keep the holder out of that group without changing terminal signal dispositions.
    let mut command = Command::new(executable);
    let _configured = command.process_group(0);
    command
}
