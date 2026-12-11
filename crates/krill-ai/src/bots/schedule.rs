//! Schedule parsing and next-run arithmetic for scheduled jobs.
//!
//! Times are Unix milliseconds in UTC. Cron fields match the wall clock of a caller-supplied time
//! zone: a local time skipped by a daylight-saving jump fires at the first valid instant after
//! it, and a local time that happens twice fires only at the earlier instant.

use std::time::Duration;

use jiff::Timestamp;
use jiff::civil::{Date, DateTime, Time};
use jiff::tz::{AmbiguousOffset, TimeZone};

use krill_core::store::StoreError;

/// Error code for schedule text that cannot be parsed or never fires.
pub const SCHEDULE_INVALID: &str = "schedule_invalid";

const MIN_GRACE: Duration = Duration::from_mins(2);
const MAX_GRACE: Duration = Duration::from_hours(2);
/// Field advances allowed when searching for the next cron time. A leap-day-only spec needs a
/// few hundred over an eight-year leap gap; a spec that never matches gives up here.
const MAX_SEARCH_STEPS: u32 = 4_096;
/// Occurrences counted when working out how many runs were missed; larger counts saturate.
const MAX_COUNTED: u32 = 100_000;

/// When a job runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Schedule {
    /// Repeats at a fixed interval.
    Every(Duration),
    /// Repeats on a five-field cron expression in the user's time zone.
    Cron(CronSpec),
    /// Runs once at a Unix-millisecond instant.
    At(i64),
    /// Runs once after a delay; [`parse`] turns this into [`Schedule::At`].
    In(Duration),
}

/// A parsed five-field cron expression: minute, hour, day of month, month, day of week.
///
/// Each field is a bit set of allowed values. As in Vixie cron, when both the day-of-month and
/// day-of-week fields are restricted a day matches if either does.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct CronSpec {
    minutes: u64,
    hours: u64,
    days: u64,
    months: u64,
    weekdays: u64,
    days_any: bool,
    weekdays_any: bool,
}

/// Whether a job should run now.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Due {
    /// Not due before this instant.
    NotYet(i64),
    /// Run once now; `missed` earlier occurrences are folded into this run.
    Run {
        /// Occurrences that will not run separately.
        missed: u32,
    },
    /// Do not run; every elapsed occurrence is missed.
    Skip {
        /// Occurrences that will not run.
        missed: u32,
    },
}

fn invalid(message: impl Into<String>) -> StoreError {
    StoreError::Orchestration {
        code: SCHEDULE_INVALID,
        message: message.into(),
    }
}

fn millis(duration: Duration) -> i64 {
    i64::try_from(duration.as_millis()).unwrap_or(i64::MAX)
}

/// Parses schedule text: `every 30m`, `every 2h`, a five-field cron expression, an ISO 8601
/// instant with an offset, or `in 30m`.
///
/// Durations take an `m`, `h`, or `d` suffix and must be positive. `in` is resolved against
/// `now` into [`Schedule::At`].
///
/// # Errors
///
/// Returns `schedule_invalid` when the text matches none of the forms.
pub fn parse(text: &str, now: i64) -> Result<Schedule, StoreError> {
    let text = text.trim();
    if let Some(rest) = text.strip_prefix("every ") {
        return parse_duration(rest).map(Schedule::Every);
    }
    if let Some(rest) = text.strip_prefix("in ") {
        let delay = parse_duration(rest)?;
        return Ok(Schedule::At(now.saturating_add(millis(delay))));
    }
    if text.split_whitespace().count() == 5 {
        return parse_cron(text).map(Schedule::Cron);
    }
    text.parse::<Timestamp>()
        .map(|at| Schedule::At(at.as_millisecond()))
        .map_err(|error| invalid(format!("schedule {text:?} is not recognized: {error}")))
}

