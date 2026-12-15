//! Labels for the status bar meters and the AI usage settings page.

use krill_protocol::power::{PowerMode, PowerStatus};
use krill_protocol::usage::{LimitFailure, LimitWindow, ProviderLimits, UsageProvider};

use crate::text;
use crate::theme;

/// Use at or above this share is shown in amber.
const WARN_PERCENT: f64 = 80.0;
/// Use at or above this share is shown in red.
const FULL_PERCENT: f64 = 95.0;

/// Returns the display name of `provider`.
#[must_use]
pub const fn provider_name(provider: UsageProvider) -> &'static str {
    match provider {
        UsageProvider::Claude => "Claude",
        UsageProvider::Codex => "Codex",
    }
}

/// Returns the fullest window of `limits`, the one that runs out first.
#[must_use]
pub fn fullest(limits: &ProviderLimits) -> Option<&LimitWindow> {
    limits
        .windows
        .iter()
        .max_by(|a, b| a.used_percent.total_cmp(&b.used_percent))
}

/// Returns the status bar chip of `limits`, such as `Claude 42%`, with its color.
///
/// A provider with no unexpired window shows no chip.
#[must_use]
pub fn usage_chip(limits: &ProviderLimits) -> Option<(String, u32)> {
    let window = fullest(limits)?;
    Some((
        format!(
            "{} {}%",
            provider_name(limits.provider),
            percent(window.used_percent)
        ),
        percent_color(window.used_percent),
    ))
}

/// Returns the color for a window used to `used` percent.
#[must_use]
pub fn percent_color(used: f64) -> u32 {
    if used >= FULL_PERCENT {
        theme::RED_TEXT
    } else if used >= WARN_PERCENT {
        theme::AMBER
    } else {
        theme::MUTED
    }
}

/// Rounds a share to a whole percent between 0 and 100.
#[must_use]
pub fn percent(used: f64) -> u32 {
    // Rounding through text avoids a lossy float cast; NaN counts as unused.
    let clamped = if used.is_nan() {
        0.0
    } else {
        used.clamp(0.0, 100.0)
    };
    format!("{clamped:.0}").parse().unwrap_or_default()
}

/// Names a window by its length: five hours, a week, a number of days, and so on.
#[must_use]
pub fn window_name(minutes: u32) -> String {
    match minutes {
        10_080 => text::chat::WINDOW_WEEK.get().to_owned(),
        1_440 => text::chat::WINDOW_DAY.get().to_owned(),
        minutes if minutes % 1_440 == 0 => text::chat::window_days(minutes / 1_440),
        minutes if minutes % 60 == 0 => text::chat::window_hours(minutes / 60),
        minutes => text::chat::window_minutes(minutes),
    }
}

/// Says when a window resets, relative to `now` in Unix seconds.
#[must_use]
pub fn resets_in(resets_at: u64, now: u64) -> String {
    let minutes = resets_at.saturating_sub(now) / 60;
    if minutes == 0 {
        return text::chat::RESETS_SOON.get().to_owned();
    }
    text::chat::resets_after(minutes / 1_440, minutes / 60 % 24, minutes % 60)
}

/// Explains why a provider's limits are missing or stale.
#[must_use]
pub fn failure_text(failure: LimitFailure) -> &'static str {
    match failure {
        LimitFailure::NoReport => text::chat::LIMIT_NO_REPORT,
        LimitFailure::ReportUnavailable => text::chat::LIMIT_REPORT_UNAVAILABLE,
        LimitFailure::NoLogLimits => text::chat::LIMIT_NO_LOG_LIMITS,
        LimitFailure::LogUnreadable => text::chat::LIMIT_LOG_UNREADABLE,
        LimitFailure::SourceUnreadable => text::chat::LIMIT_SOURCE_UNREADABLE,
        LimitFailure::Expired => text::chat::LIMIT_EXPIRED,
    }
    .get()
}

