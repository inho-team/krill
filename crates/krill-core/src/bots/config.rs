//! Bot settings read from `<KRILL_HOME>/config.toml`.
//!
//! Only the `[user]` and `[jobs]` tables are read here; other tables belong to other readers
//! and are ignored.

use std::path::Path;
use std::{fs, io};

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
}

impl Default for BotsConfig {
    fn default() -> Self {
        Self {
            timezone: TimeZone::system(),
            max_parallel: DEFAULT_MAX_PARALLEL,
        }
    }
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
}

#[derive(Default, Deserialize)]
#[serde(default)]
struct Jobs {
    max_parallel: Option<usize>,
}

/// Parses `config.toml` text.
///
/// A missing time zone means the system time zone and a missing or zero `max_parallel` means
/// [`DEFAULT_MAX_PARALLEL`].
///
/// # Errors
///
/// Returns [`io::ErrorKind::InvalidData`] for text that is not TOML, values of the wrong type,
/// or an unknown time zone name.
pub fn parse(text: &str) -> io::Result<BotsConfig> {
    let file: File = toml::from_str(text).map_err(|error| invalid(error.to_string()))?;
    let timezone = match file.user.timezone.as_deref() {
        Some(name) => TimeZone::get(name)
            .map_err(|error| invalid(format!("unknown time zone {name}: {error}")))?,
        None => TimeZone::system(),
    };
    Ok(BotsConfig {
        timezone,
        max_parallel: file
            .jobs
            .max_parallel
            .filter(|&limit| limit > 0)
            .unwrap_or(DEFAULT_MAX_PARALLEL),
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
    fn missing_file_gives_defaults() {
        let config = load(Path::new("/nonexistent/krill-home")).unwrap();
        assert_eq!(config.max_parallel, DEFAULT_MAX_PARALLEL);
    }
}