fn parse_number(text: &str) -> Option<u64> {
    if text.is_empty() || !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn parse_duration(text: &str) -> Result<Duration, StoreError> {
    let text = text.trim();
    let bad = || {
        invalid(format!(
            "duration {text:?} must be a positive number of m, h, or d"
        ))
    };
    let unit = match text.chars().last() {
        Some('m') => 60,
        Some('h') => 60 * 60,
        Some('d') => 24 * 60 * 60,
        _ => return Err(bad()),
    };
    let count = text
        .get(..text.len().saturating_sub(1))
        .and_then(parse_number)
        .filter(|count| *count > 0)
        .ok_or_else(bad)?;
    count
        .checked_mul(unit)
        .map(Duration::from_secs)
        .ok_or_else(bad)
}

fn parse_cron(text: &str) -> Result<CronSpec, StoreError> {
    let fields: Vec<&str> = text.split_whitespace().collect();
    let [minute, hour, day, month, weekday] = fields.as_slice() else {
        return Err(invalid(format!("cron {text:?} needs five fields")));
    };
    let field = |value: &str, name: &str, min: u32, max: u32| {
        parse_field(value, min, max)
            .ok_or_else(|| invalid(format!("cron {name} field {value:?} is invalid")))
    };
    let weekdays = field(weekday, "weekday", 0, 7)?;
    Ok(CronSpec {
        minutes: field(minute, "minute", 0, 59)?,
        hours: field(hour, "hour", 0, 23)?,
        days: field(day, "day", 1, 31)?,
        months: field(month, "month", 1, 12)?,
        // 7 is another name for Sunday.
        weekdays: (weekdays | (weekdays >> 7)) & 0x7f,
        days_any: day.starts_with('*'),
        weekdays_any: weekday.starts_with('*'),
    })
}

fn parse_field(text: &str, min: u32, max: u32) -> Option<u64> {
    text.split(',')
        .try_fold(0, |bits, item| Some(bits | parse_item(item, min, max)?))
}

fn parse_item(item: &str, min: u32, max: u32) -> Option<u64> {
    let (range, step) = match item.split_once('/') {
        Some((range, step)) => (range, parse_number(step)?),
        None => (item, 1),
    };
    let step = u32::try_from(step).ok().filter(|step| *step > 0)?;
    let (start, end) = parse_range(range, min, max, item.contains('/'))?;
    let mut bits = 0;
    let mut value = start;
    while value <= end {
        bits |= 1_u64.checked_shl(value)?;
        value = value.saturating_add(step);
    }
    Some(bits)
}

fn parse_range(range: &str, min: u32, max: u32, stepped: bool) -> Option<(u32, u32)> {
    let value = |text: &str| {
        parse_number(text)
            .and_then(|number| u32::try_from(number).ok())
            .filter(|number| (min..=max).contains(number))
    };
    if range == "*" {
        return Some((min, max));
    }
    if let Some((start, end)) = range.split_once('-') {
        let (start, end) = (value(start)?, value(end)?);
        return (start <= end).then_some((start, end));
    }
    // `5/15` means from 5 through the end of the field.
    let start = value(range)?;
    Some((start, if stepped { max } else { start }))
}

fn has(bits: u64, value: i8) -> bool {
    u32::try_from(value)
        .ok()
        .and_then(|value| bits.checked_shr(value))
        .is_some_and(|rest| rest & 1 == 1)
}

fn next_bit(bits: u64, from: i8) -> Option<i8> {
    let from = u32::try_from(from).ok()?;
    let rest = bits.checked_shr(from).filter(|rest| *rest != 0)?;
    i8::try_from(from.saturating_add(rest.trailing_zeros())).ok()
}

/// A wall-clock minute being tested against a cron expression.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct Cursor {
    date: Date,
    hour: i8,
    minute: i8,
}

impl Cursor {
    fn next_month(self) -> Option<Self> {
        let date = if self.date.month() == 12 {
            Date::new(self.date.year().checked_add(1)?, 1, 1)
        } else {
            Date::new(self.date.year(), self.date.month().checked_add(1)?, 1)
        };
        Some(Self {
            date: date.ok()?,
            hour: 0,
            minute: 0,
        })
    }

    fn next_day(self) -> Option<Self> {
        Some(Self {
            date: self.date.tomorrow().ok()?,
            hour: 0,
            minute: 0,
        })
    }

    fn next_hour(self) -> Option<Self> {
        if self.hour >= 23 {
            return self.next_day();
        }
        Some(Self {
            hour: self.hour.checked_add(1)?,
            minute: 0,
            ..self
        })
    }

    fn next_minute(self) -> Option<Self> {
        if self.minute >= 59 {
            return self.next_hour();
        }
        Some(Self {
            minute: self.minute.checked_add(1)?,
            ..self
        })
    }

