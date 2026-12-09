//! `krill usage`: subscription limits known to the daemon.

use std::time::{SystemTime, UNIX_EPOCH};

use krill_client::Client;
use krill_protocol::api::Empty;
use krill_protocol::usage::{LIMITS, LimitWindow, LimitsResult, ProviderLimits, UsageProvider};

use super::{Error, call, options};

pub(super) mod stats;
use crate::output;

pub(super) fn execute(json: bool) -> Result<(), Error> {
    let client = Client::connect(&options()?)?;
    let limits: LimitsResult = call(&client, LIMITS, &Empty {})?;
    if json {
        return output::ok(&limits, true);
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    for provider in &limits.providers {
        show(provider, now)?;
    }
    Ok(())
}

fn show(limits: &ProviderLimits, now: u64) -> Result<(), Error> {
    let name = match limits.provider {
        UsageProvider::Claude => "Claude",
        UsageProvider::Codex => "Codex",
    };
    let plan = limits
        .plan
        .as_deref()
        .map_or_else(String::new, |plan| format!(" ({plan})"));
    let Some(observed) = limits.observed_ms.filter(|_| !limits.windows.is_empty()) else {
        let hint = match limits.provider {
            UsageProvider::Claude => "krill로 실행한 Claude 세션에서 받습니다",
            UsageProvider::Codex => "Codex 세션 기록에서 읽습니다",
        };
        return output::line(format_args!("{name}{plan}\t최근 기록 없음 · {hint}"));
    };
    output::line(format_args!(
        "{name}{plan}\t{} 기준",
        ago(now.saturating_sub(observed / 1000))
    ))?;
    for window in &limits.windows {
        output::line(format_args!("  {}", describe(window, now)))?;
    }
    Ok(())
}

fn describe(window: &LimitWindow, now: u64) -> String {
    let span = match window.window_minutes {
        300 => "5시간".to_owned(),
        10_080 => "주간".to_owned(),
        minutes if minutes % 1440 == 0 => format!("{}일", minutes / 1440),
        minutes if minutes % 60 == 0 => format!("{}시간", minutes / 60),
        minutes => format!("{minutes}분"),
    };
    let reset = window.resets_at.map_or_else(String::new, |at| {
        if at <= now {
            " · 이미 초기화됨".to_owned()
        } else {
            format!(" · {} 뒤 초기화", duration(at - now))
        }
    });
    format!("{span}\t{:.0}% 사용{reset}", window.used_percent)
}

fn ago(seconds: u64) -> String {
    if seconds < 60 {
        "방금".to_owned()
    } else {
        format!("{} 전", duration(seconds))
    }
}

fn duration(seconds: u64) -> String {
    let minutes = seconds / 60;
    let (days, hours, minutes) = (minutes / 1440, minutes / 60 % 24, minutes % 60);
    match (days, hours) {
        (0, 0) => format!("{minutes}분"),
        (0, _) => format!("{hours}시간 {minutes}분"),
        _ => format!("{days}일 {hours}시간"),
    }
}

#[cfg(test)]
mod tests {
    use krill_protocol::usage::LimitWindow;

    use super::{describe, duration};

    #[test]
    fn windows_read_naturally() {
        let window = LimitWindow {
            window_minutes: 300,
            used_percent: 41.6,
            resets_at: Some(10_000 + 2 * 3600 + 10 * 60),
        };
        assert_eq!(
            describe(&window, 10_000),
            "5시간\t42% 사용 · 2시간 10분 뒤 초기화"
        );
        assert_eq!(duration(3 * 86_400 + 4 * 3600), "3일 4시간");
        assert_eq!(duration(59), "0분");
    }
}
