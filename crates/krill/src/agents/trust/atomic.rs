use std::fs::{self, File, OpenOptions, Permissions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::thread;
use std::time::Duration;

static NEXT: AtomicU64 = AtomicU64::new(0);
const ATTEMPTS: u32 = 5;
const BACKOFF: Duration = Duration::from_millis(20);

pub(super) fn edit(
    path: &Path,
    create: bool,
    update: impl Fn(&str) -> io::Result<Option<String>>,
) -> io::Result<bool> {
    edit_with_permissions(path, create, false, update)
}

pub(crate) fn edit_private(
    path: &Path,
    update: impl Fn(&str) -> io::Result<Option<String>>,
) -> io::Result<bool> {
    edit_with_permissions(path, true, true, update)
}

fn edit_with_permissions(
    path: &Path,
    create: bool,
    private: bool,
    update: impl Fn(&str) -> io::Result<Option<String>>,
) -> io::Result<bool> {
    let mut attempt = 1;
    loop {
        match edit_once(path, create, private, &update) {
            // Agents rewrite their settings often; a later attempt usually sees a quiet file.
            Err(error) if error.kind() == io::ErrorKind::WouldBlock && attempt < ATTEMPTS => {
                thread::sleep(BACKOFF * attempt);
                attempt += 1;
            }
            result => return result,
        }
    }
}

fn edit_once(
    path: &Path,
    create: bool,
    private: bool,
    update: &impl Fn(&str) -> io::Result<Option<String>>,
) -> io::Result<bool> {
    let lock_path = tagged(path, "-lock")?;
    let lock = options().create(true).truncate(false).open(lock_path)?;
    lock.lock()?;
    let original = read(path)?;
    let (text, permissions) = match &original {
        Some((text, permissions)) => (text.as_str(), Some(permissions.clone())),
        None if create => ("", None),
        None => return Ok(false),
    };
    let force_private = private && permissions.as_ref().is_some_and(needs_private_mode);
    let Some(updated) = update(text)?.or_else(|| force_private.then(|| text.to_owned())) else {
        return Ok(false);
    };
    #[cfg(unix)]
    let permissions = if private {
        use std::os::unix::fs::PermissionsExt as _;
        Some(Permissions::from_mode(0o600))
    } else {
        permissions
    };
    let (temporary, file) = temporary(path)?;
    let result = write(file, &updated, permissions).and_then(|()| {
        // Other processes may update their settings without taking Krill's lock.
        if read(path)? != original {
            return Err(io::Error::new(
                io::ErrorKind::WouldBlock,
                "configuration changed while editing",
            ));
        }
        fs::rename(&temporary, path)
    });
    if result.is_err() {
        drop(fs::remove_file(temporary));
    }
    result.map(|()| true)
}

#[cfg(unix)]
fn needs_private_mode(permissions: &Permissions) -> bool {
    use std::os::unix::fs::PermissionsExt as _;
    permissions.mode() & 0o777 != 0o600
}

#[cfg(not(unix))]
fn needs_private_mode(_permissions: &Permissions) -> bool {
    false
}

fn read(path: &Path) -> io::Result<Option<(String, Permissions)>> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_file() => metadata,
        Ok(_) => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "configuration is not a regular file",
            ));
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    Ok(Some((fs::read_to_string(path)?, metadata.permissions())))
}

fn temporary(path: &Path) -> io::Result<(PathBuf, File)> {
    loop {
        let index = NEXT.fetch_add(1, Ordering::Relaxed);
        let temp = tagged(path, &format!("-{}-{index}.tmp", std::process::id()))?;
        match options().create_new(true).open(&temp) {
            Ok(file) => return Ok((temp, file)),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {}
            Err(error) => return Err(error),
        }
    }
}

fn tagged(path: &Path, suffix: &str) -> io::Result<PathBuf> {
    let mut name = path
        .file_name()
        .ok_or(io::ErrorKind::InvalidInput)?
        .to_owned();
    name.push(".krill");
    name.push(suffix);
    Ok(path.with_file_name(name))
}

fn options() -> OpenOptions {
    let mut options = File::options();
    let _options = options.read(true).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let _options = options.mode(0o600);
    }
    options
}

fn write(mut file: File, text: &str, permissions: Option<Permissions>) -> io::Result<()> {
    file.write_all(text.as_bytes())?;
    if let Some(permissions) = permissions {
        file.set_permissions(permissions)?;
    }
    file.sync_all()
}
