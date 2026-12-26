//! Candle intervals. Only those that both Upbit and Binance provide (Upbit's 10 minutes and Binance's 1
//! second are left out).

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

    /// Open time of the candle that contains this time (UTC milliseconds).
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
            .ok_or_else(|| TradeError::invalid("interval", text))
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
    fn reads_and_writes_an_interval() {
        for interval in Interval::ALL {
            assert_eq!(interval.as_str().parse::<Interval>().unwrap(), interval);
        }
        // Rejects intervals that the two exchanges do not both provide, and notation in a different case.
        for bad in ["10m", "1s", "1H", "1w", ""] {
            assert_eq!(
                bad.parse::<Interval>().unwrap_err(),
                TradeError::invalid("interval", bad)
            );
        }
    }

    #[test]
    fn intervals_are_ordered_by_length() {
        let lengths: Vec<i64> = Interval::ALL.iter().map(Interval::millis).collect();
        assert!(lengths.windows(2).all(|w| w[0] < w[1]));
        assert_eq!(Interval::Day1.millis(), 86_400_000);
    }

    #[test]
    fn floors_a_time_to_the_candle_open() {
        assert_eq!(Interval::Min5.floor(1_700_000_123_456), 1_700_000_100_000);
        assert_eq!(Interval::Min1.floor(1_700_000_100_000), 1_700_000_100_000);
        // Times before 1970 are rounded down too.
        assert_eq!(Interval::Min1.floor(-1), -60_000);
    }
}
