//! Time arguments for the ticket, agenda and job commands.
//!
//! Times are read and shown in the user's time zone, the one the daemon uses: `[user] timezone`
//! in the krill home's `config.toml`, or the system time zone.

use std::fs;
use std::path::Path;
use std::sync::OnceLock;

use jiff::civil::{Date, DateTime, Time};
use jiff::tz::TimeZone;
use jiff::{Span, Timestamp, ZonedDateTime};
use krill_protocol::paths::SessionPaths;
use serde::Deserialize;

use super::Error;

const MINUTE_MS: i64 = 60 * 1000;
const FORMS: &str = "예: 2026-12-10T15:00, today 15:00, tomorrow 9am";

/// Returns the current time in the user's time zone.
pub(super) fn now() -> ZonedDateTime {
    Timestamp::now().to_zoned_datetime(zone())
}

/// Returns the user's time zone, read once per process.
///
/// The CLI talks to the daemon of the same krill home, so it reads the same `config.toml`.
pub(super) fn zone() -> TimeZone {
    static ZONE: OnceLock<TimeZone> = OnceLock::new();
    ZONE.get_or_init(|| {
        SessionPaths::resolve()
            .ok()
            .and_then(|paths| configured_zone(&paths.root))
            .unwrap_or_else(TimeZone::system)
    })
    .clone()
}

/// Reads `[user] timezone` from the `config.toml` two levels above a session root.
fn configured_zone(session_root: &Path) -> Option<TimeZone> {
    let home = session_root
        .parent()
        .and_then(Path::parent)
        .unwrap_or(session_root);
    zone_from(&fs::read_to_string(home.join("config.toml")).ok()?)
}

/// Parses the time zone the way the daemon's `bots::config` does; anything unreadable means
/// the system time zone there, so it gives `None` here.
fn zone_from(text: &str) -> Option<TimeZone> {
    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct File {
        user: User,
    }

    #[derive(Default, Deserialize)]
    #[serde(default)]
    struct User {
        timezone: Option<String>,
    }

    let file: File = toml::from_str(text).ok()?;
    TimeZone::get(file.user.timezone.as_deref()?).ok()
}

/// Parses an absolute time argument into Unix milliseconds.
///
/// Accepts an ISO 8601 instant with an offset, an ISO 8601 local date and time or date (read in
/// the time zone of `now`), and `today` or `tomorrow` with an optional clock time such as
/// `15:00`, `9am` or `12:30pm`.
pub(super) fn parse_when(text: &str, now: &ZonedDateTime) -> Result<i64, Error> {
    let text = text.trim();
    if let Ok(at) = text.parse::<Timestamp>() {
        return Ok(at.as_millisecond());
    }
    local_time(text, now)
        .and_then(|local| local.to_zoned_datetime(now.time_zone().clone()).ok())
        .map(|zoned| zoned.timestamp().as_millisecond())
        .ok_or_else(|| invalid(text))
}

/// Reads a wall-clock time without an offset: `today`/`tomorrow` forms or ISO 8601.
fn local_time(text: &str, now: &ZonedDateTime) -> Option<DateTime> {
    let lower = text.to_ascii_lowercase();
    let relative = [("today", 0), ("tomorrow", 1)]
        .into_iter()
        .find_map(|(word, days)| lower.strip_prefix(word).map(|rest| (rest.trim(), days)));
    if let Some((clock, days)) = relative {
        let time = if clock.is_empty() {
            Some(Time::midnight())
        } else {
            parse_clock(clock)
        };
        return day(now, days)
            .zip(time)
            .map(|(date, time)| DateTime::from_parts(date, time));
    }
    text.parse::<DateTime>().ok().or_else(|| {
        text.parse::<Date>()
            .ok()
            .map(|date| date.to_datetime(Time::midnight()))
    })
}

/// Parses a reminder: `-15m`, `-2h` or `-1d` before `start`, or any absolute form.
pub(super) fn parse_remind(text: &str, start: i64, now: &ZonedDateTime) -> Result<i64, Error> {
    let Some(offset) = text.trim().strip_prefix('-') else {
        return parse_when(text, now);
    };
    let (count, unit) = if let Some(count) = offset.strip_suffix('m') {
        (count, MINUTE_MS)
    } else if let Some(count) = offset.strip_suffix('h') {
        (count, 60 * MINUTE_MS)
    } else if let Some(count) = offset.strip_suffix('d') {
        (count, 24 * 60 * MINUTE_MS)
    } else {
        return Err(invalid(text));
    };
    Some(count)
        .filter(|count| !count.is_empty() && count.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|count| count.parse::<i64>().ok())
        .and_then(|count| count.checked_mul(unit))
        .and_then(|before| start.checked_sub(before))
        .ok_or_else(|| invalid(text))
}

/// Returns the same wall-clock time `days` calendar days after `at`, in the user's time zone.
pub(super) fn days_after(at: i64, days: i64) -> Result<i64, Error> {
    Timestamp::from_millisecond(at)
        .ok()
        .and_then(|stamp| {
            stamp
                .to_zoned_datetime(zone())
                .checked_add(Span::new().days(days))
                .ok()
        })
        .map(|later| later.timestamp().as_millisecond())
        .ok_or_else(|| Error::failure("날짜 범위를 계산하지 못했습니다"))
}

/// Returns the start of the day `days` after today, in Unix milliseconds.
pub(super) fn day_start(now: &ZonedDateTime, days: i64) -> Result<i64, Error> {
    day(now, days)
        .and_then(|date| {
            date.to_datetime(Time::midnight())
                .to_zoned_datetime(now.time_zone().clone())
                .ok()
        })
        .map(|zoned| zoned.timestamp().as_millisecond())
        .ok_or_else(|| Error::failure("날짜 범위를 계산하지 못했습니다"))
}

