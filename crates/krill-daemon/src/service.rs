//! Registration of the fixed user service for the local daemon.

use std::env;
use std::ffi::{OsStr, OsString};
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::process::{self, Command, Stdio};
use std::time::{SystemTime, UNIX_EPOCH};

pub mod launchd;
pub mod systemd;

#[derive(Clone, Copy, Eq, PartialEq)]
pub(crate) enum Action {
    Install,
    Uninstall,
    Status,
}

/// Performs a user service action, or prints it when `KRILL_SERVICE_DRY_RUN=1`.
///
/// # Errors
///
/// Returns an error for invalid arguments, unsupported platforms, filesystem errors, or
/// failed service manager commands.
pub fn run(mut args: impl Iterator<Item = OsString>) -> io::Result<()> {
    let action = match (args.next().as_deref().and_then(OsStr::to_str), args.next()) {
        (Some("install"), None) => Action::Install,
        (Some("uninstall"), None) => Action::Uninstall,
        (Some("status"), None) => Action::Status,
        _ => {
            return Err(io::Error::other(
                "usage: krill-daemon service install|uninstall|status",
            ));
        }
    };
    let home = env::home_dir().ok_or_else(|| io::Error::other("cannot resolve home directory"))?;
    let exe = env::current_exe()?;
    let dry_run = env::var_os("KRILL_SERVICE_DRY_RUN").is_some_and(|value| value == "1");
    if action == Action::Install {
        validate_path(&home)?;
        validate_path(&exe)?;
    }
    crate::platform::service(action, &exe, &home, dry_run)
}

fn validate_path(path: &Path) -> io::Result<()> {
    if path.is_absolute()
        && path.to_str().is_some_and(|value| {
            value
                .chars()
                .all(|c| !c.is_control() && !matches!(c, '\u{fffe}' | '\u{ffff}'))
        })
    {
        return Ok(());
    }
    Err(io::Error::new(
        io::ErrorKind::InvalidInput,
        "service paths must be absolute UTF-8 without control characters",
    ))
}

fn uid() -> io::Result<u32> {
    let output = Command::new("id").arg("-u").output()?;
    if output.status.success() {
        String::from_utf8_lossy(&output.stdout)
            .trim()
            .parse()
            .map_err(io::Error::other)
    } else {
        Err(io::Error::other("id -u failed"))
    }
}

fn remove_file(path: &Path) -> io::Result<()> {
    match fs::remove_file(path) {
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(()),
        result => result,
    }
}

fn install_file(path: &Path, contents: &str, dry_run: bool) -> io::Result<()> {
    if dry_run {
        return writeln!(io::stdout().lock(), "write {}", path.display());
    }
    let parent = path
        .parent()
        .ok_or_else(|| io::Error::other("missing service directory"))?;
    fs::create_dir_all(parent)?;
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(io::Error::other)?;
    let staged = parent.join(format!(
        ".krill-service-{}-{}",
        process::id(),
        stamp.as_nanos()
    ));
    let mut file = OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&staged)?;
    let result = file
        .write_all(contents.as_bytes())
        .and_then(|()| fs::rename(&staged, path));
    if result.is_err() {
        drop(remove_file(&staged));
    }
    result
}

fn uninstall_file(path: &Path, dry_run: bool) -> io::Result<()> {
    if dry_run {
        writeln!(io::stdout().lock(), "remove {}", path.display())
    } else {
        remove_file(path)
    }
}

fn command(cmd: &mut Command, dry_run: bool) -> io::Result<()> {
    if dry_run {
        let mut out = io::stdout().lock();
        write!(out, "{}", cmd.get_program().to_string_lossy())?;
        for arg in cmd.get_args() {
            let value = arg.to_string_lossy();
            if value
                .chars()
                .all(|ch| ch.is_ascii_alphanumeric() || "/-._=".contains(ch))
            {
                write!(out, " {value}")?;
            } else {
                write!(out, " '{}'", value.replace('\'', "'\\''"))?;
            }
        }
        return writeln!(out);
    }
    let status = cmd.status()?;
    if status.success() {
        Ok(())
    } else {
        Err(io::Error::other(format!(
            "{} failed ({status})",
            cmd.get_program().to_string_lossy()
        )))
    }
}

fn quiet_success(cmd: &mut Command) -> io::Result<bool> {
    Ok(cmd
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()?
        .success())
}