/// Returns the sleep prevention label and its color, or `None` where it cannot work.
#[must_use]
pub fn power_label(status: &PowerStatus) -> Option<(String, u32)> {
    if !status.supported {
        return None;
    }
    if status.error.is_some() {
        return Some((text::chat::POWER_FAILED.get().to_owned(), theme::RED_TEXT));
    }
    let label = match (status.mode, status.active) {
        (PowerMode::Off, _) => {
            return Some((text::chat::POWER_OFF.get().to_owned(), theme::MUTED));
        }
        (PowerMode::On, _) => text::chat::POWER_ON.get().to_owned(),
        (PowerMode::Agent, true) => text::chat::power_agents(status.working),
        (PowerMode::Agent, false) => text::chat::POWER_AGENT_IDLE.get().to_owned(),
    };
    let color = if status.active {
        theme::GREEN
    } else {
        theme::MUTED
    };
    Some((label, color))
}

/// Returns the mode a click on the sleep prevention chip moves to.
#[must_use]
pub const fn next_mode(mode: PowerMode) -> PowerMode {
    match mode {
        PowerMode::Agent => PowerMode::On,
        PowerMode::On => PowerMode::Off,
        PowerMode::Off => PowerMode::Agent,
    }
}

/// Returns the label counting remote connections.
#[must_use]
pub fn remote_label(connections: u32) -> String {
    text::chat::remote(connections)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn limits(provider: UsageProvider, used: &[f64]) -> ProviderLimits {
        ProviderLimits {
            provider,
            windows: used
                .iter()
                .map(|&used_percent| LimitWindow {
                    window_minutes: 300,
                    used_percent,
                    resets_at: None,
                })
                .collect(),
            plan: None,
            observed_ms: None,
            source: None,
            failure: None,
        }
    }

    #[test]
    fn chip_shows_the_fullest_window() {
        let chip = usage_chip(&limits(UsageProvider::Claude, &[12.4, 81.0]));
        assert_eq!(chip, Some(("Claude 81%".to_owned(), theme::AMBER)));
        assert_eq!(usage_chip(&limits(UsageProvider::Codex, &[])), None);
        assert_eq!(percent_color(97.0), theme::RED_TEXT);
        assert_eq!(percent(f64::NAN), 0);
        assert_eq!(percent(140.0), 100);
    }

    #[test]
    fn windows_and_resets_read_naturally() {
        assert_eq!(window_name(300), "5시간");
        assert_eq!(window_name(10_080), "주간");
        assert_eq!(window_name(2_880), "2일");
        assert_eq!(window_name(45), "45분");
        assert_eq!(resets_in(1_000, 2_000), "곧 초기화");
        assert_eq!(resets_in(10 * 60, 0), "10분 뒤 초기화");
        assert_eq!(resets_in(3 * 3_600 + 12 * 60, 0), "3시간 12분 뒤 초기화");
        assert_eq!(resets_in(2 * 86_400 + 5 * 3_600, 0), "2일 5시간 뒤 초기화");
        assert_eq!(resets_in(3 * 86_400 + 59, 0), "3일 뒤 초기화");
    }

    #[test]
    fn power_chip_follows_mode_and_cycles() {
        let status = |mode, active| PowerStatus {
            mode,
            active,
            supported: true,
            working: 2,
            error: None,
        };
        assert_eq!(
            power_label(&status(PowerMode::Agent, true)),
            Some(("깨어 있음 · 에이전트 2".to_owned(), theme::GREEN))
        );
        assert_eq!(
            power_label(&status(PowerMode::Off, false)).map(|label| label.0),
            Some("잠자기 허용".to_owned())
        );
        let unsupported = PowerStatus {
            supported: false,
            ..status(PowerMode::On, false)
        };
        assert_eq!(power_label(&unsupported), None);
        assert_eq!(next_mode(PowerMode::Agent), PowerMode::On);
        assert_eq!(next_mode(PowerMode::On), PowerMode::Off);
        assert_eq!(next_mode(PowerMode::Off), PowerMode::Agent);
    }
}
