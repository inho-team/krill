//! Which notifications the daemon sends, kept in a file beside the remote configuration.

use std::fs;
use std::io;
use std::os::unix::fs::DirBuilderExt;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};

use jiff::Timestamp;
use jiff::tz::TimeZone;
use krill_protocol::push::{PushKind, PushSettings};

use super::Kind;
use crate::runtime::diagnostic;

/// The current settings and the file that keeps them.
pub(super) struct Settings {
    path: PathBuf,
    current: Mutex<PushSettings>,
}

impl Settings {
    /// Reads the settings at `path`; a missing or unreadable file keeps every notification on.
    pub(super) fn load(path: PathBuf) -> Self {
        let current = read(&path).unwrap_or_else(|error| {
            diagnostic(format_args!(
                "cannot read push settings, sending every notification: {error}"
            ));
            PushSettings::default()
        });
        Self {
            path,
            current: Mutex::new(current),
        }
    }

    pub(super) fn get(&self) -> PushSettings {
        self.lock().clone()
    }

    /// Saves `settings` and then uses them; a failed save keeps the old ones.
    pub(super) fn set(&self, settings: PushSettings) -> io::Result<()> {
        let mut current = self.lock();
        write(&self.path, &settings)?;
        *current = settings;
        Ok(())
    }

    fn lock(&self) -> MutexGuard<'_, PushSettings> {
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Whether `settings` let a notice of `kind` out at `minute` after local midnight.
pub(super) fn allows(settings: &PushSettings, kind: Kind, minute: u16) -> bool {
    let kind = match kind {
        // A test is asked for by hand, so it always goes out.
        Kind::Test => return true,
        Kind::Blocked => PushKind::Blocked,
        Kind::Decision => PushKind::Decision,
        Kind::Done => PushKind::Done,
        Kind::Inbox => PushKind::Inbox,
    };
    settings.sends(kind) && !settings.quiet.is_some_and(|quiet| quiet.contains(minute))
}

/// The current minute after midnight in the daemon's time zone.
pub(super) fn local_minute() -> u16 {
    let now = TimeZone::system().to_datetime(Timestamp::now());
    u16::try_from(i32::from(now.hour()) * 60 + i32::from(now.minute())).unwrap_or_default()
}

fn read(path: &Path) -> io::Result<PushSettings> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            return Ok(PushSettings::default());
        }
        Err(error) => return Err(error),
    };
    let settings: PushSettings = toml::from_str(&text).map_err(io::Error::other)?;
    if !settings.is_valid() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "repeated muted kind or quiet hours out of range",
        ));
    }
    Ok(settings)
}

fn write(path: &Path, settings: &PushSettings) -> io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(parent)?;
    }
    let contents = toml::to_string(settings).map_err(io::Error::other)?;
    let temporary = path.with_extension("toml.pending");
    let result = fs::write(&temporary, contents).and_then(|()| fs::rename(&temporary, path));
    if result.is_err() {
        drop(fs::remove_file(temporary));
    }
    result
}

#[cfg(test)]
mod tests {
    use krill_protocol::push::{PushKind, PushSettings, QuietSpan};

    use super::{Kind, Settings, allows};

    #[test]
    fn switches_and_quiet_hours_hold_notices_back() {
        let all = PushSettings::default();
        assert!(allows(&all, Kind::Blocked, 0));
        let off = PushSettings {
            enabled: false,
            ..PushSettings::default()
        };
        assert!(!allows(&off, Kind::Inbox, 0));
        assert!(allows(&off, Kind::Test, 0));
        let no_done = PushSettings {
            muted: vec![PushKind::Done],
            ..PushSettings::default()
        };
        assert!(!allows(&no_done, Kind::Done, 0));
        assert!(allows(&no_done, Kind::Decision, 0));
        let night = PushSettings {
            quiet: Some(QuietSpan {
                start: 23 * 60,
                end: 7 * 60,
            }),
            ..PushSettings::default()
        };
        assert!(!allows(&night, Kind::Blocked, 2 * 60));
        assert!(allows(&night, Kind::Blocked, 9 * 60));
    }

    #[test]
    fn saved_settings_are_read_back() {
        let dir = std::env::temp_dir().join(format!("krill-push-settings-{}", std::process::id()));
        let path = dir.join("remote/push.toml");
        let settings = Settings::load(path.clone());
        assert_eq!(settings.get(), PushSettings::default());
        let quiet = PushSettings {
            muted: vec![PushKind::Inbox],
            quiet: Some(QuietSpan {
                start: 60,
                end: 120,
            }),
            ..PushSettings::default()
        };
        settings.set(quiet.clone()).unwrap();
        assert_eq!(Settings::load(path).get(), quiet);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
