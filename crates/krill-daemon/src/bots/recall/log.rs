use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::Path;
use std::sync::{Mutex, PoisonError};

use jiff::{civil::DateTime, tz::TimeZone};
use krill_core::bots::memory::{self, Section};

use super::Hits;

const LOG_STAMP_BYTES: usize = 16;
const MAX_LOG_LINE: u64 = 4096;

pub(super) fn read(home: &Path, lock: &Mutex<()>, budget: &mut u64, hits: &mut Hits<'_>) {
    let (current, archives) = {
        // Open the current files together. Atomic replacement keeps the open snapshots stable.
        let _lock = lock.lock().unwrap_or_else(PoisonError::into_inner);
        (
            regular(&home.join("MEMORY.md")),
            archive_files(&home.join("memory")),
        )
    };
    let zone = TimeZone::system();
    if let Some(current) = current {
        let mut bytes = Vec::new();
        let mut bounded = current.take(*budget);
        let complete = bounded.read_to_end(&mut bytes).is_ok();
        *budget = bounded.limit();
        if complete
            && let Ok(text) = std::str::from_utf8(&bytes)
            && let Ok(doc) = memory::parse(text)
        {
            for line in doc.items(Section::Log) {
                consider(line, &zone, hits);
            }
        }
    }
    for file in archives {
        if *budget == 0 {
            break;
        }
        let mut reader = BufReader::new(file.take(*budget));
        let mut bytes = Vec::new();
        while read_line(&mut reader, &mut bytes) {
            if (bytes.ends_with(b"\n") || reader.get_ref().limit() > 0)
                && let Ok(line) = std::str::from_utf8(&bytes)
            {
                let line = line.trim_end();
                consider(line.strip_prefix("- ").unwrap_or(line), &zone, hits);
            }
        }
        *budget = reader.into_inner().limit();
    }
}

fn read_line(reader: &mut impl BufRead, bytes: &mut Vec<u8>) -> bool {
    bytes.clear();
    match reader.take(MAX_LOG_LINE + 1).read_until(b'\n', bytes) {
        Ok(0) | Err(_) => false,
        Ok(read) if read as u64 <= MAX_LOG_LINE => true,
        Ok(_) => {
            let ready = bytes.ends_with(b"\n") || reader.skip_until(b'\n').is_ok();
            bytes.clear();
            ready
        }
    }
}

#[cfg(unix)]
fn regular(path: &Path) -> Option<File> {
    use rustix::fs::{Mode, OFlags, open};

    let file = File::from(
        open(
            path,
            OFlags::RDONLY | OFlags::NONBLOCK | OFlags::NOFOLLOW | OFlags::CLOEXEC,
            Mode::empty(),
        )
        .ok()?,
    );
    file.metadata().ok()?.is_file().then_some(file)
}

#[cfg(not(unix))]
fn regular(path: &Path) -> Option<File> {
    path.symlink_metadata().ok()?.is_file().then_some(())?;
    File::open(path).ok()
}

fn archive_files(dir: &Path) -> Vec<File> {
    if !dir.symlink_metadata().is_ok_and(|meta| meta.is_dir()) {
        return Vec::new();
    }
    let mut paths: Vec<_> = fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension().is_some_and(|ext| ext == "md")
                && path
                    .file_stem()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("log-"))
        })
        .collect();
    paths.sort_unstable_by(|first, second| second.cmp(first));
    paths.iter().filter_map(|path| regular(path)).collect()
}

fn consider(line: &str, zone: &TimeZone, hits: &mut Hits<'_>) {
    let Some((stamp, message)) = line.split_at_checked(LOG_STAMP_BYTES) else {
        return;
    };
    let Ok(date) = DateTime::strptime("%Y-%m-%d %H:%M", stamp) else {
        return;
    };
    let Ok(at) = date.to_zoned_datetime(zone.clone()) else {
        return;
    };
    hits.consider(
        at.timestamp().as_millisecond(),
        "log",
        None,
        message.trim_start(),
    );
}
