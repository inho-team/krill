//! Session snapshots and the independent holder generation counter.

use std::fs::{self, File};
use std::io::{self, BufReader, Write};
use std::path::{Path, PathBuf};

use super::{Saved, diagnostic};

pub(in crate::runtime) fn load(path: &Path) -> io::Result<(Saved, bool)> {
    match read(path) {
        Ok(saved) => Ok((saved, suffix(path, "recovering").try_exists()?)),
        Err(error)
            if matches!(
                error.kind(),
                io::ErrorKind::NotFound | io::ErrorKind::InvalidData
            ) =>
        {
            let backups = slots(path);
            if let Some((backup, saved)) = backups
                .iter()
                .find_map(|backup| read(backup).ok().map(|saved| (backup, saved)))
            {
                atomic(&suffix(path, "recovering"), |_| Ok(()))?;
                restore(path, backup)?;
                diagnostic(format_args!(
                    "restored session state from {}",
                    backup.display()
                ));
                return Ok((saved, true));
            }
            if error.kind() == io::ErrorKind::NotFound
                && backups
                    .iter()
                    .all(|backup| backup.try_exists().is_ok_and(|exists| !exists))
            {
                return Ok((Saved::default(), false));
            }
            Err(error)
        }
        Err(error) => Err(error),
    }
}

fn restore(path: &Path, backup: &Path) -> io::Result<()> {
    let tmp = suffix(path, "restore.tmp");
    copy_synced(backup, &tmp)?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    match fs::rename(path, suffix(path, &format!("corrupt.{stamp}"))) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    sync_parent(path)?;
    fs::rename(tmp, path)?;
    sync_parent(path)
}

fn read(path: &Path) -> io::Result<Saved> {
    serde_json::from_reader(BufReader::new(File::open(path)?)).map_err(|error| {
        let kind = error.io_error_kind().unwrap_or(io::ErrorKind::InvalidData);
        io::Error::new(kind, error)
    })
}

pub(super) fn save(saved: &Saved, path: &Path) -> io::Result<()> {
    atomic(path, |file| {
        serde_json::to_writer(file, saved).map_err(io::Error::other)
    })?;
    let [_, older] = slots(path);
    let tmp = suffix(path, "backup.tmp");
    copy_synced(path, &tmp)?;
    fs::rename(tmp, older)?;
    sync_parent(path)
}

fn slots(path: &Path) -> [PathBuf; 2] {
    let first = suffix(path, "backup.0");
    let second = suffix(path, "backup.1");
    let modified = |slot: &Path| slot.metadata().and_then(|file| file.modified()).ok();
    if modified(&first) >= modified(&second) {
        [first, second]
    } else {
        [second, first]
    }
}

pub(in crate::runtime) fn finish_recovery(path: &Path) -> io::Result<()> {
    fs::remove_file(suffix(path, "recovering"))?;
    sync_parent(path)
}

pub(in crate::runtime) fn generation_floor(path: &Path) -> io::Result<u64> {
    let marker = suffix(path, "generation");
    match fs::read_to_string(&marker) {
        Ok(record) => record.parse::<u64>().map_err(io::Error::other),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(0),
        Err(error) => Err(error),
    }
}

pub(in crate::runtime) fn record_generation(path: &Path, generation: u64) -> io::Result<()> {
    atomic(&suffix(path, "generation"), |file| {
        write!(file, "{generation}")
    })
}

fn atomic(path: &Path, write: impl FnOnce(&mut File) -> io::Result<()>) -> io::Result<()> {
    let tmp = suffix(path, "tmp");
    let mut file = temp_file(&tmp)?;
    write(&mut file)?;
    file.sync_all()?;
    drop(file);
    fs::rename(tmp, path)?;
    sync_parent(path)
}

fn copy_synced(source: &Path, destination: &Path) -> io::Result<()> {
    let mut file = temp_file(destination)?;
    let _bytes = io::copy(&mut File::open(source)?, &mut file)?;
    file.sync_all()
}

fn temp_file(path: &Path) -> io::Result<File> {
    match fs::remove_file(path) {
        Ok(()) => {}
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    crate::platform::private_file(path)
}

fn sync_parent(path: &Path) -> io::Result<()> {
    let directory = path
        .parent()
        .filter(|dir| !dir.as_os_str().is_empty())
        .unwrap_or_else(|| Path::new("."));
    File::open(directory)?.sync_all()
}

fn suffix(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".");
    name.push(suffix);
    name.into()
}