    fn datetime(self) -> Option<DateTime> {
        let time = Time::new(self.hour, self.minute, 0, 0).ok()?;
        Some(DateTime::from_parts(self.date, time))
    }
}

impl CronSpec {
    fn day_matches(&self, date: Date) -> bool {
        let day = has(self.days, date.day());
        let weekday = has(self.weekdays, date.weekday().to_sunday_zero_offset());
        if self.days_any || self.weekdays_any {
            day && weekday
        } else {
            day || weekday
        }
    }

    /// Returns `cursor` itself when it matches, otherwise the next candidate worth testing.
    fn seek(&self, cursor: Cursor) -> Option<Cursor> {
        if !has(self.months, cursor.date.month()) {
            return cursor.next_month();
        }
        if !self.day_matches(cursor.date) {
            return cursor.next_day();
        }
        if !has(self.hours, cursor.hour) {
            return match next_bit(self.hours, cursor.hour) {
                Some(hour) => Some(Cursor {
                    hour,
                    minute: 0,
                    ..cursor
                }),
                None => cursor.next_day(),
            };
        }
        if !has(self.minutes, cursor.minute) {
            return match next_bit(self.minutes, cursor.minute) {
                Some(minute) => Some(Cursor { minute, ..cursor }),
                None => cursor.next_hour(),
            };
        }
        Some(cursor)
    }

    fn next_after(&self, after: i64, tz: &TimeZone) -> Option<i64> {
        let local = tz.to_datetime(Timestamp::from_millisecond(after).ok()?);
        let mut cursor = Cursor {
            date: local.date(),
            hour: local.hour(),
            minute: local.minute(),
        }
        .next_minute()?;
        for _ in 0..MAX_SEARCH_STEPS {
            let next = self.seek(cursor)?;
            if next != cursor {
                cursor = next;
                continue;
            }
            // Wall-clock order is not instant order across a fold, so check the instant.
            match resolve(tz, cursor.datetime()?) {
                Some(at) if at > after => return Some(at),
                _ => cursor = cursor.next_minute()?,
            }
        }
        None
    }
}

/// Converts a local time to an instant: the transition for a skipped time, the earlier instant
/// for a repeated one.
fn resolve(tz: &TimeZone, local: DateTime) -> Option<i64> {
    let at = match tz.to_ambiguous_timestamp(local).offset() {
        AmbiguousOffset::Unambiguous { offset } | AmbiguousOffset::Fold { before: offset, .. } => {
            offset.to_timestamp(local).ok()?
        }
        AmbiguousOffset::Gap { after, .. } => {
            // Read with the later offset, a skipped time lands just before the transition.
            let inside = after.to_timestamp(local).ok()?;
            tz.following(inside).next()?.timestamp()
        }
    };
    Some(at.as_millisecond())
}

/// Returns the first occurrence strictly after `after`.
///
/// [`Schedule::Every`] and [`Schedule::In`] count from `after`. Returns `None` for a one-shot
/// instant that is not after `after`, or a cron expression that never matches.
pub fn next_after(schedule: &Schedule, after: i64, tz: &TimeZone) -> Option<i64> {
    match schedule {
        Schedule::Every(period) | Schedule::In(period) => {
            Some(after.saturating_add(millis(*period).max(1)))
        }
        Schedule::Cron(spec) => spec.next_after(after, tz),
        Schedule::At(at) => (*at > after).then_some(*at),
    }
}

/// Returns how late a run may start and still count as on time.
///
/// This is half the period that follows `after`, at least two minutes and at most two hours.
/// One-shot schedules get two minutes.
pub fn grace(schedule: &Schedule, after: i64, tz: &TimeZone) -> Duration {
    let period = match schedule {
        Schedule::Every(period) => Some(*period),
        Schedule::Cron(spec) => cron_period(spec, after, tz),
        Schedule::At(_) | Schedule::In(_) => None,
    };
    period.map_or(MIN_GRACE, |period| (period / 2).clamp(MIN_GRACE, MAX_GRACE))
}

fn cron_period(spec: &CronSpec, after: i64, tz: &TimeZone) -> Option<Duration> {
    let first = spec.next_after(after, tz)?;
    let second = spec.next_after(first, tz)?;
    u64::try_from(second.saturating_sub(first))
        .ok()
        .map(Duration::from_millis)
}

