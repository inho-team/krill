//! Labels for the status bar meters and the AI usage settings page.

use krill_protocol::power::{PowerMode, PowerStatus};
use krill_protocol::usage::{LimitFailure, LimitWindow, ProviderLimits, UsageProvider};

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
        10_080 => "주간".to_owned(),
        1_440 => "하루".to_owned(),
        minutes if minutes % 1_440 == 0 => format!("{}일", minutes / 1_440),
        minutes if minutes % 60 == 0 => format!("{}시간", minutes / 60),
        minutes => format!("{minutes}분"),
    }
}

/// Says when a window resets, relative to `now` in Unix seconds.
#[must_use]
pub fn resets_in(resets_at: u64, now: u64) -> String {
    let minutes = resets_at.saturating_sub(now) / 60;
    match (minutes / 1_440, minutes / 60 % 24, minutes % 60) {
        (0, 0, 0) => "곧 초기화".to_owned(),
        (0, 0, minute) => format!("{minute}분 뒤 초기화"),
        (0, hour, minute) => format!("{hour}시간 {minute}분 뒤 초기화"),
        (day, 0, _) => format!("{day}일 뒤 초기화"),
        (day, hour, _) => format!("{day}일 {hour}시간 뒤 초기화"),
    }
}

/// Explains why a provider's limits are missing or stale.
#[must_use]
pub const fn failure_text(failure: LimitFailure) -> &'static str {
    match failure {
        LimitFailure::NoReport => "아직 보고가 없어요. Claude Code를 한 번 실행하면 보입니다.",
        LimitFailure::ReportUnavailable => "Claude Code가 한도를 알려 주지 않았어요.",
        LimitFailure::NoLogLimits => "최근 Codex 기록에 한도가 없어요.",
        LimitFailure::LogUnreadable => "Codex 기록을 읽지 못했어요.",
        LimitFailure::SourceUnreadable => "계정 정보를 읽지 못했어요.",
        LimitFailure::Expired => "마지막으로 본 한도가 모두 지났어요.",
    }
}

/// Returns the sleep prevention label and its color, or `None` where it cannot work.
#[must_use]
pub fn power_label(status: &PowerStatus) -> Option<(String, u32)> {
    if !status.supported {
        return None;
    }
    if status.error.is_some() {
        return Some(("잠자기 방지 실패".to_owned(), theme::RED_TEXT));
    }
    let label = match (status.mode, status.active) {
        (PowerMode::Off, _) => return Some(("잠자기 허용".to_owned(), theme::MUTED)),
        (PowerMode::On, _) => "늘 깨어 있음".to_owned(),
        (PowerMode::Agent, true) => format!("깨어 있음 · 에이전트 {}", status.working),
        (PowerMode::Agent, false) => "에이전트 작업 때 깨어 있음".to_owned(),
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
    format!("원격 {connections}")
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