/// Formats Unix milliseconds as `YYYY-MM-DD HH:MM` in the user's time zone.
pub(super) fn show(at: i64) -> String {
    let Ok(stamp) = Timestamp::from_millisecond(at) else {
        return at.to_string();
    };
    let local = zone().to_datetime(stamp);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}",
        local.year(),
        local.month(),
        local.day(),
        local.hour(),
        local.minute()
    )
}

/// Formats an optional time, or `-` when absent.
pub(super) fn show_optional(at: Option<i64>) -> String {
    at.map_or_else(|| "-".into(), show)
}

fn day(now: &ZonedDateTime, days: i64) -> Option<Date> {
    now.date().checked_add(Span::new().days(days)).ok()
}

/// Parses `15:00`, `9am`, `3pm` or `12:30pm`.
fn parse_clock(text: &str) -> Option<Time> {
    let (clock, pm) = if let Some(clock) = text.strip_suffix("am") {
        (clock.trim_end(), Some(false))
    } else if let Some(clock) = text.strip_suffix("pm") {
        (clock.trim_end(), Some(true))
    } else {
        (text, None)
    };
    let (hour, minute) = clock.split_once(':').unwrap_or((clock, "00"));
    let (hour, minute) = (two_digits(hour)?, two_digits(minute)?);
    let hour = match pm {
        None => hour,
        Some(_) if !(1..=12).contains(&hour) => return None,
        Some(false) => hour % 12,
        Some(true) => hour % 12 + 12,
    };
    Time::new(hour, minute, 0, 0).ok()
}

fn two_digits(part: &str) -> Option<i8> {
    if part.is_empty() || part.len() > 2 || !part.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    part.parse().ok()
}

fn invalid(text: &str) -> Error {
    Error::usage(format!("시각을 해석할 수 없습니다: {text} ({FORMS})"))
}

#[cfg(test)]
mod tests {
    use jiff::ZonedDateTime;

    use super::{parse_remind, parse_when, zone_from};

    const MINUTE: i64 = 60 * 1000;

    fn now() -> ZonedDateTime {
        "2026-12-10T10:20:00+09:00[+09:00]".parse().unwrap()
    }

    fn at(text: &str) -> i64 {
        text.parse::<jiff::Timestamp>().unwrap().as_millisecond()
    }

    #[test]
    fn parse_when_forms() {
        let cases = [
            ("2026-12-11T08:00:00Z", at("2026-12-11T08:00:00Z")),
            ("2026-12-11T08:00", at("2026-12-10T23:00:00Z")),
            ("2026-12-11 08:00", at("2026-12-10T23:00:00Z")),
            ("2026-12-11", at("2026-12-10T15:00:00Z")),
            ("today 15:00", at("2026-12-10T06:00:00Z")),
            ("Today 3pm", at("2026-12-10T06:00:00Z")),
            ("tomorrow 9am", at("2026-12-11T00:00:00Z")),
            ("tomorrow 12am", at("2026-12-10T15:00:00Z")),
            ("tomorrow 12:30pm", at("2026-12-11T03:30:00Z")),
            ("tomorrow", at("2026-12-10T15:00:00Z")),
        ];
        for (text, expected) in cases {
            assert_eq!(parse_when(text, &now()).ok(), Some(expected), "{text}");
        }
        for invalid in [
            "",
            "someday",
            "today 25:00",
            "tomorrow 13pm",
            "-15m",
            "today 9xm",
        ] {
            assert!(parse_when(invalid, &now()).is_err(), "{invalid}");
        }
    }

    #[test]
    fn parse_when_across_daylight_saving() {
        let new_york: ZonedDateTime = "2026-03-07T12:00:00-05:00[America/New_York]"
            .parse()
            .unwrap();
        // 02:30 does not exist on 2026-03-08; it resolves forward by the gap, to 03:30 EDT.
        for text in ["tomorrow 2:30am", "2026-03-08T02:30"] {
            assert_eq!(
                parse_when(text, &new_york).ok(),
                Some(at("2026-03-08T07:30:00Z")),
                "{text}"
            );
        }
        assert_eq!(
            parse_when("tomorrow 9am", &new_york).ok(),
            Some(at("2026-03-08T13:00:00Z"))
        );
        // 01:30 happens twice on 2026-11-01; the earlier instant (EDT) wins.
        assert_eq!(
            parse_when("2026-11-01T01:30", &new_york).ok(),
            Some(at("2026-11-01T05:30:00Z"))
        );
    }

    #[test]
    fn zone_from_reads_user_timezone_only() {
        let zone = zone_from("[user]\ntimezone = \"Asia/Seoul\"\nquiet_hours = \"23:00-07:00\"\n");
        assert_eq!(zone.unwrap().iana_name(), Some("Asia/Seoul"));
        for text in [
            "",
            "[user]\n",
            "[user]\ntimezone = \"Mars/Base\"\n",
            "[user]\ntimezone = 9\n",
            "not toml",
        ] {
            assert!(zone_from(text).is_none(), "{text}");
        }
    }

    #[test]
    fn parse_remind_is_relative_to_start() {
        let start = at("2026-12-10T06:00:00Z");
        let cases = [
            ("-15m", start - 15 * MINUTE),
            ("-2h", start - 120 * MINUTE),
            ("-1d", start - 24 * 60 * MINUTE),
            ("today 14:00", at("2026-12-10T05:00:00Z")),
        ];
        for (text, expected) in cases {
            assert_eq!(
                parse_remind(text, start, &now()).ok(),
                Some(expected),
                "{text}"
            );
        }
        for invalid in ["-", "-15", "-15x", "--15m", "-m"] {
            assert!(parse_remind(invalid, start, &now()).is_err(), "{invalid}");
        }
    }
}