/// Counts occurrences `t` with `first <= t < now`, at least `first` itself, and returns the
/// count with the latest of them.
fn elapsed(schedule: &Schedule, first: i64, now: i64, tz: &TimeZone) -> (u32, i64) {
    match schedule {
        Schedule::Every(period) => {
            let step = millis(*period).max(1);
            let spans = now.saturating_sub(first).saturating_sub(1).max(0) / step;
            let count = u32::try_from(spans.saturating_add(1)).unwrap_or(u32::MAX);
            (count, first.saturating_add(spans.saturating_mul(step)))
        }
        Schedule::Cron(spec) => {
            let (mut count, mut latest) = (1, first);
            while count < MAX_COUNTED {
                match spec.next_after(latest, tz) {
                    Some(next) if next < now => (count, latest) = (count + 1, next),
                    _ => break,
                }
            }
            (count, latest)
        }
        Schedule::At(_) | Schedule::In(_) => (1, first),
    }
}

/// Decides whether a job whose next occurrence is `next_run_at` should run at `now`.
///
/// When the latest elapsed occurrence is within [`grace`], or `catch_up` is set, the job runs
/// once and the earlier occurrences count as missed. Otherwise every elapsed occurrence is
/// missed and the job waits for the next one.
pub fn due(schedule: &Schedule, next_run_at: i64, now: i64, catch_up: bool, tz: &TimeZone) -> Due {
    if now < next_run_at {
        return Due::NotYet(next_run_at);
    }
    let (count, latest) = elapsed(schedule, next_run_at, now, tz);
    let allowed = millis(grace(schedule, latest.saturating_sub(1), tz));
    if catch_up || now.saturating_sub(latest) <= allowed {
        Due::Run {
            missed: count.saturating_sub(1),
        }
    } else {
        Due::Skip { missed: count }
    }
}

