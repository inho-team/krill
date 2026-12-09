//! Bot settings read from `<KRILL_HOME>/config.toml`.
//!
//! Only the `[user]` and `[jobs]` tables are read here; other tables belong to other readers
//! and are ignored.

use std::path::Path;
use std::{fs, io};

use jiff::Timestamp;
use jiff::tz::TimeZone;
use serde::Deserialize;

/// Scheduled job sessions that may run at once when `config.toml` does not say.
pub const DEFAULT_MAX_PARALLEL: usize = 2;

/// Settings for scheduling and running bot jobs.
#[derive(Debug, Clone)]
pub struct BotsConfig {
    /// Time zone that cron schedules are read in.
    pub timezone: TimeZone,
    /// Scheduled job sessions that may run at once; at least one.
    pub max_parallel: usize,
    /// When the secretary's look-around is skipped.
    pub quiet_hours: QuietHours,
}

impl Default for BotsConfig {
    fn default() -> Self {
        Self {
            timezone: TimeZone::system(),
            max_parallel: DEFAULT_MAX_PARALLEL,
            quiet_hours: QuietHours::default(),
        }
    }
}

/// A daily span of local wall-clock time during which the secretary's look-around stays quiet.
///
/// The span starts at `start` and ends just before `end`, both minutes after local midnight. A
/// span whose end is earlier than its start wraps past midnight, and equal ends mean no quiet
/// time at all.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct QuietHours {
    start: u16,
    end: u16,
}

impl Default for QuietHours {
    /// 23:00 to 07:00.
    fn default() -> Self {
        Self {
            start: 23 * 60,
            end: 7 * 60,
        }
    }
}

impl QuietHours {
    /// Parses `HH:MM-HH:MM` in 24-hour time, such as `23:00-07:00`.
    ///
    /// # Errors
    ///
    /// Returns [`io::ErrorKind::InvalidData`] for text in any other form or an hour or minute
    /// out of range.
    pub fn parse(text: &str) -> io::Result<Self> {
        let bad = || invalid(format!("quiet_hours {text:?} is not HH:MM-HH:MM"));
        let (start, end) = text.split_once('-').ok_or_else(bad)?;
        Ok(Self {
            start: minute_of_day(start).ok_or_else(bad)?,
            end: minute_of_day(end).ok_or_else(bad)?,
        })
    }

    /// Whether the Unix-millisecond instant `at` falls in the quiet span in `tz`.
    ///
    /// An instant that cannot be placed on the calendar is never quiet.
    pub fn contains(self, at: i64, tz: &TimeZone) -> bool {
        let Ok(stamp) = Timestamp::from_millisecond(at) else {
            return false;
        };
        let time = tz.to_datetime(stamp);
        let minute = u16::try_from(i32::from(time.hour()) * 60 + i32::from(time.minute()))
            .unwrap_or_default();
        if self.start <= self.end {
            self.start <= minute && minute < self.end
        } else {
            minute >= self.start || minute < self.end
        }
    }
}

