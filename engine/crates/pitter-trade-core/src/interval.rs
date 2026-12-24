//! 캔들의 간격. 업비트와 바이낸스가 모두 주는 것만 둔다(업비트의 10분, 바이낸스의 1초는 뺀다).

use std::fmt;
use std::str::FromStr;

use pitter_trade_error::{Result, TradeError};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum Interval {
    Min1,
    Min3,
    Min5,
    Min15,
    Min30,
    Hour1,
    Hour4,
    Day1,
}

impl Interval {
    pub const ALL: [Self; 8] = [
        Self::Min1,
        Self::Min3,
        Self::Min5,
        Self::Min15,
        Self::Min30,
        Self::Hour1,
        Self::Hour4,
        Self::Day1,
    ];

    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Min1 => "1m",
            Self::Min3 => "3m",
            Self::Min5 => "5m",
            Self::Min15 => "15m",
            Self::Min30 => "30m",
            Self::Hour1 => "1h",
            Self::Hour4 => "4h",
            Self::Day1 => "1d",
        }
    }

    pub fn millis(&self) -> i64 {
        const MINUTE: i64 = 60_000;
        match self {
            Self::Min1 => MINUTE,
            Self::Min3 => 3 * MINUTE,
            Self::Min5 => 5 * MINUTE,
            Self::Min15 => 15 * MINUTE,
            Self::Min30 => 30 * MINUTE,
            Self::Hour1 => 60 * MINUTE,
            Self::Hour4 => 240 * MINUTE,
            Self::Day1 => 1440 * MINUTE,
        }
    }

    /// 이 시각(UTC 밀리초)이 든 캔들의 시작 시각.
    pub fn floor(&self, time_ms: i64) -> i64 {
        time_ms - time_ms.rem_euclid(self.millis())
    }
}

impl FromStr for Interval {
    type Err = TradeError;

    fn from_str(text: &str) -> Result<Self> {
        Self::ALL
            .into_iter()
            .find(|i| i.as_str() == text)
            .ok_or_else(|| TradeError::invalid("간격", text))
    }
}

impl fmt::Display for Interval {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 간격을_읽고_쓴다() {
        for interval in Interval::ALL {
            assert_eq!(interval.as_str().parse::<Interval>().unwrap(), interval);
        }
        // 두 거래소가 함께 주지 않는 간격과 대소문자가 다른 표기는 받지 않는다.
        for bad in ["10m", "1s", "1H", "1w", ""] {
            assert_eq!(
                bad.parse::<Interval>().unwrap_err(),
                TradeError::invalid("간격", bad)
            );
        }
    }

    #[test]
    fn 간격은_길이_순서다() {
        let lengths: Vec<i64> = Interval::ALL.iter().map(Interval::millis).collect();
        assert!(lengths.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(Interval::Day1.millis(), 86_400_000);
    }

    #[test]
    fn 시각을_캔들의_시작으로_내린다() {
        assert_eq!(Interval::Min5.floor(1_700_000_123_456), 1_700_000_100_000);
        assert_eq!(Interval::Min1.floor(1_700_000_100_000), 1_700_000_100_000);
        // 1970년 앞의 시각도 아래로 내린다.
        assert_eq!(Interval::Min1.floor(-1), -60_000);
    }
}