/// Returns the occurrence to wait for once the occurrences up to `now` are handled.
///
/// The result is strictly after `now`; intervals keep the phase set by `next_run_at`. Returns
/// `next_run_at` itself when it is still ahead, and `None` for one-shot schedules.
pub fn following(schedule: &Schedule, next_run_at: i64, now: i64, tz: &TimeZone) -> Option<i64> {
    match schedule {
        Schedule::At(_) | Schedule::In(_) => None,
        _ if next_run_at > now => Some(next_run_at),
        Schedule::Every(period) => {
            let step = millis(*period).max(1);
            let spans = now.saturating_sub(next_run_at) / step;
            Some(next_run_at.saturating_add(spans.saturating_add(1).saturating_mul(step)))
        }
        Schedule::Cron(spec) => spec.next_after(now, tz),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const MIN: i64 = 60_000;
    const HOUR: i64 = 60 * MIN;
    /// 2026-12-09T00:00:00Z.
    const T0: i64 = 1_796_774_400_000;
    const NOW: i64 = T0;

    fn utc() -> TimeZone {
        TimeZone::UTC
    }

    fn zone(name: &str) -> TimeZone {
        TimeZone::get(name).unwrap()
    }

    fn at(text: &str) -> i64 {
        text.parse::<Timestamp>().unwrap().as_millisecond()
    }

    fn every_60m() -> Schedule {
        Schedule::Every(Duration::from_hours(1))
    }

    fn cron(text: &str) -> Schedule {
        parse(text, NOW).unwrap()
    }

    fn assert_code<T: std::fmt::Debug>(result: Result<T, StoreError>) {
        match result {
            Err(StoreError::Orchestration { code, .. }) => assert_eq!(code, SCHEDULE_INVALID),
            other => panic!("expected {SCHEDULE_INVALID}, got {other:?}"),
        }
    }

    #[test]
    fn parses_supported_forms() {
        for text in [
            "every 30m",
            "every 2h",
            "30 8 * * *",
            "2026-12-10T09:00:00+09:00",
            "in 30m",
        ] {
            assert!(parse(text, NOW).is_ok(), "{text}");
        }
        assert!(parse("every 0m", NOW).is_err());
        assert!(parse("61 * * * *", NOW).is_err());
    }

    #[test]
    fn parse_resolves_forms() {
        assert_eq!(
            parse("every 2h", NOW).unwrap(),
            Schedule::Every(Duration::from_hours(2))
        );
        assert_eq!(parse("in 30m", NOW).unwrap(), Schedule::At(NOW + 30 * MIN));
        assert_eq!(
            parse("2026-12-10T09:00:00+09:00", NOW).unwrap(),
            Schedule::At(at("2026-12-10T00:00:00Z"))
        );
        assert!(matches!(cron("*/15 9-17 * * 1-5"), Schedule::Cron(_)));
    }

    #[test]
    fn rejects_malformed_text() {
        for text in [
            "",
            "every",
            "every 5x",
            "every -5m",
            "in 0m",
            "* * * *",
            "* * * * * *",
            "* 24 * * *",
            "* * 0 * *",
            "* * * 13 *",
            "* * * * 8",
            "5-1 * * * *",
            "*/0 * * * *",
            "a * * * *",
            "2026-12-10T09:00:00",
        ] {
            assert_code(parse(text, NOW));
        }
    }

    #[test]
    fn cron_lists_ranges_and_steps() {
        let tz = utc();
        let spec = cron("0,30 9-10 * * *");
        let mut times = Vec::new();
        let mut after = T0;
        for _ in 0..5 {
            after = next_after(&spec, after, &tz).unwrap();
            times.push(after);
        }
        assert_eq!(
            times,
            vec![
                T0 + 9 * HOUR,
                T0 + 9 * HOUR + 30 * MIN,
                T0 + 10 * HOUR,
                T0 + 10 * HOUR + 30 * MIN,
                T0 + 33 * HOUR,
            ]
        );
        let stepped = cron("*/20 * * * *");
        assert_eq!(next_after(&stepped, T0 + MIN, &tz), Some(T0 + 20 * MIN));
    }

    #[test]
    fn day_and_weekday_match_either() {
        let tz = utc();
        // 2026-12-09 is a Wednesday. Day 15 or Mondays: next is Monday 2026-12-14.
        let spec = cron("0 0 15 * 1");
        assert_eq!(next_after(&spec, T0, &tz), Some(at("2026-12-14T00:00:00Z")));
        let after = at("2026-12-14T00:00:00Z");
        assert_eq!(
            next_after(&spec, after, &tz),
            Some(at("2026-12-15T00:00:00Z"))
        );
        // Weekday only, with 7 meaning Sunday.
        assert_eq!(
            next_after(&cron("0 0 * * 7"), T0, &tz),
            Some(at("2026-12-13T00:00:00Z"))
        );
        // Day only.
        assert_eq!(
            next_after(&cron("0 0 1 * *"), T0, &tz),
            Some(at("2027-01-01T00:00:00Z"))
        );
    }

    #[test]
    fn impossible_cron_never_fires() {
        assert_eq!(next_after(&cron("0 0 31 2 *"), T0, &utc()), None);
    }

    #[test]
    fn leap_day_cron_skips_non_leap_century() {
        // 2100 is not a leap year, so the next February 29 after 2097 is in 2104.
        assert_eq!(
            next_after(&cron("0 0 29 2 *"), at("2097-03-01T00:00:00Z"), &utc()),
            Some(at("2104-02-29T00:00:00Z"))
        );
    }

    #[test]
    fn daily_time_survives_dst() {
        let spec = cron("30 8 * * *");
        let ny = zone("America/New_York");
        let first = next_after(&spec, at("2026-03-07T12:00:00Z"), &ny).unwrap();
        assert_eq!(first, at("2026-03-07T13:30:00Z"));
        assert_eq!(
            next_after(&spec, first, &ny),
            Some(at("2026-03-08T12:30:00Z"))
        );
        let first = next_after(&spec, at("2026-10-31T12:00:00Z"), &ny).unwrap();
        assert_eq!(first, at("2026-10-31T12:30:00Z"));
        assert_eq!(
            next_after(&spec, first, &ny),
            Some(at("2026-11-01T13:30:00Z"))
        );
        let seoul = zone("Asia/Seoul");
        let mut after = at("2026-03-07T00:00:00Z");
        for day in ["2026-03-07", "2026-03-08", "2026-03-09"] {
            after = next_after(&spec, after, &seoul).unwrap();
            assert_eq!(after, at(&format!("{day}T23:30:00Z")));
        }
    }

    #[test]
    fn dst_gap_and_fold() {
        let ny = zone("America/New_York");
        // 02:30 does not exist on 2026-03-08; the first valid time after it is 03:00 EDT.
        let gap = cron("30 2 * * *");
        assert_eq!(
            next_after(&gap, at("2026-03-08T00:00:00Z"), &ny),
            Some(at("2026-03-08T07:00:00Z"))
        );
        // 01:30 happens twice on 2026-11-01; the earlier one counts, once.
        let fold = cron("30 1 * * *");
        let first = next_after(&fold, at("2026-11-01T00:00:00Z"), &ny).unwrap();
        assert_eq!(first, at("2026-11-01T05:30:00Z"));
        assert_eq!(
            next_after(&fold, first, &ny),
            Some(at("2026-11-02T06:30:00Z"))
        );
    }

    #[test]
    fn interval_and_one_shot_next() {
        let tz = utc();
        assert_eq!(next_after(&every_60m(), T0, &tz), Some(T0 + HOUR));
        let once = Schedule::At(T0 + HOUR);
        assert_eq!(next_after(&once, T0, &tz), Some(T0 + HOUR));
        assert_eq!(next_after(&once, T0 + HOUR, &tz), None);
    }

    #[test]
    fn grace_is_half_period_clamped() {
        let tz = utc();
        assert_eq!(grace(&every_60m(), T0, &tz), Duration::from_mins(30));
        let short = Schedule::Every(Duration::from_mins(1));
        assert_eq!(grace(&short, T0, &tz), Duration::from_mins(2));
        let long = Schedule::Every(Duration::from_hours(24));
        assert_eq!(grace(&long, T0, &tz), Duration::from_hours(2));
        assert_eq!(
            grace(&cron("*/10 * * * *"), T0, &tz),
            Duration::from_mins(5)
        );
        assert_eq!(grace(&Schedule::At(T0), T0, &tz), Duration::from_mins(2));
    }

    #[test]
    fn missed_runs_merge_into_one() {
        assert_eq!(
            due(&every_60m(), T0, T0 + 6 * HOUR, true, &utc()),
            Due::Run { missed: 5 }
        );
        assert_eq!(
            due(&every_60m(), T0, T0 + 6 * HOUR, false, &utc()),
            Due::Skip { missed: 6 }
        );
    }

    #[test]
    fn within_grace_runs_without_missed() {
        assert_eq!(
            due(&every_60m(), T0, T0 + 20 * MIN, true, &utc()),
            Due::Run { missed: 0 }
        );
        assert_eq!(
            due(&every_60m(), T0, T0 + 20 * MIN, false, &utc()),
            Due::Run { missed: 0 }
        );
        assert_eq!(
            due(&every_60m(), T0, T0, false, &utc()),
            Due::Run { missed: 0 }
        );
    }

    #[test]
    fn not_yet_reports_next() {
        assert_eq!(
            due(&every_60m(), T0, T0 - MIN, true, &utc()),
            Due::NotYet(T0)
        );
    }

    #[test]
    fn late_one_shot_follows_catch_up() {
        let once = Schedule::At(T0);
        assert_eq!(
            due(&once, T0, T0 + HOUR, true, &utc()),
            Due::Run { missed: 0 }
        );
        assert_eq!(
            due(&once, T0, T0 + HOUR, false, &utc()),
            Due::Skip { missed: 1 }
        );
    }

    #[test]
    fn cron_missed_runs_are_counted() {
        let spec = cron("0 * * * *");
        assert_eq!(
            due(&spec, T0, T0 + 6 * HOUR, true, &utc()),
            Due::Run { missed: 5 }
        );
    }

    #[test]
    fn following_keeps_interval_phase() {
        let tz = utc();
        assert_eq!(
            following(&every_60m(), T0, T0 + 6 * HOUR + MIN, &tz),
            Some(T0 + 7 * HOUR)
        );
        assert_eq!(
            following(&every_60m(), T0, T0 + 6 * HOUR, &tz),
            Some(T0 + 7 * HOUR)
        );
        assert_eq!(
            following(&cron("0 * * * *"), T0, T0 + 30 * MIN, &tz),
            Some(T0 + HOUR)
        );
        assert_eq!(following(&Schedule::At(T0), T0, T0, &tz), None);
    }
}