fn minute_of_day(text: &str) -> Option<u16> {
    let (hour, minute) = text.trim().split_once(':')?;
    let hour: u16 = hour.parse().ok()?;
    let minute: u16 = minute.parse().ok()?;
    (hour < 24 && minute < 60).then_some(hour * 60 + minute)
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct File {
    user: User,
    jobs: Jobs,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct User {
    timezone: Option<String>,
    quiet_hours: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Jobs {
    max_parallel: Option<usize>,
}

/// Parses `config.toml` text.
///
/// A missing time zone means the system time zone, a missing or zero `max_parallel` means
/// [`DEFAULT_MAX_PARALLEL`], and missing `quiet_hours` means [`QuietHours::default`].
///
/// # Errors
///
/// Returns [`io::ErrorKind::InvalidData`] for text that is not TOML, values of the wrong type,
/// an unknown time zone name, or `quiet_hours` that [`QuietHours::parse`] rejects.
pub fn parse(text: &str) -> io::Result<BotsConfig> {
    let file: File = toml::from_str(text).map_err(|error| invalid(error.to_string()))?;
    let timezone = match file.user.timezone.as_deref() {
        Some(name) => TimeZone::get(name)
            .map_err(|error| invalid(format!("unknown time zone {name}: {error}")))?,
        None => TimeZone::system(),
    };
    let quiet_hours = match file.user.quiet_hours.as_deref() {
        Some(text) => QuietHours::parse(text)?,
        None => QuietHours::default(),
    };
    Ok(BotsConfig {
        timezone,
        max_parallel: file
            .jobs
            .max_parallel
            .filter(|&limit| limit > 0)
            .unwrap_or(DEFAULT_MAX_PARALLEL),
        quiet_hours,
    })
}

/// Reads `config.toml` in the krill home; a missing file gives the defaults.
///
/// # Errors
///
/// Returns the read error, or the errors of [`parse`].
pub fn load(home: &Path) -> io::Result<BotsConfig> {
    match fs::read_to_string(home.join("config.toml")) {
        Ok(text) => parse(&text),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(BotsConfig::default()),
        Err(error) => Err(error),
    }
}

fn invalid(message: String) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_jobs_and_user_tables_and_ignores_others() {
        let config = parse(
            "[agents.claude]\nargs = []\n[user]\ntimezone = \"Asia/Seoul\"\n\
             [jobs]\nmax_parallel = 1\n",
        )
        .unwrap();
        assert_eq!(config.max_parallel, 1);
        assert_eq!(config.timezone.iana_name(), Some("Asia/Seoul"));
    }

    #[test]
    fn defaults_apply_to_missing_or_zero_values() {
        assert_eq!(parse("").unwrap().max_parallel, DEFAULT_MAX_PARALLEL);
        assert_eq!(
            parse("[jobs]\nmax_parallel = 0\n").unwrap().max_parallel,
            DEFAULT_MAX_PARALLEL
        );
    }

    #[test]
    fn rejects_unknown_time_zone_and_bad_types() {
        assert!(parse("[user]\ntimezone = \"Mars/Base\"\n").is_err());
        assert!(parse("[jobs]\nmax_parallel = \"two\"\n").is_err());
    }

    #[test]
    fn quiet_hours_parse_and_wrap_past_midnight() {
        let seoul = TimeZone::get("Asia/Seoul").unwrap();
        // 2026-12-10 00:00 in Seoul.
        let midnight: i64 = 1_796_828_400_000;
        let at = |hour: i64, minute: i64| midnight + (hour * 60 + minute) * 60_000;
        let night = QuietHours::default();
        assert_eq!(QuietHours::parse("23:00-07:00").unwrap(), night);
        assert!(night.contains(at(23, 0), &seoul));
        assert!(night.contains(at(3, 0), &seoul));
        assert!(!night.contains(at(7, 0), &seoul));
        assert!(!night.contains(at(12, 0), &seoul));
        let lunch = QuietHours::parse(" 12:00 - 13:30 ").unwrap();
        assert!(lunch.contains(at(13, 29), &seoul));
        assert!(!lunch.contains(at(13, 30), &seoul));
        let never = QuietHours::parse("00:00-00:00").unwrap();
        assert!(!never.contains(at(0, 0), &seoul));
        for bad in ["", "23:00", "24:00-07:00", "23:60-07:00", "x-y"] {
            assert!(QuietHours::parse(bad).is_err(), "{bad}");
        }
        let config = parse("[user]\nquiet_hours = \"22:30-06:00\"\n").unwrap();
        assert_eq!(
            config.quiet_hours,
            QuietHours::parse("22:30-06:00").unwrap()
        );
        assert!(parse("[user]\nquiet_hours = \"late\"\n").is_err());
        assert_eq!(parse("").unwrap().quiet_hours, night);
    }

    #[test]
    fn missing_file_gives_defaults() {
        let config = load(Path::new("/nonexistent/krill-home")).unwrap();
        assert_eq!(config.max_parallel, DEFAULT_MAX_PARALLEL);
    }
}
